// Apply commands (and Claude's estimates) to entries and config (spec §5.4).
// Pure module: no DOM, no Node APIs. Used by the processor to write data and
// by the app to show pending changes optimistically.

import { validateEstimate } from './validate.mjs';

export const ENTRY_KEYS = [
  'id', 'eaten_at', 'local_date', 'slot', 'place', 'portion', 'description',
  'kcal', 'protein_g', 'items', 'known_items', 'confidence', 'assumptions', 'library_name',
  'source', 'model', 'original_estimate', 'issue', 'created_at', 'updated_at',
];

export const DEFAULT_CONFIG = Object.freeze({
  v: 1,
  timezone: 'Europe/Paris',
  targets: { daily_kcal: null, daily_protein_g: null },
  places: ['Home', 'Restaurant', 'Other'],
  favorites: { pinned: [], hidden: [] },
  items: [],
});

/**
 * Result statuses:
 * - logged          done: label `logged`, close
 * - duplicate       a log whose id already exists: label `duplicate`, close
 * - invalid         rejected command: label `invalid`, comment, close
 * - estimate-failed Claude failed (usage limit, bad output…): stays open, retried
 * - claude-auth     Claude token problem: stays open, retried
 * - waiting         depends on a meal whose log is still open: stays open, no comment
 * - cancelled       a failed log deleted in the same batch: close as `logged`
 * - pending         optimistic mode only: an estimate is on its way
 */

/**
 * @param entries   current entries (all years)
 * @param config    current config
 * @param commands  [{ issue, command } | { issue, error }] in issue order
 * @param estimates { [mealId]: { ok: true, estimate } | { ok: false, error, kind?: 'auth' | 'failed' } }
 *                  or null in optimistic mode
 * @param opts      { now: ISO string, model: string, optimistic: boolean }
 * @returns {{ entries, config, results, requests }}
 *   requests: meals that need an estimate, latest fields per id
 */
