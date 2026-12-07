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

/** Names with known values: saved items first, then favorites. Values are per unit. */
export function knownLookup(items, favs) {
  const map = new Map();
  const add = (name, kcal, protein_g) => {
    const key = fold(name);
    if (key && !map.has(key)) map.set(key, { name, kcal, protein_g });
  };
  for (const i of items) add(i.name, i.kcal, i.protein_g);
  for (const f of favs) add(f.name, f.kcal, f.protein_g);
  const savedKeys = new Set(items.map((i) => fold(i.name)));
  const all = [...map.values()];
  return {
    names: all.map((v) => v.name),
    saved: all.filter((v) => savedKeys.has(fold(v.name))).sort((a, b) => a.name.localeCompare(b.name)),
    favorites: all.filter((v) => !savedKeys.has(fold(v.name))),
    find: (name) => map.get(fold(name || '')) || null,
  };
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
    mode: 'text', // 'text' | 'list'
    rows: [{ name: '', qty: 1, other: false }],
  };
  const favs = deriveFavorites(state.view.entries, cfg, currentToday(), { limit: 30 });
  const known = knownLookup(cfg.items || [], favs);

  const text = h('textarea', { class: 'input big-input', rows: 2, placeholder: 'e.g. poulet basquaise, riz, yaourt', 'aria-label': 'What did you eat?', autocapitalize: 'sentences' });
  const kcal = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, max: 5000, placeholder: 'kcal' });
  const prot = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: 0, max: 400, placeholder: 'g protein' });
  const dateIn = h('input', { class: 'input', type: 'date', value: st.date, max: currentToday() });
  const timeIn = h('input', { class: 'input', type: 'time', value: st.time });
  const err = h('p', { class: 'note err', role: 'alert' });

  const listBox = h('div', { class: 'item-list', hidden: true });
  const modeBox = h('div');

  function drawMode() {
    modeBox.replaceChildren(h('div', { class: 'seg', role: 'tablist' },
      h('button', { type: 'button', role: 'tab', class: st.mode === 'text' ? 'on' : '', 'aria-selected': String(st.mode === 'text'), onclick: () => setMode('text') }, 'Describe'),
      h('button', { type: 'button', role: 'tab', class: st.mode === 'list' ? 'on' : '', 'aria-selected': String(st.mode === 'list'), onclick: () => setMode('list') }, 'Item list')));
    text.hidden = st.mode !== 'text';
    listBox.hidden = st.mode !== 'list';
    numbersToggle.hidden = st.mode !== 'text';
    favBox.hidden = st.mode !== 'text';
    if (st.mode !== 'text') numbersBox.hidden = true;
    else numbersBox.hidden = !st.numbers;
  }
  function setMode(m) {
    st.mode = m;
    if (m === 'list' && text.value.trim() && st.rows.every((r) => !r.name)) {
      // carry over what was typed: one row per comma-separated part
      const parts = splitPlacePrefix(text.value, cfg.places).text.split(',').map((x) => x.trim()).filter(Boolean);
      st.rows = parts.map((name) => ({ name, qty: 1, other: !known.find(name) }));
    }
    drawMode();
    drawRows();
    if (m === 'list') listBox.querySelector('select')?.focus();
  }
  function drawRows() {
    const totals = { k: 0, p: 0, unknown: 0 };
    const OTHER = '__other__';
    const rows = st.rows.map((row, i) => {
      const hit = row.name.trim() && !row.other ? known.find(row.name) : null;
      if (row.name.trim()) {
        if (hit) { totals.k += hit.kcal * row.qty; totals.p += hit.protein_g * row.qty; } else totals.unknown += 1;
      }
      const hint = !row.name.trim() ? '' : hit ? `${int(hit.kcal * row.qty)} kcal · ${Math.round(hit.protein_g * row.qty)} g` : 'Claude estimates';
      const opt = (v) => h('option', { value: v.name, selected: !row.other && hit && hit.name === v.name ? 'selected' : null }, `${v.name} (${int(v.kcal)} kcal)`);
      const pick = h('select', { class: 'input', 'aria-label': `Item ${i + 1}` },
        h('option', { value: '', selected: !row.other && !hit ? 'selected' : null }, 'Choose an item…'),
        known.saved.length ? h('optgroup', { label: 'Saved items' }, known.saved.map(opt)) : null,
        known.favorites.length ? h('optgroup', { label: 'Favorites' }, known.favorites.map(opt)) : null,
        h('option', { value: OTHER, selected: row.other ? 'selected' : null }, 'Other (type it)…'));
      pick.addEventListener('change', () => {
        if (pick.value === OTHER) {
          row.other = true;
          row.name = '';
        } else {
          row.other = false;
          row.name = pick.value;
        }
        drawRows();
        if (row.other) listBox.querySelectorAll('.item-row')[i]?.querySelector('input.other')?.focus();
      });
      const qtyIn = h('input', { class: 'input qty', type: 'number', inputmode: 'decimal', min: 0.25, max: 100, step: 0.5, value: row.qty, autocomplete: 'off', 'aria-label': `Quantity of item ${i + 1}` });
      qtyIn.addEventListener('change', () => { const q = Number(qtyIn.value); row.qty = q > 0 ? q : 1; drawRows(); });
      let other = null;
      if (row.other) {
        other = h('input', { class: 'input other', type: 'text', value: row.name, placeholder: 'e.g. pâtes carbonara', autocomplete: 'off', autocorrect: 'off', name: `meal-part-${i}`, 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'aria-label': `Item ${i + 1} description` });
        other.addEventListener('input', () => { row.name = other.value; });
        other.addEventListener('change', () => { row.name = other.value; drawRows(); });
      }
      return h('div', { class: 'item-row' },
        h('div', { class: 'item-main' }, qtyIn, h('span', { class: 'times' }, '×'), pick,
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove item ${i + 1}`, onclick: () => { st.rows.splice(i, 1); if (!st.rows.length) st.rows.push({ name: '', qty: 1, other: false }); drawRows(); } }, '✕')),
        other ? h('div', { class: 'item-other' }, other) : null,
        hint ? h('div', { class: `item-hint${hit ? ' known' : ''}` }, hint) : null);
    });
    listBox.replaceChildren(
      ...rows,
      h('button', { type: 'button', class: 'chip-btn', onclick: () => { st.rows.push({ name: '', qty: 1, other: false }); drawRows(); } }, '+ Add item'),
      h('p', { class: 'note' }, totals.k || totals.unknown
        ? `Known: ${int(totals.k)} kcal · ${Math.round(totals.p)} g${totals.unknown ? ` · ${totals.unknown} item(s) for Claude to estimate` : ''}`
        : 'Pick saved items or favorites (numbers known), or "Other" to type something Claude will estimate.'));
  }


  const slotBox = h('div');
  const placeBox = h('div');
  const portionBox = h('div');
  const numbersBox = h('div', { class: 'numbers', hidden: true }, h('div', { class: 'two' }, kcal, prot));
  const numbersToggle = h('label', { class: 'toggle' },
    h('input', { type: 'checkbox', onchange: (e) => { st.numbers = e.target.checked; draw(); if (st.numbers) kcal.focus(); } }),
    h('span', null, 'I know the numbers'));

  const draw = () => {
    slotBox.replaceChildren(chips(SLOTS, SLOT_LABEL, st.slot, (v) => { st.slot = v; st.slotTouched = true; draw(); }, 'Meal'));
    placeBox.replaceChildren(chips(cfg.places, null, st.place, (v) => { st.place = v; draw(); }, 'Place'));
    portionBox.replaceChildren(chips(PORTIONS, PORTION_LABEL, st.portion, (v) => { st.portion = v; draw(); }, 'Portion'));
    numbersBox.hidden = st.mode !== 'text' || !st.numbers;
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

  function saveList() {
    const w = when();
    const rows = st.rows.filter((r) => r.name.trim());
    if (!rows.length) {
      err.textContent = 'Add at least one item.';
      return;
    }
    const label = (r) => (r.qty === 1 ? r.name.trim() : `${r.qty} × ${r.name.trim()}`);
    const knownItems = [];
    const unknown = [];
    for (const r of rows) {
      const hit = r.other ? null : known.find(r.name);
      if (hit) knownItems.push({ name: hit.name, qty: r.qty, kcal: Math.round(hit.kcal * r.qty), protein_g: Math.round(hit.protein_g * r.qty * 10) / 10 });
      else unknown.push(label(r));
    }
    const base = { id: newMealId(w.eaten_at), eaten_at: w.eaten_at, local_date: w.local_date, slot: st.slot, place: st.place, portion: st.portion };
    if (!unknown.length) {
      const items = knownItems.map((k) => ({ name: k.qty === 1 ? k.name : `${k.qty} × ${k.name}`, kcal: k.kcal, protein_g: Math.round(k.protein_g) }));
      enqueue(logCommand({
        ...base,
        description: items.map((i) => i.name).join(', '),
        values: { kcal: knownItems.reduce((s, k) => s + k.kcal, 0), protein_g: Math.round(knownItems.reduce((s, k) => s + k.protein_g, 0)), items },
      }));
    } else {
      enqueue(logCommand({ ...base, description: unknown.join(', '), known_items: knownItems }));
    }
    done();
  }

  function save() {
    if (st.mode === 'list') return saveList();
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

  const favBox = favs.length ? h('div', { class: 'favs' },
        h('div', { class: 'small muted' }, 'Favorites: one tap logs it now'),
        h('div', { class: 'fav-row' }, favs.slice(0, 8).map((f) => h('button', { type: 'button', class: 'fav', onclick: () => logFavorite(f) },
          h('span', { class: 'fav-name' }, f.name),
          h('span', { class: 'fav-num num' }, `${int(f.kcal)} kcal · ${f.protein_g} g`))))) : h('div');
  draw();
  drawMode();
  drawRows();
  setTimeout(() => text.focus(), 50);

  return [
    h('header', { class: 'top' },
      h('h1', null, 'Log a meal'),
      h('button', { class: 'icon-btn', onclick: done, 'aria-label': 'Close' }, '✕')),
    h('section', { class: 'card' },
      modeBox,
      text,
      listBox,
      favBox),
    h('section', { class: 'card' },
      h('div', { class: 'label' }, 'Meal'), slotBox,
      h('div', { class: 'label' }, 'Place'), placeBox,
      h('div', { class: 'label' }, 'Portion'), portionBox,
      h('div', { class: 'label' }, 'When'), h('div', { class: 'two' }, dateIn, timeIn),
      numbersToggle,
      numbersBox),
    err,
    h('button', { class: 'fab', onclick: save }, 'Save'),
  ];
}
