// ISO weeks, local dates, time zones, aggregation and pace.
// Pure module: no DOM, no Node APIs. Dates are "YYYY-MM-DD" strings in the
// eater's local calendar; all calendar arithmetic is done in UTC so DST never
// shifts a day.

const DAY_MS = 86400000;

/** "YYYY-MM-DD" -> UTC midnight timestamp. */
export function dateToUtc(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Bad date: ${date}`);
  return Date.UTC(+m[1], +m[2] - 1, +m[3]);
}

/** UTC timestamp -> "YYYY-MM-DD". */
export function utcToDate(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function addDays(date, n) {
  return utcToDate(dateToUtc(date) + n * DAY_MS);
}

/** Days from a to b (b - a). */
export function daysBetween(a, b) {
  return Math.round((dateToUtc(b) - dateToUtc(a)) / DAY_MS);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(date) {
  return (new Date(dateToUtc(date)).getUTCDay() + 6) % 7;
}

/** ISO 8601 week of a local date: { year, week, key: "2026-W53" }. */
export function isoWeek(date) {
  const ms = dateToUtc(date);
  // Thursday of this week decides the ISO year.
  const thursday = ms + (3 - weekdayIndex(date)) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const week = Math.floor((thursday - jan1) / DAY_MS / 7) + 1;
  return { year, week, key: `${year}-W${pad(week)}` };
}

export function weekKey(date) {
  return isoWeek(date).key;
}

/** Monday of the ISO week containing `date`. */
export function weekStart(date) {
  return addDays(date, -weekdayIndex(date));
}

/** Monday of an ISO week key such as "2026-W53". */
export function weekKeyStart(key) {
  const m = /^(\d{4})-W(\d{2})$/.exec(key);
  if (!m) throw new Error(`Bad week key: ${key}`);
  // Jan 4 is always in week 1.
  const jan4 = `${m[1]}-01-04`;
  return addDays(weekStart(jan4), (+m[2] - 1) * 7);
}

/** The seven dates (Mon..Sun) of the week containing `date`. */
export function weekDates(date) {
  const start = weekStart(date);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

// ---------------------------------------------------------------- time zones

const dtfCache = new Map();
function dtf(timeZone) {
  let f = dtfCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    dtfCache.set(timeZone, f);
  }
  return f;
}

/** Wall-clock parts of an instant in a time zone, plus its UTC offset in minutes. */
export function zonedParts(instant, timeZone) {
  const ms = typeof instant === 'number' ? instant : instant instanceof Date ? instant.getTime() : Date.parse(instant);
  const p = {};
  for (const { type, value } of dtf(timeZone).formatToParts(new Date(ms))) p[type] = value;
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  const offset = Math.round((wall - Math.floor(ms / 1000) * 1000) / 60000);
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    hour: +p.hour,
    minute: +p.minute,
    second: +p.second,
    offset,
  };
}

export function formatOffset(minutes) {
  const sign = minutes < 0 ? '-' : '+';
  const a = Math.abs(minutes);
  return `${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/**
 * Local ISO timestamp with offset, e.g. "2026-12-08T12:31:00+01:00", and the
 * local date, for an instant seen from a time zone.
 */
export function toLocal(instant, timeZone) {
  const z = zonedParts(instant, timeZone);
  return {
    eaten_at: `${z.date}T${pad(z.hour)}:${pad(z.minute)}:00${formatOffset(z.offset)}`,
    local_date: z.date,
    hour: z.hour,
    minute: z.minute,
  };
}

/**
 * Turn a wall-clock date + time in a zone into a local ISO timestamp, e.g. the
 * date/time picker's "2026-12-07" + "20:15" in Europe/Paris.
 */
export function fromWallClock(date, time, timeZone) {
  const [h, mi] = time.split(':').map(Number);
  const guess = dateToUtc(date) + (h * 60 + mi) * 60000;
  // Two passes handle offsets on both sides of a DST change.
  let ms = guess - zonedParts(guess, timeZone).offset * 60000;
  ms = guess - zonedParts(ms, timeZone).offset * 60000;
  return toLocal(ms, timeZone);
}

/** Today's local date in a zone. */
export function today(timeZone, now = Date.now()) {
  return zonedParts(now, timeZone).date;
}

/** Hour and minute from a local ISO timestamp, read from the string itself. */
export function localTimeOf(eatenAt) {
  const m = /T(\d{2}):(\d{2})/.exec(eatenAt || '');
  return m ? { hour: +m[1], minute: +m[2] } : null;
}

/** Default slot for a wall-clock time (spec §7.2). */
export function slotForTime(hour, minute = 0) {
  const t = hour * 60 + minute;
  if (t < 10 * 60 + 30) return 'breakfast';
  if (t < 15 * 60) return 'lunch';
  if (t < 18 * 60) return 'snack';
  return 'dinner';
}

// ---------------------------------------------------------------- aggregation

function counted(e) {
  return typeof e.kcal === 'number' && !e.pending;
}

/** Totals per local date: Map(date -> { kcal, protein_g, count }). Pending placeholders are not counted. */
export function dayTotals(entries) {
  const map = new Map();
  for (const e of entries) {
    if (!counted(e)) continue;
    const t = map.get(e.local_date) || { kcal: 0, protein_g: 0, count: 0 };
    t.kcal += e.kcal;
    t.protein_g += e.protein_g || 0;
    t.count += 1;
    map.set(e.local_date, t);
  }
  return map;
}

/**
 * Days of the week that have counted so far, today included: 0 for a future
 * week, 7 for a past one.
 */
export function daysElapsed(weekDate, todayDate) {
  const start = weekStart(weekDate);
  const d = daysBetween(start, todayDate);
  if (d < 0) return 0;
  return Math.min(7, d + 1);
}

/** Pace: expected = daily target × days elapsed; diff = actual - expected (negative = under pace). */
export function pace(actual, dailyTarget, elapsed) {
  if (dailyTarget == null) return null;
  const expected = dailyTarget * elapsed;
  return { expected, actual, diff: actual - expected };
}

/**
 * Summary of one ISO week.
 * @param entries all entries (any dates)
 * @param date any date inside the week
 * @param targets {daily_kcal, daily_protein_g} (nullable)
 * @param todayDate today's local date
 */
export function weekSummary(entries, date, targets = {}, todayDate = date) {
  const dates = weekDates(date);
  const totals = dayTotals(entries.filter((e) => dates.includes(e.local_date)));
  const days = dates.map((d) => ({ date: d, ...(totals.get(d) || { kcal: 0, protein_g: 0, count: 0 }) }));
  const kcal = days.reduce((s, d) => s + d.kcal, 0);
  const protein_g = days.reduce((s, d) => s + d.protein_g, 0);
  const daysLogged = days.filter((d) => d.count > 0).length;
  const elapsed = daysElapsed(date, todayDate);
  const dk = targets?.daily_kcal ?? null;
  const dp = targets?.daily_protein_g ?? null;
  return {
    week: isoWeek(date).key,
    start: dates[0],
    end: dates[6],
    days,
    kcal,
    protein_g,
    daysLogged,
    daysElapsed: elapsed,
    avgKcal: daysLogged ? Math.round(kcal / daysLogged) : 0,
    avgProtein: daysLogged ? Math.round(protein_g / daysLogged) : 0,
    target: {
      weekly_kcal: dk == null ? null : dk * 7,
      weekly_protein_g: dp == null ? null : dp * 7,
    },
    pace: {
      kcal: pace(kcal, dk, elapsed),
      protein_g: pace(protein_g, dp, elapsed),
    },
  };
}

/** Summaries of the last `n` weeks, newest first, ending with the week of `todayDate`. */
export function recentWeeks(entries, todayDate, n = 12, targets = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(weekSummary(entries, addDays(todayDate, -7 * i), targets, todayDate));
  }
  return out;
}

function pad(n) {
  return String(n).padStart(2, '0');
}
