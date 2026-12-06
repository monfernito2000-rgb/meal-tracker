// Processor end to end: plan -> estimate (fake) -> apply against a temp git
// checkout of the fixtures, with GitHub stubbed in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { main as planMain, makePlan } from '../processor/plan.mjs';
import { estimate, buildUserMessage, fakeEstimates, classifyError } from '../processor/estimate.mjs';
import { main as applyMain, commentOnce, AUTH_HELP } from '../processor/apply.mjs';
import { loadData, writeJson } from '../processor/lib/data.mjs';
import { commandBody, logCommand, deleteCommand, updateCommand } from '../core/commands.mjs';

const FIX = new URL('./fixtures/', import.meta.url).pathname;

function stubGitHub(issues) {
  const state = { issues: structuredClone(issues), comments: {}, calls: [] };
  const find = (n) => state.issues.find((i) => i.number === n);
  return {
    state,
    async listOpenMealIssues() {
      return state.issues.filter((i) => i.state === 'open' && i.labels.includes('meal')).map((i) => ({ ...i }));
    },
    async listComments(n) {
      return (state.comments[n] || []).map((body, id) => ({ id, body }));
    },
    async comment(n, body) {
      (state.comments[n] ||= []).push(body);
      state.calls.push(['comment', n]);
    },
    async addLabels(n, labels) {
      for (const l of labels) if (!find(n).labels.includes(l)) find(n).labels.push(l);
      state.calls.push(['label', n, labels.join(',')]);
    },
    async removeLabel(n, l) {
      find(n).labels = find(n).labels.filter((x) => x !== l);
      state.calls.push(['unlabel', n, l]);
    },
    async close(n, reason) {
      find(n).state = 'closed';
      find(n).state_reason = reason;
      state.calls.push(['close', n, reason]);
    },
  };
}

