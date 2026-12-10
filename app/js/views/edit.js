import { h, toast } from '../dom.js';
import { updateCommand, deleteCommand, configCommand, retryCommand, SLOTS, PORTIONS } from '../../../core/commands.mjs';
import { normalizeName } from '../../../core/favorites.mjs';
import { fromWallClock, slotForTime } from '../../../core/weeks.mjs';
import { state, entryById, timeZone } from '../data.js';
import { enqueue } from '../outbox.js';
import { SLOT_LABEL, time } from '../format.js';

const PORTION_LABEL = { small: 'Small', normal: 'Normal', large: 'Large' };

function select(options, labels, value) {
  return h('select', { class: 'input' }, options.map((o) => h('option', { value: o, selected: o === value ? 'selected' : null }, labels ? labels[o] : o)));
}

/** Action buttons under the entry detail. */
export function detailActions(e) {
  const cfg = state.view.config;
  const key = normalizeName(e.library_name);
  const pinned = (cfg.favorites.pinned || []).some((n) => normalizeName(n) === key);
  const hidden = (cfg.favorites.hidden || []).some((n) => normalizeName(n) === key);
  const failed = state.view.failed.get(e.id);

  const kcal = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, max: 5000, value: e.kcal ?? '', 'aria-label': 'kcal' });
  const prot = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, max: 400, value: e.protein_g ?? '', 'aria-label': 'protein' });

  const favChange = (list, add) => {
    const cur = cfg.favorites[list] || [];
    const next = add ? [...cur.filter((n) => normalizeName(n) !== key), e.library_name] : cur.filter((n) => normalizeName(n) !== key);
    const other = list === 'pinned' ? 'hidden' : 'pinned';
    const otherNext = add ? (cfg.favorites[other] || []).filter((n) => normalizeName(n) !== key) : cfg.favorites[other] || [];
    enqueue(configCommand({ favorites: { [list]: next, [other]: otherNext } }));
    toast(add ? (list === 'pinned' ? 'Pinned to favorites' : 'Hidden from favorites') : 'Done');
  };

  return [
    failed ? h('section', { class: 'card' },
      h('p', { class: 'err', style: { marginTop: 0 } }, failed),
      h('button', { class: 'btn', onclick: () => { enqueue(retryCommand()); toast('Retry sent'); } }, 'Retry now')) : null,
    h('section', { class: 'card' },
      h('h2', null, 'Change'),
      h('div', { class: 'btn-row' },
        h('a', { class: 'btn secondary link-btn', href: `#/edit/${encodeURIComponent(e.id)}` }, 'Edit meal'),
        e.library_name && typeof e.kcal === 'number' ? (pinned
          ? h('button', { class: 'btn secondary', onclick: () => favChange('pinned', false) }, 'Unpin favorite')
          : h('button', { class: 'btn secondary', onclick: () => favChange('pinned', true) }, 'Pin as favorite')) : null,
        e.library_name && typeof e.kcal === 'number' ? (hidden
          ? h('button', { class: 'btn secondary', onclick: () => favChange('hidden', false) }, 'Show in favorites')
          : h('button', { class: 'btn secondary', onclick: () => favChange('hidden', true) }, 'Hide from favorites')) : null)),
    typeof e.kcal === 'number' ? h('section', { class: 'card' },
      h('h2', null, 'Override numbers'),
      h('div', { class: 'two' }, kcal, prot),
      h('button', {
        class: 'btn', style: { marginTop: '10px' },
        onclick: () => {
          const changes = {};
          const k = Number(kcal.value);
          const p = Number(prot.value);
          if (kcal.value !== '' && k >= 0 && k <= 5000 && k !== e.kcal) changes.kcal = k;
          if (prot.value !== '' && p >= 0 && p <= 400 && p !== e.protein_g) changes.protein_g = p;
          if (!Object.keys(changes).length) return toast('Nothing changed');
          enqueue(updateCommand(e.id, changes));
          toast('Saved');
        },
      }, 'Save numbers'),
      e.source === 'claude' ? h('p', { class: 'note' }, "Your numbers teach Claude: they're used as calibration for future estimates.") : null) : null,
    h('section', { class: 'card' },
      h('button', {
        class: 'btn danger',
        onclick: () => {
          if (!confirm('Delete this meal?')) return;
          enqueue(deleteCommand(e.id));
          toast('Deleted');
          location.hash = `#/today/${e.local_date}`;
        },
      }, 'Delete meal')),
  ];
}