export function applyCommands(entries, config, commands, estimates = null, opts = {}) {
  const now = opts.now || new Date().toISOString();
  const optimistic = opts.optimistic ?? estimates === null;
  const byId = new Map(entries.map((e) => [e.id, { ...e }]));
  let cfg = normalizeConfig(config);
  const results = [];
  const requests = new Map();
  const failed = new Map(); // meal id -> index in results of its open log

  const getEstimate = (id) => {
    if (!estimates) return null;
    const e = estimates[id];
    if (!e) return { ok: false, error: 'no estimate was produced for this meal', kind: 'failed' };
    if (!e.ok) return e;
    const v = validateEstimate({ ...e.estimate, id });
    return v.ok ? v : { ok: false, error: v.error, kind: 'failed' };
  };

  const failResult = (issue, id, est) => ({
    issue,
    id,
    status: est.kind === 'auth' ? 'claude-auth' : 'estimate-failed',
    message: est.error,
  });

  for (const item of commands) {
    const { issue } = item;
    if (item.error) {
      results.push({ issue, status: 'invalid', message: item.error });
      continue;
    }
    const cmd = item.command;
    switch (cmd.type) {
      case 'log': {
        if (byId.has(cmd.id)) {
          // Same issue already applied (e.g. a run pushed but failed before closing): just close it.
          if (issue != null && byId.get(cmd.id).issue === issue) {
            results.push({ issue, id: cmd.id, status: 'logged', already: true });
            break;
          }
          results.push({ issue, id: cmd.id, status: 'duplicate', message: 'This meal was already logged.' });
          break;
        }
        if (failed.has(cmd.id)) {
          results.push({ issue, id: cmd.id, status: 'duplicate', message: 'This meal is already waiting in another issue.' });
          break;
        }
        const entry = newEntry(cmd, issue, now);
        if (cmd.values) {
          Object.assign(entry, {
            kcal: roundK(cmd.values.kcal),
            protein_g: Math.round(cmd.values.protein_g),
            items: (cmd.values.items || []).map(cleanItem),
            source: cmd.from_favorite ? 'favorite' : 'manual',
            library_name: cmd.from_favorite || defaultLibraryName(cmd),
          });
          if (optimistic) entry.syncing = true;
          byId.set(entry.id, entry);
          results.push({ issue, id: entry.id, status: 'logged' });
          break;
        }
        requests.set(cmd.id, requestOf(entry));
        if (optimistic) {
          entry.pending = 'estimate';
          entry.syncing = true;
          byId.set(entry.id, entry);
          results.push({ issue, id: entry.id, status: 'pending' });
          break;
        }
        const est = getEstimate(cmd.id);
        if (!est.ok) {
          failed.set(cmd.id, results.length);
          results.push(failResult(issue, cmd.id, est));
          break;
        }
        fillFromEstimate(entry, est.estimate, opts.model);
        byId.set(entry.id, entry);
        results.push({ issue, id: entry.id, status: 'logged', estimate: est.estimate });
        break;
      }

      case 'update': {
        if (failed.has(cmd.id)) {
          results.push({ issue, id: cmd.id, status: 'waiting', message: 'Waiting for the meal to be logged first.' });
          break;
        }
        const old = byId.get(cmd.id);
        if (!old) {
          results.push({ issue, id: cmd.id, status: 'invalid', message: `No meal with id ${cmd.id}: it may have been deleted.` });
          break;
        }
        const e = { ...old };
        const c = cmd.changes || {};
        for (const k of ['slot', 'place', 'portion', 'eaten_at', 'local_date', 'description']) if (k in c) e[k] = c[k];

        if (cmd.reestimate) {
          requests.set(e.id, requestOf(e));
          if (optimistic) {
            e.pending = 'estimate';
            e.syncing = true;
            e.updated_at = now;
            byId.set(e.id, e);
            results.push({ issue, id: e.id, status: 'pending' });
            break;
          }
          const est = getEstimate(e.id);
          if (!est.ok) {
            results.push(failResult(issue, e.id, est));
            break; // nothing changes until the estimate succeeds
          }
          fillFromEstimate(e, est.estimate, opts.model);
          e.original_estimate = null;
          e.updated_at = now;
          byId.set(e.id, e);
          results.push({ issue, id: e.id, status: 'logged', estimate: est.estimate });
          break;
        }

        if ('kcal' in c || 'protein_g' in c) {
          if (e.original_estimate == null && e.source === 'claude' && typeof old.kcal === 'number') {
            e.original_estimate = { kcal: old.kcal, protein_g: old.protein_g };
          }
          if ('kcal' in c) e.kcal = roundK(c.kcal);
          if ('protein_g' in c) e.protein_g = Math.round(c.protein_g);
          e.source = 'manual';
          if (e.pending) delete e.pending;
        }
        e.updated_at = now;
        if (optimistic) e.syncing = true;
        byId.set(e.id, e);
        results.push({ issue, id: e.id, status: 'logged' });
        break;
      }

      case 'delete': {
        if (failed.has(cmd.id)) {
          const i = failed.get(cmd.id);
          results[i] = { ...results[i], status: 'cancelled', message: 'Deleted before it was estimated.' };
          failed.delete(cmd.id);
          requests.delete(cmd.id);
        }
        if (byId.has(cmd.id)) {
          byId.delete(cmd.id);
          requests.delete(cmd.id);
        }
        results.push({ issue, id: cmd.id, status: 'logged' });
        break;
      }

      case 'config':
        cfg = applyConfigChanges(cfg, cmd.changes);
        results.push({ issue, status: 'logged' });
        break;

      case 'retry':
        results.push({ issue, status: 'logged' });
        break;

      default:
        results.push({ issue, status: 'invalid', message: `Unknown command type ${cmd.type}.` });
    }
  }

  return {
    entries: sortEntries([...byId.values()]),
    config: cfg,
    results,
    requests: [...requests.values()],
  };
}

/** Only the meals that still need an estimate, as sent to Claude. */
export function estimateRequests(entries, config, commands) {
  return applyCommands(entries, config, commands, null, { optimistic: true }).requests;
}

// ---------------------------------------------------------------- helpers

function newEntry(cmd, issue, now) {
  return {
    id: cmd.id,
    eaten_at: cmd.eaten_at,
    local_date: cmd.local_date,
    slot: cmd.slot,
    place: cmd.place ?? null,
    portion: cmd.portion || 'normal',
    description: (cmd.description || cmd.from_favorite || '').trim(),
    kcal: null,
    protein_g: null,
    items: [],
    known_items: (cmd.known_items || []).map(cleanKnown),
    confidence: null,
    assumptions: '',
    library_name: '',
    source: 'claude',
    model: null,
    original_estimate: null,
    issue: issue ?? null,
    created_at: now,
    updated_at: now,
  };
}

function fillFromEstimate(e, est, model) {
  const known = e.known_items || [];
  const k = known.reduce((s, i) => s + i.kcal, 0);
  const p = known.reduce((s, i) => s + i.protein_g, 0);
  e.kcal = roundK(est.kcal + k);
  e.protein_g = Math.round(est.protein_g + p);
  e.items = [...known.map(knownAsItem), ...est.items];
  e.confidence = est.confidence;
  e.assumptions = est.assumptions;
  e.library_name = est.library_name || defaultLibraryName(e);
  const suffix = ` + ${known.map(knownLabel).join(', ')}`;
  if (known.length && !e.library_name.endsWith(suffix)) e.library_name += suffix;
  e.source = 'claude';
  e.model = model || null;
  delete e.pending;
}

