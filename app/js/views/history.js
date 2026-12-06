import { h } from '../dom.js';
import { recentWeeks } from '../../../core/weeks.mjs';
import { int, range } from '../format.js';
import { state, currentToday } from '../data.js';
import { syncLine } from './common.js';

export function historyView() {
  const todayDate = currentToday();
  const { entries, config } = state.view;
  const weeks = recentWeeks(entries, todayDate, 12, config.targets);
  const max = Math.max(1, ...weeks.map((w) => w.avgKcal), config.targets?.daily_kcal || 0);
  const logged = weeks.filter((w) => w.daysLogged);
  const overall = logged.length
    ? { k: Math.round(logged.reduce((s, w) => s + w.kcal, 0) / logged.reduce((s, w) => s + w.daysLogged, 0)), p: Math.round(logged.reduce((s, w) => s + w.protein_g, 0) / logged.reduce((s, w) => s + w.daysLogged, 0)) }
    : null;
  return [
    h('header', { class: 'top' }, h('div', null, h('h1', null, 'History'), h('div', { class: 'sub' }, 'Last 12 weeks'))),
    syncLine(),
    overall ? h('section', { class: 'card' },
      h('div', { class: 'small muted' }, 'Average per logged day'),
      h('div', { class: 'totals', style: { display: 'flex', gap: '24px', alignItems: 'baseline' } },
        h('div', { class: 'big num' }, int(overall.k), h('span', { class: 'unit' }, 'kcal')),
        h('div', { class: 'mid num' }, int(overall.p), h('span', { class: 'unit' }, 'g protein')))) : null,
    h('ul', { class: 'entries' }, weeks.map((w, i) => h('li', null,
      h('a', { class: 'week-row', href: `#/week/${w.week}` },
        h('div', { class: 'wk' }, i === 0 ? 'This week' : i === 1 ? 'Last week' : `Week ${w.week.slice(-2)}`),
        h('div', { class: 'tot num' }, w.daysLogged ? `${int(w.kcal)} kcal` : '–'),
        h('div', { class: 'rng' }, `${range(w.start, w.end)} · ${w.daysLogged}/7 days logged`),
        h('div', { class: 'avg num' }, w.daysLogged ? `${int(w.avgKcal)} kcal · ${w.avgProtein} g / day` : ''),
        h('div', { class: 'minibar' }, h('span', { style: { width: `${(w.avgKcal / max) * 100}%` } })))))),
    h('p', { class: 'note' }, 'Daily averages count only days with at least one meal logged.'),
  ];
}
