// Build, parse and validate the JSON commands carried by `meal` issues (spec §4.2).
// Pure module: no DOM, no Node APIs.

import { toLocal, slotForTime } from './weeks.mjs';

export const MARKER = '<!-- meal-command v1 -->';
export const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'];
export const PORTIONS = ['small', 'normal', 'large'];
export const TYPES = ['log', 'update', 'delete', 'config', 'retry'];
export const UPDATE_FIELDS = ['slot', 'place', 'portion', 'eaten_at', 'local_date', 'description', 'kcal', 'protein_g'];
export const TITLE_MAX = 80;

const SLOT_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };

/**
 * A new meal id from the local timestamp: m_YYYYMMDD_HHMM_xxxx.
 * `rand` returns a float in [0, 1) (Math.random by default).
 */
export function newMealId(eatenAt, rand = Math.random) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(eatenAt);
  if (!m) throw new Error(`Bad eaten_at: ${eatenAt}`);
  let suffix = '';
  for (let i = 0; i < 4; i++) suffix += '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(rand() * 36)];
  return `m_${m[1]}${m[2]}${m[3]}_${m[4]}${m[5]}_${suffix}`;
}

// ---------------------------------------------------------------- builders

export function logCommand({ id, eaten_at, local_date, slot, place, portion = 'normal', description, values = null, from_favorite = null, known_items = null }) {
  const cmd = { v: 1, type: 'log', id, eaten_at, local_date, slot, place: place ?? null, portion, description, values, from_favorite };
  if (known_items && known_items.length) cmd.known_items = known_items;
  return cmd;
}

export function updateCommand(id, changes, reestimate = false) {
  return { v: 1, type: 'update', id, changes, reestimate: !!reestimate };
}

export function deleteCommand(id) {
  return { v: 1, type: 'delete', id };
}

export function configCommand(changes) {
  return { v: 1, type: 'config', changes };
}

export function retryCommand() {
  return { v: 1, type: 'retry' };
}

/** Issue body: marker + fenced JSON block. */
export function commandBody(cmd) {
  return `${MARKER}\n\`\`\`json\n${JSON.stringify(cmd, null, 2)}\n\`\`\`\n`;
}

/** Human-readable issue title, truncated to ~80 characters. */
export function commandTitle(cmd, describe = {}) {
  let t;
  switch (cmd.type) {
    case 'log':
      t = [SLOT_LABEL[cmd.slot] || 'Meal', cmd.place, cmd.description].filter(Boolean).join(' · ');
      break;
    case 'update':
      t = `Edit · ${describe.description || cmd.id}${cmd.reestimate ? ' · re-estimate' : ''}`;
      break;
    case 'delete':
      t = `Delete · ${describe.description || cmd.id}`;
      break;
    case 'config':
      t = `Settings · ${Object.keys(cmd.changes || {}).join(', ') || 'change'}`;
      break;
    case 'retry':
      t = 'Retry';
      break;
    default:
      t = String(cmd.type);
  }
  t = t.replace(/\s+/g, ' ').trim();
  return t.length > TITLE_MAX ? t.slice(0, TITLE_MAX - 1).trimEnd() + '…' : t;
}

// ---------------------------------------------------------------- validation

const isStr = (x) => typeof x === 'string' && x.trim() !== '';
const isNum = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const isDate = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
const isLocalIso = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/.test(x) && !Number.isNaN(Date.parse(x));

function validateValues(v, errors) {
  if (v == null) return;
  if (typeof v !== 'object') return errors.push('values must be an object or null');
  if (!isNum(v.kcal)) errors.push('values.kcal must be a number ≥ 0');
  if (!isNum(v.protein_g)) errors.push('values.protein_g must be a number ≥ 0');
  if (v.items != null) {
    if (!Array.isArray(v.items)) errors.push('values.items must be an array');
    else for (const it of v.items) if (!it || !isStr(it.name)) errors.push('values.items[].name is required');
  }
}

