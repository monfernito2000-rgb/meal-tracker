import { h } from '../dom.js';
import { weekSummary, weekDates, isoWeek, addDays, weekdayIndex, weekStart } from '../../../core/weeks.mjs';
import { int, range, dayShort, dayLong, dateShort, time, SLOT_LABEL, paceLabel, mealText } from '../format.js';
import { state, currentToday } from '../data.js';
import { syncLine } from './common.js';

export function weekView({ date, onRetry, onLog }) {
  const todayDate = currentToday();
  const ref = date || todayDate;
  const { entries, config, pending, failed } = state.view;
  const targets = config.targets || {};
  const s = weekSummary(entries, ref, targets, todayDate);
  const isCurrent = weekStart(ref) === weekStart(todayDate);
  const dates = weekDates(ref);
  const inWeek = entries.filter((e) => dates.includes(e.local_date));
  const weekPending = inWeek.filter((e) => e.pending && !failed.has(e.id)).length;

  const prev = isoWeek(addDays(ref, -7)).key;
  const next = isoWeek(addDays(ref, 7)).key;

  return [
    h('header', { class: 'top' },
      h('div', null,
        h('h1', null, isCurrent ? 'This week' : `Week ${s.week.slice(-2)}`),
        h('div', { class: 'sub' }, `${range(s.start, s.end)} · ${s.week}`)),
      h('div', { class: 'week-nav' },
        h('a', { class: 'icon-btn', href: `#/week/${prev}`, 'aria-label': 'Previous week' }, '‹'),
        h('a', { class: 'icon-btn', href: isCurrent ? null : `#/week/${next}`, 'aria-disabled': isCurrent ? 'true' : null, style: isCurrent ? { opacity: 0.3, pointerEvents: 'none' } : null, 'aria-label': 'Next week' }, '›'))),
    syncLine(),
    summaryCard(s, targets, isCurrent ? weekPending : 0, isCurrent),
    dayBars(s, targets, todayDate),
    entryList(inWeek, failed, onRetry),
    h('button', { class: 'fab', onclick: onLog }, '+ Log a meal'),
  ];
}

function summaryCard(s, targets, pendingCount, isCurrent) {
  const kP = paceLabel(s.pace.kcal, 'kcal');
  const pP = paceLabel(s.pace.protein_g, 'g protein');
  return h('section', { class: 'card summary' },
    h('div', { class: 'totals' },
      h('div', null, h('div', { class: 'big num' }, int(s.kcal), h('span', { class: 'unit' }, 'kcal'))),
      h('div', null, h('div', { class: 'mid num' }, int(s.protein_g), h('span', { class: 'unit' }, 'g protein'))),
      pendingCount ? h('span', { class: 'pending-pill' }, `+${pendingCount} pending`) : null),
    h('div', { class: 'small muted', style: { marginTop: '6px' } },
      `${s.daysLogged}/7 days logged`, s.daysLogged ? ` · avg ${int(s.avgKcal)} kcal, ${s.avgProtein} g per logged day` : ''),
    s.target.weekly_kcal != null ? progress('Energy', s.kcal, s.target.weekly_kcal, 'kcal', s.pace.kcal, kP, isCurrent, '') : null,
    s.target.weekly_protein_g != null ? progress('Protein', s.protein_g, s.target.weekly_protein_g, 'g', s.pace.protein_g, pP, isCurrent, 'protein') : null,
  );
}

