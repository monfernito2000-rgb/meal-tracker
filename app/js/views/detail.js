import { h } from '../dom.js';
import { int, time, dateShort, dayLong, SLOT_LABEL, mealText } from '../format.js';
import { weekdayIndex } from '../../../core/weeks.mjs';
import { state, entryById } from '../data.js';

const SOURCE = { claude: 'Estimated by Claude', favorite: 'From a favorite', manual: 'Numbers typed by you' };

export function detailView(id, { actions } = {}) {
  const e = entryById(id);
  if (!e) {
    return [h('header', { class: 'top' }, h('a', { class: 'icon-btn', href: '#/today', 'aria-label': 'Back' }, '‹'), h('h1', null, 'Meal')),
      h('div', { class: 'empty-state' }, 'This meal is no longer in your log.')];
  }
  const failure = state.view.failed.get(e.id);
  const placeholder = e.pending === 'estimate' && typeof e.kcal !== 'number';
  return [
    h('header', { class: 'top' },
      h('a', { class: 'icon-btn', href: `#/today/${e.local_date}`, 'aria-label': 'Back' }, '‹'),
      h('div', { style: { flex: 1 } }, h('div', { class: 'sub' }, `${dayLong(weekdayIndex(e.local_date))} ${dateShort(e.local_date)} · ${time(e.eaten_at)}`))),
    h('section', { class: 'card detail-head' },
      h('div', null,
        h('span', { class: 'tag' }, SLOT_LABEL[e.slot] || e.slot),
        e.place ? h('span', { class: 'tag' }, e.place) : null,
        e.portion && e.portion !== 'normal' ? h('span', { class: 'tag' }, e.portion) : null),
      h('div', { class: 'desc' }, mealText(e)),
      placeholder
        ? h('div', { class: failure ? 'err' : 'muted' }, failure || 'Estimating… this usually takes a minute or two.')
        : h('div', { class: 'totals', style: { display: 'flex', gap: '24px', alignItems: 'baseline', marginTop: '8px' } },
          h('div', { class: 'big num' }, `≈ ${int(e.kcal)}`, h('span', { class: 'unit' }, 'kcal')),
          h('div', { class: 'mid num' }, int(e.protein_g), h('span', { class: 'unit' }, 'g protein'))),
      e.syncing ? h('div', { class: 'note' }, 'Syncing: this change is waiting for the next run.') : null),
    e.items?.length ? h('section', { class: 'card' },
      h('h2', null, 'Items'),
      h('ul', { class: 'items' }, e.items.map((it) => h('li', null, h('span', null, it.name), h('span', { class: 'num muted' }, `${int(it.kcal)} kcal · ${it.protein_g} g`))))) : null,
    h('section', { class: 'card' },
      h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Source'), h('span', null, SOURCE[e.source] || e.source || '–')),
      e.confidence ? h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Confidence'), h('span', null, e.confidence)) : null,
      e.original_estimate ? h('div', { class: 'kv' }, h('span', { class: 'muted' }, "Claude's estimate"), h('span', { class: 'num' }, `${int(e.original_estimate.kcal)} kcal · ${e.original_estimate.protein_g} g`)) : null,
      e.library_name ? h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Saved as'), h('span', null, e.library_name)) : null,
      e.assumptions ? h('p', { class: 'note' }, e.assumptions) : null),
    actions ? actions(e) : null,
  ];
}
