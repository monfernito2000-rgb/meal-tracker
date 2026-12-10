// Home screen: what's been eaten on one day versus the daily targets.
import { h } from '../dom.js';
import { dayTotals, addDays, weekdayIndex } from '../../../core/weeks.mjs';
import { int, dayLong, dateShort } from '../format.js';
import { state, currentToday } from '../data.js';
import { syncLine } from './common.js';
import { entryList } from './week.js';

export function todayView({ date, onRetry, onLog }) {
  const todayDate = currentToday();
  const day = date && date <= todayDate ? date : todayDate;
  const isToday = day === todayDate;
  const { entries, config, failed } = state.view;
  const targets = config.targets || {};
  const list = entries.filter((e) => e.local_date === day);
  const tot = dayTotals(list).get(day) || { kcal: 0, protein_g: 0, count: 0 };
  const pending = list.filter((e) => e.pending && !failed.has(e.id)).length;

  const title = isToday ? 'Today' : day === addDays(todayDate, -1) ? 'Yesterday' : dayLong(weekdayIndex(day));
  return [
    h('header', { class: 'top' },
      h('div', null,
        h('h1', null, title),
        h('div', { class: 'sub' }, `${dayLong(weekdayIndex(day))} ${dateShort(day)}`)),
      h('div', { class: 'week-nav' },
        h('a', { class: 'icon-btn', href: `#/today/${addDays(day, -1)}`, 'aria-label': 'Previous day' }, '‹'),
        h('a', { class: 'icon-btn', href: isToday ? null : `#/today/${addDays(day, 1)}`, 'aria-disabled': isToday ? 'true' : null, style: isToday ? { opacity: 0.3, pointerEvents: 'none' } : null, 'aria-label': 'Next day' }, '›'))),
    syncLine(),
    dayCard(tot, targets, pending, isToday),
    entryList(list, failed, onRetry, isToday ? 'Nothing logged today yet.' : 'No meals logged this day.'),
    h('p', { class: 'note', style: { textAlign: 'center' } }, h('a', { href: `#/week/${day}` }, 'See the whole week')),
    h('button', { class: 'fab', onclick: onLog }, '+ Log a meal'),
  ];
}

function dayCard(tot, targets, pendingCount, isToday) {
  const tk = targets.daily_kcal ?? null;
  const tp = targets.daily_protein_g ?? null;
  return h('section', { class: 'card summary today-card' },
    tk != null
      ? counter(tot.kcal, tk, 'kcal', isToday ? 'left' : 'under', 'over', 'big')
      : h('div', { class: 'big num' }, int(tot.kcal), h('span', { class: 'unit' }, 'kcal eaten')),
    tp != null
      ? counter(tot.protein_g, tp, 'g protein', isToday ? 'to go' : 'short', 'over', 'mid', true)
      : h('div', { class: 'mid num' }, int(tot.protein_g), h('span', { class: 'unit' }, 'g protein')),
    pendingCount ? h('span', { class: 'pending-pill' }, `+${pendingCount} pending`) : null,
    tk != null ? bar('Calories', tot.kcal, tk, 'kcal', '') : null,
    tp != null ? bar('Protein', tot.protein_g, tp, 'g', 'protein') : null,
    tk == null && tp == null ? h('p', { class: 'note' }, 'Set daily targets in ', h('a', { href: '#/settings' }, 'Settings'), ' to see what you have left.') : null);
}

/** "1,240 kcal left" (or "180 kcal over"; for protein, going over is good). */
function counter(actual, target, unit, leftWord, overWord, size, overIsGood = false) {
  const left = Math.round(target - actual);
  const over = left < 0;
  const reached = overIsGood && left <= 0;
  const cls = `${size} num ${over && !overIsGood ? 'over' : ''} ${reached ? 'reached' : ''}`.trim();
  return h('div', { class: 'counter' },
    h('div', { class: cls },
      reached ? `✓ ${int(actual)}` : int(Math.abs(left)),
      h('span', { class: 'unit' }, `${unit} ${reached ? '· goal reached' : over ? overWord : leftWord}`)));
}

function bar(label, actual, target, unit, cls) {
  const pct = Math.min(100, (actual / target) * 100);
  const over = !cls && actual > target;
  return h('div', { class: 'progress' },
    h('div', { class: 'row' }, h('span', null, label), h('span', { class: 'num' }, `${int(actual)} / ${int(target)} ${unit}`)),
    h('div', { class: `bar ${cls}${over ? ' over' : ''}`, role: 'progressbar', 'aria-valuenow': Math.round(pct), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': `${label} eaten` },
      h('span', { style: { width: `${pct}%` } })));
}