/** Known item line: kcal/protein are totals for the quantity. */
function cleanKnown(it) {
  return { name: String(it.name).trim(), qty: it.qty, kcal: Math.round(it.kcal), protein_g: Math.round(it.protein_g * 10) / 10 };
}
export function knownLabel(it) {
  return it.qty === 1 ? it.name : `${it.qty} × ${it.name}`;
}
function knownAsItem(it) {
  return { name: knownLabel(it), kcal: roundK(it.kcal), protein_g: Math.round(it.protein_g) };
}

function requestOf(e) {
  return { id: e.id, eaten_at: e.eaten_at, slot: e.slot, place: e.place, portion: e.portion, description: e.description };
}

function cleanItem(it) {
  return { name: String(it.name).trim(), kcal: roundK(it.kcal || 0), protein_g: Math.round(it.protein_g || 0) };
}

const roundK = (n) => Math.round(n / 10) * 10;

export function defaultLibraryName(m) {
  const d = (m.description || '').trim();
  return m.place ? `${m.place} · ${d}` : d;
}

export function normalizeConfig(c) {
  const base = structuredClone(DEFAULT_CONFIG);
  if (!c) return base;
  return {
    ...base,
    ...c,
    targets: { ...base.targets, ...(c.targets || {}) },
    favorites: { ...base.favorites, ...(c.favorites || {}) },
    places: Array.isArray(c.places) ? [...c.places] : base.places,
    items: Array.isArray(c.items) ? c.items.map((i) => ({ ...i })) : [],
  };
}

export function applyConfigChanges(cfg, changes = {}) {
  const out = normalizeConfig(cfg);
  if (changes.targets) out.targets = { ...out.targets, ...changes.targets };
  if (changes.places) out.places = [...new Set(changes.places.map((p) => p.trim()).filter(Boolean))];
  if (changes.favorites) out.favorites = { ...out.favorites, ...changes.favorites };
  if (changes.timezone) out.timezone = changes.timezone;
  if (changes.items) {
    const seen = new Set();
    out.items = [];
    for (const it of changes.items) {
      const name = it.name.replace(/\s+/g, ' ').trim();
      const key = name.toLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      out.items.push({ name, kcal: Math.round(it.kcal), protein_g: Math.round(it.protein_g * 10) / 10 });
    }
  }
  return out;
}

export function sortEntries(list) {
  return list.sort((a, b) => Date.parse(a.eaten_at) - Date.parse(b.eaten_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// ---------------------------------------------------------------- JSONL files

/** Entry with canonical key order and no transient (UI-only) fields. */
export function canonicalEntry(e) {
  const out = {};
  for (const k of ENTRY_KEYS) out[k] = e[k] === undefined ? null : e[k];
  if (!Array.isArray(out.items)) out.items = [];
  if (!Array.isArray(out.known_items)) out.known_items = [];
  if (out.assumptions == null) out.assumptions = '';
  if (out.library_name == null) out.library_name = '';
  return out;
}

export function yearOf(e) {
  return e.local_date.slice(0, 4);
}

/** { "2026": [entries…] } */
export function splitByYear(entries) {
  const out = {};
  for (const e of entries) (out[yearOf(e)] ||= []).push(e);
  for (const y of Object.keys(out)) sortEntries(out[y]);
  return out;
}

export function toJsonl(entries) {
  return sortEntries([...entries]).map((e) => JSON.stringify(canonicalEntry(e))).join('\n') + (entries.length ? '\n' : '');
}

/** Parse a JSONL file; bad lines are reported, not fatal. */
export function parseJsonl(text) {
  const entries = [];
  const errors = [];
  (text || '').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    try {
      entries.push(JSON.parse(line));
    } catch (e) {
      errors.push({ line: i + 1, error: e.message });
    }
  });
  return { entries, errors };
}

/**
 * Year files to (re)write after a change: { "2026": "jsonl text" } for every
 * year whose content differs between `before` and `after` (including years
 * that became empty).
 */
export function changedYearFiles(before, after) {
  const a = splitByYear(before);
  const b = splitByYear(after);
  const out = {};
  for (const y of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const ta = toJsonl(a[y] || []);
    const tb = toJsonl(b[y] || []);
    if (ta !== tb) out[y] = tb;
  }
  return out;
}
