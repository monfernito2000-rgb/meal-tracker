import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateEstimate, validateEstimates, roundKcal, roundProtein } from '../core/validate.mjs';
import { deriveFavorites, normalizeName } from '../core/favorites.mjs';
import { entriesToCsv, csvCell } from '../core/csv.mjs';
import { parseJsonl } from '../core/apply.mjs';
import { estimateComment, renderReadme } from '../core/report.mjs';

const good = { id: 'm_a', kcal: 832, protein_g: 33.4, confidence: 'medium', assumptions: ' Portion standard. ', library_name: 'X', items: [{ name: 'a', kcal: 302, protein_g: 27.2 }, { name: 'b', kcal: 450, protein_g: 5 }, { name: 'c', kcal: 80, protein_g: 1.2 }] };

test('rounding', () => {
  assert.equal(roundKcal(834), 830);
  assert.equal(roundKcal(835), 840);
  assert.equal(roundProtein(33.5), 34);
  const v = validateEstimate(good);
  assert.equal(v.ok, true);
  assert.equal(v.estimate.kcal, 830);
  assert.equal(v.estimate.protein_g, 33);
  assert.deepEqual(v.estimate.items[0], { name: 'a', kcal: 300, protein_g: 27 });
  assert.equal(v.estimate.assumptions, 'Portion standard.');
});

test('item-sum mismatch', () => {
  assert.equal(validateEstimate({ ...good, kcal: 880 }).estimate.kcal, 880); // within 10 %
  assert.equal(validateEstimate({ ...good, kcal: 1200 }).estimate.kcal, 830); // > 10 %: use the sum
  assert.equal(validateEstimate({ ...good, protein_g: 60 }).estimate.protein_g, 33);
});

test('out-of-range numbers and malformed estimates are rejected', () => {
  const big = { ...good, kcal: 6000, items: [{ name: 'x', kcal: 6000, protein_g: 10 }] };
  assert.match(validateEstimate(big).error, /kcal out of range/);
  const prot = { ...good, protein_g: 450, items: [{ name: 'x', kcal: 800, protein_g: 450 }] };
  assert.match(validateEstimate(prot).error, /protein out of range/);
  assert.match(validateEstimate({ ...good, items: [] }).error, /no items/);
  assert.match(validateEstimate({ ...good, items: [{ name: '', kcal: 1, protein_g: 1 }] }).error, /malformed/);
  assert.match(validateEstimate({ ...good, items: [{ name: 'x', kcal: -1, protein_g: 1 }] }).error, /malformed/);
  assert.match(validateEstimate({ ...good, kcal: 'a lot' }).error, /totals/);
  assert.equal(validateEstimate({ ...good, confidence: 'certain' }).estimate.confidence, 'low');
});

test('missing and extra ids', () => {
  const r = validateEstimates({ estimates: [good, { ...good, id: 'm_zzz' }, { ...good, kcal: 1 }] }, ['m_a', 'm_b']);
  assert.equal(r.byId.m_a.ok, true);
  assert.equal(r.byId.m_a.estimate.kcal, 830); // first one wins
  assert.equal(r.byId.m_b.ok, false);
  assert.match(r.byId.m_b.error, /no estimate/);
  assert.deepEqual(r.extra, ['m_zzz']);
  const none = validateEstimates(null, ['m_a']);
  assert.match(none.byId.m_a.error, /no estimates/);
});

// ---------------------------------------------------------------- favorites

const fe = (name, date, kcal = 500, extra = {}) => ({ id: `${name}-${date}-${kcal}`, library_name: name, local_date: date, eaten_at: `${date}T12:00:00+01:00`, kcal, protein_g: 20, items: [], place: 'Home', ...extra });

test('favorites: used at least twice, ranked by count then recency, numbers from the latest entry', () => {
  const entries = [
    fe('Pizza', '2026-12-01', 800), fe('pizza ', '2026-12-05', 850),
    fe('Soupe', '2026-11-20'), fe('Soupe', '2026-11-22'), fe('Soupe', '2026-11-25'),
    fe('Salade', '2026-12-02'), fe('Salade', '2026-12-06'),
    fe('Once', '2026-12-06'),
  ];
  const favs = deriveFavorites(entries, {}, '2026-12-06');
  assert.deepEqual(favs.map((f) => f.key), ['soupe', 'salade', 'pizza']);
  const pizza = favs.find((f) => f.key === 'pizza');
  assert.equal(pizza.kcal, 850);
  assert.equal(pizza.name, 'pizza ');
  assert.equal(pizza.count, 2);
});

