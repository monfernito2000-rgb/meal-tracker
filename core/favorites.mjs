// Derive favorites from history (spec §7.4). Favorites are never stored:
// only the pinned/hidden name lists live in config.
// Pure module: no DOM, no Node APIs.

import { daysBetween } from './weeks.mjs';

export function normalizeName(name) {
  return String(name || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param entries   all entries
 * @param config    { favorites: { pinned: [], hidden: [] } }
 * @param todayDate local date
 * @param opts      { windowDays = 90, minCount = 2, limit = 8 }
 * @returns [{ key, name, count, last_used, kcal, protein_g, items, place, portion, description, pinned }]
 *   pinned first, then by count, ties by most recent use.
 */
export function deriveFavorites(entries, config = {}, todayDate, opts = {}) {
  const { windowDays = 90, minCount = 2, limit = 8 } = opts;
  const pinned = new Set((config.favorites?.pinned || []).map(normalizeName));
  const hidden = new Set((config.favorites?.hidden || []).map(normalizeName));

  const groups = new Map();
  for (const e of entries) {
    if (typeof e.kcal !== 'number' || e.pending) continue;
    const key = normalizeName(e.library_name);
    if (!key || hidden.has(key)) continue;
    const age = daysBetween(e.local_date, todayDate);
    const inWindow = age >= 0 && age < windowDays;
    if (!inWindow && !pinned.has(key)) continue;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, count: 0, latest: null }));
    if (inWindow) g.count += 1;
    if (!g.latest || Date.parse(e.eaten_at) > Date.parse(g.latest.eaten_at)) g.latest = e;
  }

  const list = [];
  for (const g of groups.values()) {
    const isPinned = pinned.has(g.key);
    if (!isPinned && g.count < minCount) continue;
    const e = g.latest;
    list.push({
      key: g.key,
      name: e.library_name,
      count: g.count,
      last_used: e.eaten_at,
      kcal: e.kcal,
      protein_g: e.protein_g,
      items: e.items || [],
      place: e.place ?? null,
      portion: e.portion || 'normal',
      description: e.description,
      pinned: isPinned,
    });
  }
  list.sort((a, b) => (b.pinned - a.pinned) || (b.count - a.count) || (Date.parse(b.last_used) - Date.parse(a.last_used)));
  return limit ? list.slice(0, limit) : list;
}