function setupRepo() {
  const root = mkdtempSync(join(tmpdir(), 'meal-proc-'));
  const remote = join(root, 'remote.git');
  const data = join(root, 'meal-data');
  const temp = join(root, 'tmp');
  mkdirSync(temp);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString().trim();
  git(root, 'init', '-q', '--bare', '-b', 'main', remote);
  git(root, 'clone', '-q', remote, data);
  mkdirSync(join(data, 'data'));
  copyFileSync(join(FIX, 'meals-2026.jsonl'), join(data, 'data', 'meals-2026.jsonl'));
  copyFileSync(join(FIX, 'config.json'), join(data, 'config.json'));
  git(data, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.');
  git(data, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  git(data, 'push', '-q', '-u', 'origin', 'main');
  const opts = { data, temp, repo: 'me/meal-data', planFile: join(temp, 'meal-plan.json'), estimatesFile: join(temp, 'meal-estimates.json'), args: {} };
  return { root, remote, data, opts, git };
}

function fixtureIssues() {
  return JSON.parse(readFileSync(join(FIX, 'issues.json'), 'utf8')).map((i) => ({ ...i, labels: i.labels.map((l) => l.name) }));
}

async function runOnce(gh, opts, estimator = 'fake') {
  const plan = await planMain({ gh, opts });
  if (plan.needs_claude) {
    const data = loadData(opts.data);
    const result = estimator === 'fake'
      ? await estimate({ requests: plan.requests, ...data, model: 'haiku', fake: true, todayDate: '2026-12-06' })
      : estimator(plan.requests);
    writeJson(opts.estimatesFile, result);
  } else rmSync(opts.estimatesFile, { force: true });
  if (!plan.has_work) return { plan };
  const out = await applyMain({ gh, opts });
  return { plan, ...out };
}

test('full run on the fixture issues', async () => {
  const { root, data, opts, git } = setupRepo();
  try {
    const gh = stubGitHub(fixtureIssues());
    const before = loadData(data).entries;
    const { plan, results, committed } = await runOnce(gh, opts);
    assert.equal(plan.items.length, 5);
    assert.deepEqual(plan.requests.map((r) => r.id).sort(), ['m_20261206_1248_q7tz', 'm_issue_73'].sort());
    assert.equal(committed, true);
    assert.deepEqual(results.map((r) => r.status), ['logged', 'logged', 'logged', 'logged', 'logged']);

    const after = loadData(data).entries;
    assert.equal(after.length, before.length + 3 - 1); // 2 Claude logs + 1 favorite - 1 delete
    const gratin = after.find((e) => e.id === 'm_20261206_1248_q7tz');
    assert.equal(gratin.source, 'claude');
    assert.equal(gratin.issue, 69);
    assert.equal(after.find((e) => e.id === 'm_issue_73').slot, 'dinner');

    // all issues closed with `logged`; only Claude estimates got a comment
    assert.ok(gh.state.issues.every((i) => i.state === 'closed' && i.labels.includes('logged')));
    assert.deepEqual(Object.keys(gh.state.comments).map(Number).sort(), [69, 73]);
    assert.match(gh.state.comments[69][0], /^≈ \d[\d,]* kcal · \d+ g protein \(confidence: (low|medium|high)\)/);

    // pushed, committed by the bot with an explicit message, README written
    const log = git(data, 'log', '-1', '--format=%an|%s');
    assert.equal(log, 'github-actions[bot]|meals: +3 logged, 1 edited, 1 deleted');
    assert.equal(git(data, 'status', '--porcelain'), '');
    assert.equal(git(data, 'rev-parse', 'HEAD'), git(data, 'rev-parse', 'origin/main'));
    assert.ok(readFileSync(join(data, 'README.md'), 'utf8').includes('## This week'));

    // a second run finds nothing to do
    const again = await runOnce(gh, opts);
    assert.equal(again.plan.has_work, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Claude failures stay open with one comment, then succeed on a later run', async () => {
  const { root, data, opts } = setupRepo();
  try {
    const cmd = logCommand({ id: 'm_20261206_2000_zzzz', eaten_at: '2026-12-06T20:00:00+01:00', local_date: '2026-12-06', slot: 'dinner', place: 'Home', portion: 'normal', description: 'pâtes, sauce tomate' });
    const gh = stubGitHub([{ number: 1, title: 'x', body: commandBody(cmd), state: 'open', labels: ['meal'], created_at: '2026-12-06T19:00:00Z' }]);
    const failing = (kind, error) => (requests) => ({ model: 'haiku', byId: Object.fromEntries(requests.map((r) => [r.id, { ok: false, kind, error }])) });

    let r = await runOnce(gh, opts, failing('failed', 'usage limit reached'));
    assert.equal(r.results[0].status, 'estimate-failed');
    assert.equal(r.committed, true); // README regenerated
    assert.equal(gh.state.issues[0].state, 'open');
    assert.deepEqual(gh.state.issues[0].labels, ['meal', 'estimate-failed']);
    assert.equal(gh.state.comments[1].length, 1);

    r = await runOnce(gh, opts, failing('failed', 'usage limit reached'));
    assert.equal(gh.state.comments[1].length, 1, 'same reason: no new comment');
    assert.equal(r.committed, false);

    r = await runOnce(gh, opts, failing('auth', 'Invalid API key'));
    assert.deepEqual(gh.state.issues[0].labels, ['meal', 'claude-auth']);
    assert.equal(gh.state.comments[1].length, 2);
    assert.ok(gh.state.comments[1][1].startsWith(AUTH_HELP));

    r = await runOnce(gh, opts);
    assert.equal(r.results[0].status, 'logged');
    assert.deepEqual(gh.state.issues[0].labels, ['meal', 'logged']);
    assert.equal(gh.state.issues[0].state, 'closed');
    assert.ok(loadData(data).entries.some((e) => e.id === 'm_20261206_2000_zzzz'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('invalid and duplicate commands are closed with the right labels', async () => {
  const { root, data, opts } = setupRepo();
  try {
    const existing = loadData(data).entries[0];
    const dup = logCommand({ ...existing, values: { kcal: 1, protein_g: 1 } });
    const gh = stubGitHub([
      { number: 1, title: 'bad', body: '<!-- meal-command v1 -->\n```json\n{oops\n```', state: 'open', labels: ['meal'], created_at: '2026-12-06T10:00:00Z' },
      { number: 2, title: 'dup', body: commandBody(dup), state: 'open', labels: ['meal'], created_at: '2026-12-06T10:01:00Z' },
      { number: 3, title: 'edit', body: commandBody(updateCommand('m_nope', { slot: 'snack' })), state: 'open', labels: ['meal'], created_at: '2026-12-06T10:02:00Z' },
      { number: 4, title: 'del', body: commandBody(deleteCommand('m_nope')), state: 'open', labels: ['meal'], created_at: '2026-12-06T10:03:00Z' },
    ]);
    const r = await runOnce(gh, opts);
    assert.deepEqual(r.results.map((x) => x.status), ['invalid', 'duplicate', 'invalid', 'logged']);
    assert.equal(r.plan.needs_claude, false);
    const st = gh.state.issues.map((i) => [i.state, i.state_reason, i.labels.at(-1)]);
    assert.deepEqual(st, [['closed', 'not_planned', 'invalid'], ['closed', 'duplicate', 'duplicate'], ['closed', 'not_planned', 'invalid'], ['closed', 'completed', 'logged']]);
    assert.match(gh.state.comments[1][0], /^Rejected: The command block is not valid JSON/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('user message has the four sections in order', () => {
  const { entries, config } = { entries: readFileSync(join(FIX, 'meals-2026.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), config: JSON.parse(readFileSync(join(FIX, 'config.json'), 'utf8')) };
  const msg = buildUserMessage({ guide: '# My guide\n- x', entries, config, todayDate: '2026-12-06', requests: [{ id: 'm_1', eaten_at: '2026-12-06T12:00:00+01:00', slot: 'lunch', place: 'Cafeteria', portion: 'normal', description: 'lunch', extra: 'dropped' }] });
  const idx = ['# Estimation guide', '# Favorites', '# Recent corrections', '# Meals to estimate'].map((h) => msg.indexOf(h));
  assert.ok(idx.every((i, k) => i >= 0 && (k === 0 || i > idx[k - 1])), JSON.stringify(idx));
  assert.ok(msg.includes('you said'));
  assert.ok(!msg.includes('dropped'));
  assert.ok(msg.split('\n').filter((l) => l.startsWith('- ') && l.includes('kcal,')).length <= 20);
});

test('fake estimates are valid and deterministic; error classification', () => {
  const a = fakeEstimates([{ id: 'm', description: 'riz, poulet', portion: 'large', place: null }]);
  assert.deepEqual(a, fakeEstimates([{ id: 'm', description: 'riz, poulet', portion: 'large', place: null }]));
  assert.equal(a.estimates[0].items.length, 2);
  assert.equal(classifyError('Invalid API key · Please run /login'), 'auth');
  assert.equal(classifyError('OAuth token has expired'), 'auth');
  assert.equal(classifyError('Claude usage limit reached'), 'failed');
});

test('makePlan with no issues has no work', () => {
  assert.deepEqual(makePlan([], { entries: [], config: {} }), { items: [], requests: [], has_work: false, needs_claude: false });
});

test('commentOnce skips a repeated reason', async () => {
  const gh = stubGitHub([{ number: 1, labels: [], state: 'open' }]);
  assert.equal(await commentOnce(gh, 1, 'estimate-failed', 'a'), true);
  assert.equal(await commentOnce(gh, 1, 'estimate-failed', 'a'), false);
  assert.equal(await commentOnce(gh, 1, 'estimate-failed', 'b'), true);
  assert.equal(existsSync('/nonexistent'), false);
});
