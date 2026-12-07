import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCommands, estimateRequests, changedYearFiles, toJsonl, parseJsonl, splitByYear, canonicalEntry, ENTRY_KEYS } from '../core/apply.mjs';
import { logCommand, updateCommand, deleteCommand, configCommand, retryCommand } from '../core/commands.mjs';

const NOW = '2026-12-08T11:33:10Z';
const cfg = { v: 1, timezone: 'Europe/Paris', targets: { daily_kcal: null, daily_protein_g: null }, places: ['Home'], favorites: { pinned: [], hidden: [] } };

const meal = (id, extra = {}) => logCommand({
  id, eaten_at: '2026-12-08T12:31:00+01:00', local_date: '2026-12-08', slot: 'lunch', place: 'Le Magnan', portion: 'normal', description: 'steak haché, frites, salade', ...extra,
});
const est = (kcal = 830, protein_g = 33) => ({
  ok: true,
  estimate: {
    kcal, protein_g, confidence: 'medium', assumptions: 'Portion standard.', library_name: 'Magnan · steak haché, frites, salade',
    items: [{ name: 'steak', kcal: kcal - 530, protein_g: protein_g - 6 }, { name: 'frites', kcal: 450, protein_g: 5 }, { name: 'salade', kcal: 80, protein_g: 1 }],
  },
});
const run = (entries, commands, estimates = {}) => applyCommands(entries, cfg, commands.map((command, i) => ({ issue: 100 + i, command })), estimates, { now: NOW, model: 'haiku' });

test('log with a Claude estimate builds a full entry', () => {
  const r = run([], [meal('m_a')], { m_a: est() });
  assert.equal(r.results[0].status, 'logged');
  const e = r.entries[0];
  assert.deepEqual(Object.keys(canonicalEntry(e)), ENTRY_KEYS);
  assert.equal(e.kcal, 830);
  assert.equal(e.protein_g, 33);
  assert.equal(e.source, 'claude');
  assert.equal(e.model, 'haiku');
  assert.equal(e.issue, 100);
  assert.equal(e.library_name, 'Magnan · steak haché, frites, salade');
  assert.equal(e.original_estimate, null);
  assert.equal(e.created_at, NOW);
});

test('log with values (favorite or manual) takes the fast path', () => {
  const fav = meal('m_f', { description: 'pain au chocolat', values: { kcal: 283, protein_g: 5.4, items: [{ name: 'pain au chocolat', kcal: 283, protein_g: 5.4 }] }, from_favorite: 'pain au chocolat' });
  const man = meal('m_m', { description: 'barre', values: { kcal: 200, protein_g: 20 } });
  const reqs = estimateRequests([], cfg, [{ issue: 1, command: fav }, { issue: 2, command: man }]);
  assert.deepEqual(reqs, []);
  const r = run([], [fav, man], {});
  assert.deepEqual(r.results.map((x) => x.status), ['logged', 'logged']);
  const f = r.entries.find((e) => e.id === 'm_f');
  assert.equal(f.source, 'favorite');
  assert.equal(f.kcal, 280);
  assert.equal(f.protein_g, 5);
  assert.equal(f.library_name, 'pain au chocolat');
  const m = r.entries.find((e) => e.id === 'm_m');
  assert.equal(m.source, 'manual');
  assert.equal(m.library_name, 'Le Magnan · barre');
});

test('estimate failures keep the command open with the right status', () => {
  const r = run([], [meal('m_a'), meal('m_b', { eaten_at: '2026-12-08T19:00:00+01:00' })], {
    m_a: { ok: false, error: 'usage limit reached', kind: 'failed' },
    m_b: { ok: false, error: 'token expired', kind: 'auth' },
  });
  assert.deepEqual(r.results.map((x) => x.status), ['estimate-failed', 'claude-auth']);
  assert.equal(r.entries.length, 0);
  const missing = run([], [meal('m_c')], {});
  assert.equal(missing.results[0].status, 'estimate-failed');
  const bad = run([], [meal('m_d')], { m_d: { ok: true, estimate: { ...est().estimate, items: [] } } });
  assert.equal(bad.results[0].status, 'estimate-failed');
  assert.match(bad.results[0].message, /no items/);
});

test('ordering within a batch: log then delete nets out to nothing', () => {
  const r = run([], [meal('m_a'), deleteCommand('m_a')], { m_a: est() });
  assert.deepEqual(r.results.map((x) => x.status), ['logged', 'logged']);
  assert.equal(r.entries.length, 0);
  // delete then log of the same id: the log wins (it comes later)
  const r2 = run([], [deleteCommand('m_a'), meal('m_a')], { m_a: est() });
  assert.equal(r2.entries.length, 1);
});

