import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MARKER, newMealId, logCommand, updateCommand, deleteCommand, configCommand, retryCommand,
  commandBody, commandTitle, parseIssue, validateCommand, extractBlock,
} from '../core/commands.mjs';

const log = logCommand({
  id: 'm_20261208_1231_k3f9', eaten_at: '2026-12-08T12:31:00+01:00', local_date: '2026-12-08',
  slot: 'lunch', place: 'Le Magnan', portion: 'normal', description: 'steak haché, frites, salade',
});
const issue = (body, extra = {}) => ({ number: 57, title: 't', body, created_at: '2026-12-08T11:31:05Z', ...extra });

test('meal ids', () => {
  let i = 0;
  const seq = [0, 0.5, 0.99, 0.1];
  assert.equal(newMealId('2026-12-08T12:31:00+01:00', () => seq[i++]), 'm_20261208_1231_0iz3');
  assert.match(newMealId('2026-12-08T12:31:00+01:00'), /^m_20261208_1231_[0-9a-z]{4}$/);
});

test('round trip: build body, parse issue', () => {
  const body = commandBody(log);
  assert.ok(body.startsWith(MARKER));
  const r = parseIssue(issue(body));
  assert.equal(r.ok, true);
  assert.deepEqual(r.command, log);
});

test('titles', () => {
  assert.equal(commandTitle(log), 'Lunch · Le Magnan · steak haché, frites, salade');
  const long = commandTitle({ ...log, description: 'x'.repeat(200) });
  assert.equal(long.length, 80);
  assert.ok(long.endsWith('…'));
  assert.equal(commandTitle(deleteCommand('m_1'), { description: 'pizza' }), 'Delete · pizza');
  assert.equal(commandTitle(configCommand({ targets: { daily_kcal: 2000 } })), 'Settings · targets');
  assert.equal(commandTitle(retryCommand()), 'Retry');
});

test('all builders produce valid commands', () => {
  for (const c of [
    log,
    { ...log, values: { kcal: 280, protein_g: 5 }, from_favorite: 'pain au chocolat' },
    updateCommand('m_1', { kcal: 900 }),
    updateCommand('m_1', { description: 'pizza 4 fromages' }, true),
    updateCommand('m_1', { eaten_at: '2027-01-01T00:30:00+01:00', local_date: '2027-01-01' }),
    deleteCommand('m_1'),
    configCommand({ targets: { daily_kcal: 2200, daily_protein_g: null }, places: ['Home'], favorites: { pinned: ['a'], hidden: [] } }),
    retryCommand(),
  ]) assert.deepEqual(validateCommand(c), [], JSON.stringify(c));
});

test('malformed JSON in a command block is invalid, not a fallback', () => {
  const r = parseIssue(issue(`${MARKER}\n\`\`\`json\n{"v":1, "type": "log",\n\`\`\``));
  assert.equal(r.ok, false);
  assert.match(r.error, /not valid JSON/);
});

test('unknown type and bad fields are rejected with reasons', () => {
  assert.match(parseIssue(issue(commandBody({ v: 1, type: 'teleport' }))).error, /unknown type/);
  assert.match(parseIssue(issue(commandBody({ ...log, slot: 'brunch' }))).error, /slot/);
  assert.match(parseIssue(issue(commandBody({ ...log, local_date: '2026-12-09' }))).error, /match eaten_at/);
  assert.match(parseIssue(issue(commandBody({ ...log, v: 2 }))).error, /version/);
  assert.deepEqual(validateCommand(updateCommand('m_1', { eaten_at: '2026-12-08T12:00:00+01:00' })), ['eaten_at and local_date must change together']);
  assert.deepEqual(validateCommand(updateCommand('m_1', { id: 'x' })), ['cannot change id']);
  assert.deepEqual(validateCommand(updateCommand('m_1', {})), ['nothing to change']);
  assert.deepEqual(validateCommand([]), ['command must be a JSON object']);
  assert.match(validateCommand(configCommand({ targets: { daily_kcal: -5 } }))[0], /positive/);
  assert.match(validateCommand({ ...log, values: { kcal: 'lots', protein_g: 3 } })[0], /values.kcal/);
});

test('plain-text fallback: title + body, slot from creation time in config.timezone', () => {
  const r = parseIssue({ number: 61, title: 'Pâtes carbonara', body: 'avec un coca', created_at: '2026-12-08T18:40:00Z' }, { timezone: 'Europe/Paris' });
  assert.equal(r.ok, true);
  assert.equal(r.fallback, true);
  assert.deepEqual(r.command, {
    v: 1, type: 'log', id: 'm_issue_61', eaten_at: '2026-12-08T19:40:00+01:00', local_date: '2026-12-08',
    slot: 'dinner', place: null, portion: 'normal', description: 'Pâtes carbonara avec un coca', values: null, from_favorite: null,
  });
  const lunch = parseIssue({ number: 62, title: 'CROUS lunch', body: null, created_at: '2026-12-08T11:00:00Z' }, { timezone: 'Europe/Paris' });
  assert.equal(lunch.command.slot, 'lunch');
  assert.equal(lunch.command.description, 'CROUS lunch');
  assert.equal(parseIssue({ number: 63, title: ' ', body: '', created_at: '2026-12-08T11:00:00Z' }).ok, false);
});

test('extractBlock tolerates text around the block and a missing language tag', () => {
  assert.equal(extractBlock('hi'), null);
  assert.equal(extractBlock(`note\n${MARKER}\n\`\`\`\n{"a":1}\n\`\`\`\nbye`), '{"a":1}');
});

test('itemized logs and saved items validate', () => {
  const ok = { ...log, known_items: [{ name: 'Roncola', qty: 3, kcal: 540, protein_g: 0 }] };
  assert.deepEqual(validateCommand(ok), []);
  assert.deepEqual(logCommand({ ...log, known_items: [] }).known_items, undefined);
  assert.match(validateCommand({ ...log, known_items: [{ name: 'x', qty: 0, kcal: 1, protein_g: 0 }] })[0], /qty/);
  assert.match(validateCommand({ ...ok, values: { kcal: 1, protein_g: 1 } })[0], /cannot be combined/);
  assert.deepEqual(validateCommand(configCommand({ items: [{ name: 'Roncola', kcal: 180, protein_g: 0 }] })), []);
  assert.match(validateCommand(configCommand({ items: [{ name: '', kcal: 1, protein_g: 0 }] }))[0], /name/);
});
