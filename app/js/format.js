// Display formatting.

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const int = (n) => nf.format(Math.round(n || 0));

const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const dayShort = (i) => DAY[i];
export const dayLong = (i) => DAY_LONG[i];

/** "6 Dec" */
export function dateShort(date) {
  const [, m, d] = date.split('-').map(Number);
  return `${d} ${MON[m - 1]}`;
}

/** "30 Nov – 6 Dec" */
export function range(a, b) {
  return `${dateShort(a)} – ${dateShort(b)}`;
}

export function time(eatenAt) {
  const m = /T(\d{2}):(\d{2})/.exec(eatenAt || '');
  return m ? `${m[1]}:${m[2]}` : '';
}

export const SLOT_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };

export function ago(ms, now = Date.now()) {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function paceLabel(p, unit) {
  if (!p) return null;
  const d = Math.round(p.diff);
  if (Math.abs(d) < (unit === 'kcal' ? 50 : 3)) return { text: 'On pace', cls: 'under' };
  return { text: `${int(Math.abs(d))} ${unit} ${d < 0 ? 'under' : 'over'} pace`, cls: d < 0 ? 'under' : 'over' };
}

/** Description including known items of an itemized meal. */
export function mealText(e) {
  const known = (e.known_items || []).map((i) => (i.qty === 1 ? i.name : `${i.qty} × ${i.name}`));
  return [e.description, ...known].filter(Boolean).join(' + ');
}