test('a failed log deleted in the same batch is cancelled; an update on it waits', () => {
  const r = run([], [meal('m_a'), updateCommand('m_a', { slot: 'dinner' }), deleteCommand('m_a')], { m_a: { ok: false, error: 'limit', kind: 'failed' } });
  assert.deepEqual(r.results.map((x) => x.status), ['cancelled', 'waiting', 'logged']);
  assert.equal(r.entries.length, 0);
});

test('the same id twice: second log is a duplicate', () => {
  const r = run([], [meal('m_a', { values: { kcal: 500, protein_g: 20 } }), meal('m_a', { values: { kcal: 600, protein_g: 20 } })]);
  assert.deepEqual(r.results.map((x) => x.status), ['logged', 'duplicate']);
  assert.equal(r.entries[0].kcal, 500);
  // already in the data from an earlier run
  const r2 = applyCommands(r.entries, cfg, [{ issue: 200, command: meal('m_a') }], { m_a: est() }, { now: NOW });
  assert.equal(r2.results[0].status, 'duplicate');
  // …unless it is the very same issue (run pushed but failed before closing)
  const r3 = applyCommands(r.entries, cfg, [{ issue: 100, command: meal('m_a') }], {}, { now: NOW });
  assert.equal(r3.results[0].status, 'logged');
  assert.equal(r3.results[0].already, true);
});

test('delete of an unknown id is a no-op', () => {
  const r = run([], [deleteCommand('m_gone')]);
  assert.equal(r.results[0].status, 'logged');
});

test('update to an unknown id is invalid', () => {
  const r = run([], [updateCommand('m_gone', { slot: 'dinner' })]);
  assert.equal(r.results[0].status, 'invalid');
  assert.match(r.results[0].message, /No meal/);
});

test('original_estimate: set once on the first override, kept after, cleared by a re-estimate', () => {
  let { entries } = run([], [meal('m_a')], { m_a: est(830, 33) });
  ({ entries } = run(entries, [updateCommand('m_a', { kcal: 1000 })]));
  assert.deepEqual(entries[0].original_estimate, { kcal: 830, protein_g: 33 });
  assert.equal(entries[0].kcal, 1000);
  assert.equal(entries[0].source, 'manual');
  ({ entries } = run(entries, [updateCommand('m_a', { kcal: 1100, protein_g: 40 })]));
  assert.deepEqual(entries[0].original_estimate, { kcal: 830, protein_g: 33 });
  assert.equal(entries[0].kcal, 1100);
  const reqs = estimateRequests(entries, cfg, [{ issue: 1, command: updateCommand('m_a', { description: 'steak, frites' }, true) }]);
  assert.deepEqual(reqs, [{ id: 'm_a', eaten_at: '2026-12-08T12:31:00+01:00', slot: 'lunch', place: 'Le Magnan', portion: 'normal', description: 'steak, frites' }]);
  ({ entries } = run(entries, [updateCommand('m_a', { description: 'steak, frites' }, true)], { m_a: est(750, 30) }));
  assert.equal(entries[0].original_estimate, null);
  assert.equal(entries[0].kcal, 750);
  assert.equal(entries[0].source, 'claude');
  assert.equal(entries[0].description, 'steak, frites');
});

test('overriding a favorite does not create a calibration example', () => {
  let { entries } = run([], [meal('m_f', { values: { kcal: 280, protein_g: 5 }, from_favorite: 'pdc' })]);
  ({ entries } = run(entries, [updateCommand('m_f', { kcal: 300 })]));
  assert.equal(entries[0].original_estimate, null);
});

test('a failed re-estimate changes nothing', () => {
  const { entries } = run([], [meal('m_a')], { m_a: est() });
  const r = run(entries, [updateCommand('m_a', { description: 'autre' }, true)], { m_a: { ok: false, error: 'limit', kind: 'failed' } });
  assert.equal(r.results[0].status, 'estimate-failed');
  assert.deepEqual(r.entries, entries);
});

test('moving an entry across years moves it to the right file', () => {
  const late = meal('m_nye', { eaten_at: '2026-12-31T23:30:00+01:00', local_date: '2026-12-31', slot: 'dinner', values: { kcal: 900, protein_g: 30 } });
  const { entries } = run([], [late]);
  const r = run(entries, [updateCommand('m_nye', { eaten_at: '2027-01-01T00:30:00+01:00', local_date: '2027-01-01' })]);
  const files = changedYearFiles(entries, r.entries);
  assert.deepEqual(Object.keys(files).sort(), ['2026', '2027']);
  assert.equal(files['2026'], '');
  assert.equal(parseJsonl(files['2027']).entries[0].id, 'm_nye');
});

