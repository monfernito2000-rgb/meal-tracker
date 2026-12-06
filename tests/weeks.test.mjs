import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isoWeek, weekStart, weekDates, weekKeyStart, addDays, toLocal, fromWallClock, today,
  slotForTime, dayTotals, weekSummary, recentWeeks, daysElapsed, localTimeOf,
} from '../core/weeks.mjs';

const e = (local_date, kcal, protein_g = 10, extra = {}) => ({ id: `${local_date}-${kcal}`, local_date, eaten_at: `${local_date}T12:00:00+01:00`, kcal, protein_g, ...extra });

test('ISO weeks: 2026 has 53 weeks; W53 is Mon 28 Dec 2026 – Sun 3 Jan 2027', () => {
  assert.equal(isoWeek('2026-12-28').key, '2026-W53');
  assert.equal(isoWeek('2027-01-03').key, '2026-W53');
  assert.equal(isoWeek('2027-01-04').key, '2027-W01');
  assert.equal(isoWeek('2026-12-27').key, '2026-W52');
  assert.equal(isoWeek('2026-01-01').key, '2026-W01'); // a Thursday
  assert.equal(isoWeek('2025-12-29').key, '2026-W01'); // Monday of 2026-W01
  assert.equal(isoWeek('2021-01-03').key, '2020-W53');
  assert.equal(weekStart('2027-01-03'), '2026-12-28');
  assert.equal(weekKeyStart('2026-W53'), '2026-12-28');
  assert.equal(weekKeyStart('2026-W01'), '2025-12-29');
  assert.deepEqual(weekDates('2026-12-30'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
});

test('addDays crosses months, years and DST without drifting', () => {
  assert.equal(addDays('2026-03-28', 1), '2026-03-29');
  assert.equal(addDays('2026-03-29', 1), '2026-03-30');
  assert.equal(addDays('2026-10-25', 1), '2026-10-26');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
});

test('local timestamps across DST in Europe/Paris', () => {
  // Spring forward: 2026-03-29 02:00 -> 03:00
  assert.equal(toLocal('2026-03-29T00:30:00Z', 'Europe/Paris').eaten_at, '2026-03-29T01:30:00+01:00');
  assert.equal(toLocal('2026-03-29T01:30:00Z', 'Europe/Paris').eaten_at, '2026-03-29T03:30:00+02:00');
  // Fall back: 2026-10-25 03:00 -> 02:00
  assert.equal(toLocal('2026-10-25T00:30:00Z', 'Europe/Paris').eaten_at, '2026-10-25T02:30:00+02:00');
  assert.equal(toLocal('2026-10-25T01:30:00Z', 'Europe/Paris').eaten_at, '2026-10-25T02:30:00+01:00');
  // Late dinner: local date differs from the UTC date
  const late = toLocal('2026-12-31T23:30:00Z', 'Europe/Paris');
  assert.equal(late.local_date, '2027-01-01');
  assert.equal(late.eaten_at, '2027-01-01T00:30:00+01:00');
});

test('wall clock -> local timestamp, both sides of DST', () => {
  assert.equal(fromWallClock('2026-03-28', '20:15', 'Europe/Paris').eaten_at, '2026-03-28T20:15:00+01:00');
  assert.equal(fromWallClock('2026-03-29', '20:15', 'Europe/Paris').eaten_at, '2026-03-29T20:15:00+02:00');
  assert.equal(fromWallClock('2026-10-25', '12:00', 'Europe/Paris').eaten_at, '2026-10-25T12:00:00+01:00');
  assert.equal(fromWallClock('2026-12-08', '12:31', 'Europe/Paris').eaten_at, '2026-12-08T12:31:00+01:00');
  assert.equal(fromWallClock('2026-07-01', '08:00', 'America/New_York').eaten_at, '2026-07-01T08:00:00-04:00');
});

test('today() in a zone', () => {
  assert.equal(today('Europe/Paris', Date.parse('2026-12-06T23:30:00Z')), '2026-12-07');
  assert.equal(today('UTC', Date.parse('2026-12-06T23:30:00Z')), '2026-12-06');
});

test('default slot by time', () => {
  assert.equal(slotForTime(7, 0), 'breakfast');
  assert.equal(slotForTime(10, 29), 'breakfast');
  assert.equal(slotForTime(10, 30), 'lunch');
  assert.equal(slotForTime(14, 59), 'lunch');
  assert.equal(slotForTime(15, 0), 'snack');
  assert.equal(slotForTime(17, 59), 'snack');
  assert.equal(slotForTime(18, 0), 'dinner');
  assert.equal(slotForTime(23, 50), 'dinner');
  assert.deepEqual(localTimeOf('2026-12-08T12:31:00+01:00'), { hour: 12, minute: 31 });
});

test('day totals skip pending placeholders', () => {
  const t = dayTotals([e('2026-12-07', 500, 20), e('2026-12-07', 300, 5), { ...e('2026-12-07', 0), kcal: null, pending: 'estimate' }, e('2026-12-08', 700, 30)]);
  assert.deepEqual(t.get('2026-12-07'), { kcal: 800, protein_g: 25, count: 2 });
  assert.deepEqual(t.get('2026-12-08'), { kcal: 700, protein_g: 30, count: 1 });
});

test('week summary across New Year, with targets and pace', () => {
  const entries = [e('2026-12-27', 999), e('2026-12-28', 2000, 80), e('2026-12-31', 2500, 90), e('2027-01-01', 1500, 60), e('2027-01-04', 999)];
  const s = weekSummary(entries, '2027-01-01', { daily_kcal: 2000, daily_protein_g: 100 }, '2027-01-01');
  assert.equal(s.week, '2026-W53');
  assert.equal(s.kcal, 6000);
  assert.equal(s.protein_g, 230);
  assert.equal(s.daysLogged, 3);
  assert.equal(s.daysElapsed, 5); // Mon..Fri, today included
  assert.equal(s.avgKcal, 2000);
  assert.deepEqual(s.target, { weekly_kcal: 14000, weekly_protein_g: 700 });
  assert.deepEqual(s.pace.kcal, { expected: 10000, actual: 6000, diff: -4000 });
  assert.deepEqual(s.pace.protein_g, { expected: 500, actual: 230, diff: -270 });
  assert.deepEqual(s.days.map((d) => d.kcal), [2000, 0, 0, 2500, 1500, 0, 0]);
});

test('no targets -> no pace', () => {
  const s = weekSummary([e('2026-12-08', 500)], '2026-12-08', { daily_kcal: null, daily_protein_g: null }, '2026-12-08');
  assert.equal(s.pace.kcal, null);
  assert.equal(s.target.weekly_kcal, null);
});

test('days elapsed: past, current, future weeks', () => {
  assert.equal(daysElapsed('2026-12-08', '2026-12-07'), 1);
  assert.equal(daysElapsed('2026-12-08', '2026-12-13'), 7);
  assert.equal(daysElapsed('2026-12-08', '2026-12-20'), 7);
  assert.equal(daysElapsed('2026-12-08', '2026-12-06'), 0);
});

test('an entry moved to another day counts on its new day', () => {
  const before = [e('2026-12-07', 800)];
  const after = [{ ...before[0], local_date: '2026-12-13', eaten_at: '2026-12-13T20:00:00+01:00' }];
  assert.deepEqual(weekSummary(before, '2026-12-07').days.map((d) => d.kcal), [800, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(weekSummary(after, '2026-12-07').days.map((d) => d.kcal), [0, 0, 0, 0, 0, 0, 800]);
});

test('recent weeks, newest first, averages over logged days', () => {
  const ws = recentWeeks([e('2026-12-07', 2000), e('2026-12-08', 1000), e('2026-11-30', 1800)], '2026-12-08', 3);
  assert.deepEqual(ws.map((w) => w.week), ['2026-W50', '2026-W49', '2026-W48']);
  assert.equal(ws[0].avgKcal, 1500);
  assert.equal(ws[0].daysLogged, 2);
  assert.equal(ws[1].kcal, 1800);
  assert.equal(ws[2].daysLogged, 0);
  assert.equal(ws[2].avgKcal, 0);
});
