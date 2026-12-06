import { h, toast } from '../dom.js';
import { logCommand, newMealId, SLOTS, PORTIONS } from '../../../core/commands.mjs';
import { deriveFavorites } from '../../../core/favorites.mjs';
import { toLocal, fromWallClock, slotForTime } from '../../../core/weeks.mjs';
import { state, currentToday, timeZone } from '../data.js';
import { enqueue } from '../outbox.js';
import { int, SLOT_LABEL } from '../format.js';

const PORTION_LABEL = { small: 'Small', normal: 'Normal', large: 'Large' };

const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** "CROUS: poulet, riz" -> { place: "CROUS", text: "poulet, riz" } when the prefix matches a known place. */
export function splitPlacePrefix(text, places) {
  const m = /^\s*([^:]{2,30}):\s*(.+)$/s.exec(text);
  if (!m) return { place: null, text };
  const p = fold(m[1]);
  const hit = places.find((x) => fold(x) === p) || places.find((x) => fold(x).split(/\s+/).includes(p));
  return hit ? { place: hit, text: m[2].trim() } : { place: null, text };
}

function chips(options, labels, selected, onPick, name) {
  return h('div', { class: 'chips', role: 'radiogroup', 'aria-label': name },
    options.map((o) => h('button', {
      type: 'button', class: `chip${o === selected ? ' on' : ''}`, role: 'radio', 'aria-checked': o === selected ? 'true' : 'false',
      onclick: () => onPick(o === selected && name === 'Place' ? null : o),
    }, labels ? labels[o] : o)));
}

export function logView({ done }) {
  const tz = timeZone();
  const now = toLocal(Date.now(), tz);
  const cfg = state.view.config;
  const st = {
    slot: slotForTime(now.hour, now.minute),
    slotTouched: false,
    place: null,
    portion: 'normal',
    date: now.local_date,
    time: now.eaten_at.slice(11, 16),
    timeTouched: false,
    numbers: false,
  };

  const text = h('textarea', { class: 'input big-input', rows: 2, placeholder: 'e.g. poulet basquaise, riz, yaourt', 'aria-label': 'What did you eat?', autocapitalize: 'sentences' });
  const kcal = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, max: 5000, placeholder: 'kcal' });
  const prot = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, max: 400, placeholder: 'g protein' });
  const dateIn = h('input', { class: 'input', type: 'date', value: st.date, max: currentToday() });
  const timeIn = h('input', { class: 'input', type: 'time', value: st.time });
  const err = h('p', { class: 'note err', role: 'alert' });

  const slotBox = h('div');
  const placeBox = h('div');
  const portionBox = h('div');
  const numbersBox = h('div', { class: 'numbers', hidden: true }, h('div', { class: 'two' }, kcal, prot));

  const draw = () => {
    slotBox.replaceChildren(chips(SLOTS, SLOT_LABEL, st.slot, (v) => { st.slot = v; st.slotTouched = true; draw(); }, 'Meal'));
    placeBox.replaceChildren(chips(cfg.places, null, st.place, (v) => { st.place = v; draw(); }, 'Place'));
    portionBox.replaceChildren(chips(PORTIONS, PORTION_LABEL, st.portion, (v) => { st.portion = v; draw(); }, 'Portion'));
    numbersBox.hidden = !st.numbers;
  };
  const onWhen = () => {
    st.date = dateIn.value || st.date;
    st.time = timeIn.value || st.time;
    st.timeTouched = true;
    if (!st.slotTouched) {
      const [hh, mm] = st.time.split(':').map(Number);
      st.slot = slotForTime(hh, mm);
      draw();
    }
  };
  dateIn.addEventListener('change', onWhen);
  timeIn.addEventListener('change', onWhen);
  text.addEventListener('input', () => {
    const { place } = splitPlacePrefix(text.value, cfg.places);
    if (place && place !== st.place) {
      st.place = place;
      draw();
    }
  });

  function when() {
    if (!st.timeTouched) return toLocal(Date.now(), tz);
    return fromWallClock(st.date, st.time, tz);
  }

  function save() {
    const w = when();
    const split = splitPlacePrefix(text.value, cfg.places);
    const description = split.text.replace(/\s+/g, ' ').trim();
    let values = null;
    if (st.numbers) {
      const k = Number(kcal.value);
      const p = Number(prot.value || 0);
      if (!kcal.value || !(k >= 0 && k <= 5000) || !(p >= 0 && p <= 400)) {
        err.textContent = 'Enter kcal (0–5000) and protein (0–400 g).';
        return;
      }
      values = { kcal: k, protein_g: p };
    }
    if (!description && !values) {
      err.textContent = 'Type what you ate.';
      text.focus();
      return;
    }
    enqueue(logCommand({
      id: newMealId(w.eaten_at),
      eaten_at: w.eaten_at,
      local_date: w.local_date,
      slot: st.slot,
      place: st.place || split.place,
      portion: st.portion,
      description: description || 'meal',
      values,
    }));
    done();
  }

  function logFavorite(f) {
    const w = toLocal(Date.now(), tz);
    enqueue(logCommand({
      id: newMealId(w.eaten_at),
      eaten_at: w.eaten_at,
      local_date: w.local_date,
      slot: slotForTime(w.hour, w.minute),
      place: f.place,
      portion: f.portion,
      description: f.description,
      values: { kcal: f.kcal, protein_g: f.protein_g, items: f.items },
      from_favorite: f.name,
    }));
    toast(`Logged ${f.name}`);
    done();
  }

  const favs = deriveFavorites(state.view.entries, cfg, currentToday(), { limit: 8 });
  draw();
  setTimeout(() => text.focus(), 50);

  return [
    h('header', { class: 'top' },
      h('h1', null, 'Log a meal'),
      h('button', { class: 'icon-btn', onclick: done, 'aria-label': 'Close' }, '✕')),
    h('section', { class: 'card' },
      text,
      favs.length ? h('div', { class: 'favs' },
        h('div', { class: 'small muted' }, 'Favorites: one tap logs it now'),
        h('div', { class: 'fav-row' }, favs.map((f) => h('button', { type: 'button', class: 'fav', onclick: () => logFavorite(f) },
          h('span', { class: 'fav-name' }, f.name),
          h('span', { class: 'fav-num num' }, `${int(f.kcal)} kcal · ${f.protein_g} g`))))) : null),
    h('section', { class: 'card' },
      h('div', { class: 'label' }, 'Meal'), slotBox,
      h('div', { class: 'label' }, 'Place'), placeBox,
      h('div', { class: 'label' }, 'Portion'), portionBox,
      h('div', { class: 'label' }, 'When'), h('div', { class: 'two' }, dateIn, timeIn),
      h('label', { class: 'toggle' },
        h('input', { type: 'checkbox', onchange: (e) => { st.numbers = e.target.checked; draw(); if (st.numbers) kcal.focus(); } }),
        h('span', null, 'I know the numbers')),
      numbersBox),
    err,
    h('button', { class: 'fab', onclick: save }, 'Save'),
  ];
}