test('favorites: pinned always shown and first, hidden removed', () => {
  const entries = [fe('Once', '2026-12-06'), fe('Soupe', '2026-11-20'), fe('Soupe', '2026-11-22'), fe('Pizza', '2026-12-01'), fe('Pizza', '2026-12-02')];
  const favs = deriveFavorites(entries, { favorites: { pinned: ['once'], hidden: ['PIZZA'] } }, '2026-12-06');
  assert.deepEqual(favs.map((f) => [f.key, f.pinned]), [['once', true], ['soupe', false]]);
});

test('favorites: 90-day window; pinned survive outside it; pending entries ignored', () => {
  const entries = [
    fe('Old', '2026-09-01'), fe('Old', '2026-09-02'), // > 90 days before 2026-12-06
    fe('Edge', '2026-09-08'), fe('Edge', '2026-09-09'), // 89 and 88 days: inside
    fe('Pinned', '2026-01-01'),
    fe('Wait', '2026-12-06', null, { pending: 'estimate' }), fe('Wait', '2026-12-05', null, { pending: 'estimate' }),
  ];
  const favs = deriveFavorites(entries, { favorites: { pinned: ['Pinned'] } }, '2026-12-06');
  assert.deepEqual(favs.map((f) => f.key), ['pinned', 'edge']);
  assert.equal(normalizeName('  Café   Crème '), 'café crème');
});

test('favorites: limit', () => {
  const entries = [];
  for (let i = 0; i < 12; i++) entries.push(fe(`d${i}`, '2026-12-01'), fe(`d${i}`, '2026-12-02'));
  assert.equal(deriveFavorites(entries, {}, '2026-12-06').length, 8);
  assert.equal(deriveFavorites(entries, {}, '2026-12-06', { limit: 20 }).length, 12);
});

// ---------------------------------------------------------------- CSV

test('CSV export: commas, quotes, accents, newlines', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('il a dit "non"'), '"il a dit ""non"""');
  assert.equal(csvCell('crème brûlée'), 'crème brûlée');
  assert.equal(csvCell('a\nb'), '"a\nb"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(0), '0');
  const csv = entriesToCsv([{ local_date: '2026-12-08', eaten_at: '2026-12-08T12:31:00+01:00', slot: 'lunch', place: 'Le Magnan', portion: 'normal', description: 'steak haché, frites, "maison"', kcal: 830, protein_g: 33, source: 'claude', confidence: 'medium', library_name: 'Magnan · steak', items: [{ name: 'frites', kcal: 450, protein_g: 5 }], assumptions: '', id: 'm_a' }]);
  assert.ok(csv.startsWith('﻿local_date,eaten_at,'));
  const row = csv.split('\r\n')[1];
  assert.equal(row, '2026-12-08,2026-12-08T12:31:00+01:00,lunch,Le Magnan,normal,"steak haché, frites, ""maison""",830,33,claude,medium,Magnan · steak,"frites (450 kcal, 5 g)",,m_a');
});

// ---------------------------------------------------------------- reports & fixtures

test('estimate comment', () => {
  const c = estimateComment(validateEstimate(good).estimate);
  assert.equal(c.split('\n')[0], '≈ 830 kcal · 33 g protein (confidence: medium)');
  assert.ok(c.includes('- a: 300 kcal, 27 g'));
  assert.ok(c.includes('_Portion standard._'));
});

test('fixtures load cleanly and render a README', () => {
  const { entries, errors } = parseJsonl(readFileSync(new URL('./fixtures/meals-2026.jsonl', import.meta.url), 'utf8'));
  const config = JSON.parse(readFileSync(new URL('./fixtures/config.json', import.meta.url), 'utf8'));
  assert.deepEqual(errors, []);
  assert.ok(entries.length > 50);
  const md = renderReadme(entries, config, '2026-12-06', '2026-12-06T20:00:00Z');
  assert.ok(md.includes('## This week (2026-W49, 2026-11-30 to 2026-12-06)'));
  assert.ok(md.includes('pace'));
  assert.equal((md.match(/^\| 2026-W/gm) || []).length, 8);
});