test('config changes merge', () => {
  const r = run([], [
    configCommand({ targets: { daily_kcal: 2200 } }),
    configCommand({ places: ['CROUS', 'Le Magnan', 'Home', ' Home ', ''] }),
    configCommand({ favorites: { pinned: ['pizza'] } }),
    retryCommand(),
  ]);
  assert.deepEqual(r.config.targets, { daily_kcal: 2200, daily_protein_g: null });
  assert.deepEqual(r.config.places, ['CROUS', 'Le Magnan', 'Home']);
  assert.deepEqual(r.config.favorites, { pinned: ['pizza'], hidden: [] });
  assert.equal(r.config.timezone, 'Europe/Paris');
  assert.deepEqual(r.results.map((x) => x.status), ['logged', 'logged', 'logged', 'logged']);
});

test('parse errors pass through as invalid results', () => {
  const r = applyCommands([], cfg, [{ issue: 9, error: 'bad JSON' }], {}, { now: NOW });
  assert.deepEqual(r.results, [{ issue: 9, status: 'invalid', message: 'bad JSON' }]);
});

test('optimistic mode: placeholders for pending estimates, syncing flags, requests collected', () => {
  const { entries } = run([], [meal('m_old', { values: { kcal: 500, protein_g: 10 } })]);
  const r = applyCommands(entries, cfg, [
    { issue: 1, command: meal('m_new', { eaten_at: '2026-12-08T19:00:00+01:00', slot: 'dinner' }) },
    { issue: 2, command: updateCommand('m_old', { kcal: 600 }) },
  ], null, { now: NOW });
  const p = r.entries.find((e) => e.id === 'm_new');
  assert.equal(p.pending, 'estimate');
  assert.equal(p.kcal, null);
  assert.equal(r.entries.find((e) => e.id === 'm_old').kcal, 600);
  assert.equal(r.entries.find((e) => e.id === 'm_old').syncing, true);
  assert.deepEqual(r.requests.map((x) => x.id), ['m_new']);
  assert.deepEqual(r.results.map((x) => x.status), ['pending', 'logged']);
  // transient fields never reach the file
  assert.ok(!toJsonl(r.entries).includes('syncing'));
});

test('JSONL: sorted by eaten_at (real instant), canonical keys, bad lines reported', () => {
  const a = { id: 'a', eaten_at: '2026-12-08T12:00:00+01:00', local_date: '2026-12-08' };
  const b = { id: 'b', eaten_at: '2026-12-08T11:30:00Z', local_date: '2026-12-08' }; // 12:30 Paris
  const text = toJsonl([b, a]);
  const lines = text.trim().split('\n');
  assert.equal(JSON.parse(lines[0]).id, 'a');
  assert.deepEqual(Object.keys(JSON.parse(lines[0])), ENTRY_KEYS);
  const p = parseJsonl(text + '{oops\n\n');
  assert.equal(p.entries.length, 2);
  assert.deepEqual(p.errors.map((e) => e.line), [3]);
  assert.deepEqual(Object.keys(splitByYear([a, { ...a, id: 'c', local_date: '2027-01-01', eaten_at: '2027-01-01T00:10:00+01:00' }])), ['2026', '2027']);
  assert.equal(toJsonl([]), '');
});

test('itemized meal: known items added to the Claude estimate of the rest', () => {
  const coke = { name: 'Coca-Cola 50 cl', qty: 2, kcal: 420, protein_g: 0 };
  const cmd = meal('m_it', { description: 'pâtes carbonara', known_items: [coke] });
  assert.deepEqual(estimateRequests([], cfg, [{ issue: 1, command: cmd }]).map((r) => r.description), ['pâtes carbonara']);
  const r = run([], [cmd], { m_it: est(830, 33) });
  const e = r.entries[0];
  assert.equal(e.kcal, 1250);
  assert.equal(e.protein_g, 33);
  assert.equal(e.items[0].name, '2 × Coca-Cola 50 cl');
  assert.equal(e.items.length, 4);
  assert.deepEqual(e.known_items, [coke]);
  assert.equal(e.library_name, 'Magnan · steak haché, frites, salade + 2 × Coca-Cola 50 cl');
  // re-estimating the unknown part keeps the known items
  const r2 = run(r.entries, [updateCommand('m_it', { description: 'pâtes bolognaise' }, true)], { m_it: est(730, 30) });
  assert.equal(r2.entries[0].kcal, 1150);
  assert.equal(r2.entries[0].items.length, 4);
  assert.equal(r2.entries[0].library_name.match(/\+ 2 × Coca/g).length, 1);
});

test('config: saved items are cleaned and deduplicated', () => {
  const r = run([], [configCommand({ items: [{ name: ' Roncola ', kcal: 180.4, protein_g: 0 }, { name: 'roncola', kcal: 1, protein_g: 0 }, { name: 'Coca-Cola 50 cl', kcal: 210, protein_g: 0 }] })]);
  assert.deepEqual(r.config.items, [{ name: 'Roncola', kcal: 180, protein_g: 0 }, { name: 'Coca-Cola 50 cl', kcal: 210, protein_g: 0 }]);
});