/** Edit form: slot, place, time, portion, description (+ re-estimate). */
export function editView(id) {
  const e = entryById(id);
  if (!e) return [h('div', { class: 'empty-state' }, 'This meal is no longer in your log.')];
  const cfg = state.view.config;
  const places = e.place && !cfg.places.includes(e.place) ? [...cfg.places, e.place] : cfg.places;
  const slot = select(SLOTS, SLOT_LABEL, e.slot);
  const place = h('select', { class: 'input' },
    h('option', { value: '' }, '(none)'),
    places.map((p) => h('option', { value: p, selected: p === e.place ? 'selected' : null }, p)));
  const portion = select(PORTIONS, PORTION_LABEL, e.portion);
  const date = h('input', { class: 'input', type: 'date', value: e.local_date });
  const tm = h('input', { class: 'input', type: 'time', value: time(e.eaten_at) });
  const desc = h('textarea', { class: 'input', rows: 2, value: e.description });
  const reest = h('input', { type: 'checkbox', checked: true });
  const reestRow = h('label', { class: 'toggle', hidden: true }, reest, h('span', null, 'Re-estimate with Claude'));
  const sync = () => {
    reestRow.hidden = !(desc.value.trim() !== e.description || portion.value !== e.portion);
  };
  desc.addEventListener('input', sync);
  portion.addEventListener('change', sync);
  tm.addEventListener('change', () => {
    const [hh, mm] = tm.value.split(':').map(Number);
    if (slot.value === e.slot && !Number.isNaN(hh)) slot.value = slotForTime(hh, mm);
  });

  function save() {
    const changes = {};
    if (slot.value !== e.slot) changes.slot = slot.value;
    if ((place.value || null) !== (e.place || null)) changes.place = place.value || null;
    if (portion.value !== e.portion) changes.portion = portion.value;
    const d = desc.value.replace(/\s+/g, ' ').trim();
    if (d && d !== e.description) changes.description = d;
    if (date.value !== e.local_date || tm.value !== time(e.eaten_at)) {
      const w = fromWallClock(date.value, tm.value, timeZone());
      changes.eaten_at = w.eaten_at;
      changes.local_date = w.local_date;
    }
    const reestimate = !reestRow.hidden && reest.checked;
    if (!Object.keys(changes).length && !reestimate) {
      location.hash = `#/entry/${encodeURIComponent(e.id)}`;
      return;
    }
    enqueue(updateCommand(e.id, changes, reestimate));
    toast(reestimate ? 'Saved: re-estimating' : 'Saved');
    location.hash = `#/entry/${encodeURIComponent(e.id)}`;
  }

  return [
    h('header', { class: 'top' },
      h('a', { class: 'icon-btn', href: `#/entry/${encodeURIComponent(e.id)}`, 'aria-label': 'Back' }, '‹'),
      h('h1', { style: { flex: 1 } }, 'Edit meal')),
    h('section', { class: 'card' },
      h('label', { class: 'field' }, h('span', null, e.known_items?.length ? 'Estimated part (known items stay as they are)' : 'What you ate'), desc),
      e.known_items?.length ? h('p', { class: 'note', style: { marginTop: '-6px' } }, `Known: ${e.known_items.map((i) => (i.qty === 1 ? i.name : `${i.qty} × ${i.name}`)).join(', ')}`) : null,
      h('div', { class: 'two' },
        h('label', { class: 'field' }, h('span', null, 'Meal'), slot),
        h('label', { class: 'field' }, h('span', null, 'Portion'), portion)),
      h('label', { class: 'field' }, h('span', null, 'Place'), place),
      h('div', { class: 'two' },
        h('label', { class: 'field' }, h('span', null, 'Date'), date),
        h('label', { class: 'field' }, h('span', null, 'Time'), tm)),
      reestRow),
    h('button', { class: 'fab', onclick: save }, 'Save changes'),
  ];
}

/** Settings: editable targets, places and favorites lists. */
export function configEditor() {
  const cfg = state.view.config;
  const k = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, placeholder: 'e.g. 2200', value: cfg.targets.daily_kcal ?? '' });
  const p = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, placeholder: 'e.g. 100', value: cfg.targets.daily_protein_g ?? '' });
  const places = h('textarea', { class: 'input', rows: 3, value: cfg.places.join('\n') });
  const num = (el) => (el.value === '' ? null : Math.max(1, Math.round(Number(el.value))));
  const lists = ['pinned', 'hidden'].map((list) => (cfg.favorites[list] || []).length
    ? h('div', null,
      h('div', { class: 'label' }, list === 'pinned' ? 'Pinned favorites' : 'Hidden favorites'),
      (cfg.favorites[list] || []).map((n) => h('div', { class: 'kv' }, h('span', null, n),
        h('button', { class: 'chip-btn', onclick: () => enqueue(configCommand({ favorites: { [list]: cfg.favorites[list].filter((x) => x !== n) } })) }, list === 'pinned' ? 'Unpin' : 'Show'))))
    : null);
  return h('div', { class: 'config-edit' },
    h('div', { class: 'two', style: { marginTop: '12px' } },
      h('label', { class: 'field' }, h('span', null, 'kcal per day'), k),
      h('label', { class: 'field' }, h('span', null, 'Protein (g) per day'), p)),
    h('button', { class: 'btn secondary', onclick: () => { enqueue(configCommand({ targets: { daily_kcal: num(k), daily_protein_g: num(p) } })); toast('Targets saved'); } }, 'Save targets'),
    h('label', { class: 'field', style: { marginTop: '14px' } }, h('span', null, 'Places (one per line)'), places),
    h('button', { class: 'btn secondary', onclick: () => {
      const list = places.value.split(/\n|,/).map((s) => s.trim()).filter(Boolean);
      if (!list.length) return toast('Keep at least one place');
      enqueue(configCommand({ places: list }));
      toast('Places saved');
    } }, 'Save places'),
    lists);
}