function validateKnownItem(it, errors) {
  if (!it || typeof it !== 'object') return errors.push('known_items entries must be objects');
  if (!isStr(it.name)) errors.push('known_items[].name is required');
  if (!(typeof it.qty === 'number' && it.qty > 0 && it.qty <= 100)) errors.push('known_items[].qty must be a number > 0');
  if (!isNum(it.kcal) || it.kcal > 5000) errors.push('known_items[].kcal must be 0–5000');
  if (!isNum(it.protein_g) || it.protein_g > 400) errors.push('known_items[].protein_g must be 0–400');
}

function validateSavedItem(it, errors) {
  if (!it || typeof it !== 'object') return errors.push('items entries must be objects');
  if (!isStr(it.name)) errors.push('items[].name is required');
  if (!isNum(it.kcal) || it.kcal > 5000) errors.push('items[].kcal must be 0–5000');
  if (!isNum(it.protein_g) || it.protein_g > 400) errors.push('items[].protein_g must be 0–400');
}

/** Returns a list of problems (empty when the command is valid). */
export function validateCommand(cmd) {
  const errors = [];
  if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) return ['command must be a JSON object'];
  if (cmd.v !== 1) errors.push('unsupported version (v must be 1)');
  if (!TYPES.includes(cmd.type)) return [...errors, `unknown type: ${JSON.stringify(cmd.type)}`];

  switch (cmd.type) {
    case 'log':
      if (!isStr(cmd.id)) errors.push('id is required');
      if (!isLocalIso(cmd.eaten_at)) errors.push('eaten_at must be a local ISO timestamp with offset');
      if (!isDate(cmd.local_date)) errors.push('local_date must be YYYY-MM-DD');
      else if (isLocalIso(cmd.eaten_at) && cmd.eaten_at.slice(0, 10) !== cmd.local_date) errors.push('local_date must match eaten_at');
      if (!SLOTS.includes(cmd.slot)) errors.push('slot must be one of ' + SLOTS.join(', '));
      if (!PORTIONS.includes(cmd.portion)) errors.push('portion must be one of ' + PORTIONS.join(', '));
      if (cmd.place != null && typeof cmd.place !== 'string') errors.push('place must be a string or null');
      if (!isStr(cmd.description) && !cmd.values) errors.push('description is required');
      validateValues(cmd.values, errors);
      if (cmd.known_items != null) {
        if (!Array.isArray(cmd.known_items)) errors.push('known_items must be a list');
        else if (cmd.values) errors.push('known_items cannot be combined with values');
        else for (const it of cmd.known_items) validateKnownItem(it, errors);
      }
      if (cmd.from_favorite != null && typeof cmd.from_favorite !== 'string') errors.push('from_favorite must be a string or null');
      break;
    case 'update': {
      if (!isStr(cmd.id)) errors.push('id is required');
      const c = cmd.changes;
      if (!c || typeof c !== 'object' || Array.isArray(c)) {
        errors.push('changes must be an object');
        break;
      }
      for (const k of Object.keys(c)) if (!UPDATE_FIELDS.includes(k)) errors.push(`cannot change ${k}`);
      if ('slot' in c && !SLOTS.includes(c.slot)) errors.push('bad slot');
      if ('portion' in c && !PORTIONS.includes(c.portion)) errors.push('bad portion');
      if ('place' in c && c.place != null && typeof c.place !== 'string') errors.push('bad place');
      if ('description' in c && !isStr(c.description)) errors.push('description cannot be empty');
      if ('kcal' in c && !isNum(c.kcal)) errors.push('kcal must be a number ≥ 0');
      if ('protein_g' in c && !isNum(c.protein_g)) errors.push('protein_g must be a number ≥ 0');
      if (('eaten_at' in c) !== ('local_date' in c)) errors.push('eaten_at and local_date must change together');
      else if ('eaten_at' in c) {
        if (!isLocalIso(c.eaten_at) || !isDate(c.local_date) || c.eaten_at.slice(0, 10) !== c.local_date) errors.push('bad eaten_at/local_date');
      }
      if (cmd.reestimate != null && typeof cmd.reestimate !== 'boolean') errors.push('reestimate must be a boolean');
      if (!Object.keys(c).length && !cmd.reestimate) errors.push('nothing to change');
      break;
    }
    case 'delete':
      if (!isStr(cmd.id)) errors.push('id is required');
      break;
    case 'config': {
      const c = cmd.changes;
      if (!c || typeof c !== 'object' || Array.isArray(c)) {
        errors.push('changes must be an object');
        break;
      }
      for (const k of Object.keys(c)) if (!['targets', 'places', 'favorites', 'timezone', 'items'].includes(k)) errors.push(`cannot change ${k}`);
      if ('items' in c) {
        if (!Array.isArray(c.items)) errors.push('items must be a list');
        else for (const it of c.items) validateSavedItem(it, errors);
      }
      if ('targets' in c) {
        const t = c.targets;
        if (!t || typeof t !== 'object') errors.push('targets must be an object');
        else for (const [k, v] of Object.entries(t)) {
          if (!['daily_kcal', 'daily_protein_g'].includes(k)) errors.push(`unknown target ${k}`);
          else if (v !== null && !(isNum(v) && v > 0)) errors.push(`${k} must be a positive number or null`);
        }
      }
      if ('places' in c && !(Array.isArray(c.places) && c.places.every(isStr))) errors.push('places must be a list of names');
      if ('favorites' in c) {
        const f = c.favorites;
        if (!f || typeof f !== 'object') errors.push('favorites must be an object');
        else for (const [k, v] of Object.entries(f)) {
          if (!['pinned', 'hidden'].includes(k)) errors.push(`unknown favorites field ${k}`);
          else if (!(Array.isArray(v) && v.every(isStr))) errors.push(`favorites.${k} must be a list of names`);
        }
      }
      if ('timezone' in c && !isStr(c.timezone)) errors.push('timezone must be a string');
      break;
    }
    case 'retry':
      break;
  }
  return errors;
}

