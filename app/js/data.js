// App state: loads data files and open issues, applies pending commands
// optimistically with the same core/apply.mjs the processor uses.

import { parseJsonl, applyCommands, normalizeConfig } from '../../core/apply.mjs';
import { parseIssue } from '../../core/commands.mjs';
import { today as todayIn } from '../../core/weeks.mjs';
import { githubClient, GitHubError } from './github.js';
import { getSettings, getCache, saveCache, isDemo, getOutbox } from './store.js';

export const DEMO_TODAY = '2026-12-06';
const listeners = new Set();

export const state = {
  status: 'idle', // idle | loading | ok | error
  error: null,
  errorStatus: null,
  syncedAt: null,
  raw: null, // { years: {y: text}, config, issues }
  view: emptyView(),
};

function emptyView() {
  return { entries: [], config: normalizeConfig(null), pending: 0, failed: new Map(), authProblem: false, syncing: new Set(), openIssues: [] };
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  for (const fn of listeners) fn(state);
}
export function notify() {
  emit();
}

/** Anything not yet reflected in the data files? */
export function hasPending() {
  return (state.raw?.issues?.length || 0) + getOutbox().length > 0;
}

/** Cheap poll: re-list open issues; reload the data files when one was closed. */
export async function pollIssues() {
  const s = getSettings();
  if (isDemo(s) || !s.repo || !s.token || !state.raw) return;
  if (inflight) return inflight;
  try {
    const issues = await githubClient(s).listOpenIssues();
    const now = new Set(issues.map((i) => i.number));
    const closed = (state.raw.issues || []).some((i) => !now.has(i.number));
    if (closed) return refresh();
    state.raw.issues = issues;
    state.error = null;
    state.errorStatus = null;
    state.status = 'ok';
    state.syncedAt = Date.now();
    saveCache({ repo: s.repo, raw: state.raw, syncedAt: state.syncedAt });
  } catch (e) {
    state.errorStatus = e instanceof GitHubError ? e.status : null;
    if (state.errorStatus === 401) {
      state.status = 'error';
      state.error = e.message;
    }
  }
  derive();
  emit();
}

export function timeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || state.view.config.timezone || 'Europe/Paris';
}

export function currentToday() {
  return isDemo() ? DEMO_TODAY : todayIn(timeZone());
}

/** Years to load: the current one, plus the previous one early in the year (history spans 12 weeks). */
export function yearsToLoad(todayDate) {
  const y = +todayDate.slice(0, 4);
  const m = +todayDate.slice(5, 7);
  return m <= 3 ? [y - 1, y] : [y];
}

async function fetchDemo() {
  const base = new URL('../../tests/fixtures/', import.meta.url);
  const get = async (f) => {
    const r = await fetch(new URL(f, base), { cache: 'no-store' });
    if (!r.ok) throw new Error(`Demo data missing: ${f}`);
    return r.text();
  };
  const [jsonl, config, issues] = await Promise.all([get('meals-2026.jsonl'), get('config.json'), get('issues.json')]);
  return {
    years: { 2026: jsonl },
    config: JSON.parse(config),
    issues: JSON.parse(issues).map((i) => ({ ...i, labels: i.labels.map((l) => (typeof l === 'string' ? l : l.name)) })),
  };
}

async function fetchRemote(settings) {
  const gh = githubClient(settings);
  const years = {};
  const [configText, issues] = await Promise.all([gh.getFile('config.json'), gh.listOpenIssues()]);
  await Promise.all(yearsToLoad(currentToday()).map(async (y) => {
    const t = await gh.getFile(`data/meals-${y}.jsonl`);
    if (t != null) years[y] = t;
  }));
  return { years, config: configText ? JSON.parse(configText) : null, issues };
}

/** Load from the cache instantly, then from GitHub (or the demo fixtures). */
export async function init() {
  const cache = getCache();
  const s = getSettings();
  if (cache && cache.repo === s.repo) {
    state.raw = cache.raw;
    state.syncedAt = cache.syncedAt;
    state.status = 'ok';
    derive();
    emit();
  }
  return refresh();
}

let inflight = null;
export function refresh() {
  if (inflight) return inflight;
  inflight = (async () => {
    const s = getSettings();
    if (!isDemo(s) && (!s.repo || !s.token)) {
      state.status = 'error';
      state.error = 'Not set up yet: add your repository and token in Settings.';
      state.errorStatus = 0;
      emit();
      return;
    }
    state.status = 'loading';
    emit();
    try {
      const raw = isDemo(s) ? await fetchDemo() : await fetchRemote(s);
      state.raw = raw;
      state.syncedAt = Date.now();
      state.status = 'ok';
      state.error = null;
      state.errorStatus = null;
      saveCache({ repo: s.repo, raw, syncedAt: state.syncedAt });
    } catch (e) {
      state.status = 'error';
      state.error = e.message;
      state.errorStatus = e instanceof GitHubError ? e.status : null;
    }
    derive();
    emit();
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Recompute what the screens show from raw data + pending commands. */
export function derive() {
  const raw = state.raw;
  if (!raw) {
    state.view = emptyView();
    return;
  }
  const config = normalizeConfig(raw.config);
  const entries = [];
  for (const text of Object.values(raw.years || {})) entries.push(...parseJsonl(text).entries);

  // Pending commands: open issues (sent) then the local outbox (not sent yet).
  const issues = raw.issues || [];
  const labelsByIssue = new Map(issues.map((i) => [i.number, i.labels || []]));
  const commands = [];
  for (const i of issues) {
    const r = parseIssue(i, config);
    if (r.ok) commands.push({ issue: i.number, command: r.command });
  }
  for (const o of getOutbox()) commands.push({ issue: `local:${o.localId}`, command: o.command });

  const r = applyCommands(entries, config, commands, null, { optimistic: true });
  const failed = new Map();
  let authProblem = false;
  let pending = 0;
  for (const res of r.results) {
    const labels = labelsByIssue.get(res.issue) || [];
    if (labels.includes('claude-auth')) authProblem = true;
    if (res.status === 'pending') {
      if (labels.includes('claude-auth')) failed.set(res.id, 'Claude token problem: see Settings');
      else if (labels.includes('estimate-failed')) failed.set(res.id, 'Estimate failed, retrying');
      else pending += 1;
    }
  }
  state.view = { entries: r.entries, config: r.config, pending, failed, authProblem, openIssues: issues, outbox: getOutbox().length };
}

export function entryById(id) {
  return state.view.entries.find((e) => e.id === id) || null;
}