function progress(label, actual, target, unit, pace, paceText, isCurrent, cls) {
  const pct = Math.min(100, (actual / target) * 100);
  const marker = pace && isCurrent ? Math.min(100, (pace.expected / target) * 100) : null;
  return h('div', { class: 'progress' },
    h('div', { class: 'row' }, h('span', null, label), h('span', { class: 'num' }, `${int(actual)} / ${int(target)} ${unit}`)),
    h('div', { class: `bar ${cls}`, role: 'progressbar', 'aria-valuenow': Math.round(pct), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': `${label} progress` },
      h('span', { style: { width: `${pct}%` } }),
      marker != null ? h('i', { class: 'marker', style: { left: `${marker}%` }, title: 'Expected by today' }) : null),
    paceText && isCurrent ? h('div', { class: `pace ${paceText.cls}` }, paceText.text) : null);
}

function dayBars(s, targets, todayDate) {
  const max = Math.max(1, targets.daily_kcal || 0, ...s.days.map((d) => d.kcal)) * 1.1;
  return h('section', { class: 'card' },
    h('div', { class: 'days' }, s.days.map((d, i) => {
      const future = d.date > todayDate;
      const cls = ['day', d.count ? '' : 'empty', future ? 'future' : '', d.date === todayDate ? 'today' : ''].join(' ');
      return h('a', { class: cls, href: `#/today/${d.date}`, style: { textDecoration: 'none', color: 'inherit' }, 'aria-label': `${dayLong(i)}: ${int(d.kcal)} kcal, ${d.protein_g} g protein` },
        h('div', { class: 'k num' }, d.count ? int(d.kcal) : future ? '' : '–'),
        h('div', { class: 'col' },
          targets.daily_kcal ? h('i', { class: 'target', style: { bottom: `${(targets.daily_kcal / max) * 100}%` } }) : null,
          h('div', { class: 'fill', style: { height: `${future && !d.count ? 0 : Math.max(3, (d.kcal / max) * 110)}px` } })),
        h('div', { class: 'p num' }, d.count ? `${d.protein_g} g` : ' '),
        h('div', { class: 'd' }, dayShort(i)));
    })));
}

export function entryList(list, failed, onRetry, emptyText = 'No meals logged this week yet.') {
  if (!list.length) return h('div', { class: 'empty-state' }, emptyText);
  const byDay = new Map();
  for (const e of [...list].sort((a, b) => Date.parse(b.eaten_at) - Date.parse(a.eaten_at))) {
    if (!byDay.has(e.local_date)) byDay.set(e.local_date, []);
    byDay.get(e.local_date).push(e);
  }
  const out = [];
  for (const [date, items] of byDay) {
    const tot = items.reduce((a, e) => (typeof e.kcal === 'number' && !e.pending ? { k: a.k + e.kcal, p: a.p + (e.protein_g || 0) } : a), { k: 0, p: 0 });
    out.push(h('div', { class: 'day-head', id: `d-${date}` },
      h('span', null, `${dayLong(weekdayIndex(date))} ${dateShort(date)}`),
      h('span', { class: 'tot num' }, `${int(tot.k)} kcal · ${tot.p} g`)));
    out.push(h('ul', { class: 'entries' }, items.map((e) => h('li', null, entryRow(e, failed.get(e.id), onRetry)))));
  }
  return out;
}

function entryRow(e, failure, onRetry) {
  const placeholder = e.pending === 'estimate' && typeof e.kcal !== 'number';
  let nums;
  if (failure) {
    nums = h('div', { class: 'nums' },
      h('div', { class: 'status failed' }, failure),
      onRetry ? h('button', { class: 'chip-btn', onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); onRetry(e); } }, 'Retry') : null);
  } else if (placeholder) {
    nums = h('div', { class: 'nums' }, h('div', { class: 'status' }, 'estimating…'));
  } else {
    nums = h('div', { class: 'nums num' },
      h('div', { class: 'k' }, `≈ ${int(e.kcal)} kcal`),
      h('div', { class: 'p' }, e.pending ? 're-estimating…' : `${e.protein_g} g protein`));
  }
  return h('a', { class: `entry${e.syncing ? ' syncing' : ''}`, href: `#/entry/${encodeURIComponent(e.id)}` },
    h('div', { class: 'when' }, h('b', null, time(e.eaten_at)), SLOT_LABEL[e.slot] || ''),
    h('div', { class: 'what' }, h('div', { class: 'desc' }, mealText(e) || e.library_name), h('div', { class: 'place' }, e.place || ' ')),
    nums);
}