// ---------------------------------------------------------------- parsing

/** Extracts the JSON text after the marker, or null if there is no command block. */
export function extractBlock(body) {
  if (typeof body !== 'string') return null;
  const i = body.indexOf(MARKER);
  if (i < 0) return null;
  const m = /```(?:json)?\s*\n([\s\S]*?)\n?```/.exec(body.slice(i + MARKER.length));
  return m ? m[1] : '';
}

/**
 * Turn an issue into a command.
 * @param issue { number, title, body, created_at }
 * @param config used for the plain-text fallback's time zone
 * @returns {{ ok: true, command, fallback?: true } | { ok: false, error }}
 */
export function parseIssue(issue, config = {}) {
  const block = extractBlock(issue.body);
  if (block === null) return fallbackLog(issue, config);
  let cmd;
  try {
    cmd = JSON.parse(block);
  } catch (e) {
    return { ok: false, error: `The command block is not valid JSON (${e.message}).` };
  }
  const errors = validateCommand(cmd);
  if (errors.length) return { ok: false, error: `Invalid command: ${errors.join('; ')}.` };
  return { ok: true, command: cmd };
}

/** An issue without a command block (typed by hand) becomes a free-text log. */
export function fallbackLog(issue, config = {}) {
  const text = [issue.title, issue.body]
    .map((s) => (s || '').replace(/<!--[\s\S]*?-->/g, '').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return { ok: false, error: 'The issue is empty: nothing to log.' };
  const tz = config.timezone || 'UTC';
  const local = toLocal(issue.created_at || Date.now(), tz);
  return {
    ok: true,
    fallback: true,
    command: logCommand({
      id: `m_issue_${issue.number}`,
      eaten_at: local.eaten_at,
      local_date: local.local_date,
      slot: slotForTime(local.hour, local.minute),
      place: null,
      portion: 'normal',
      description: text.slice(0, 500),
    }),
  };
}
