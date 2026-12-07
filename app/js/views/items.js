import { h, toast } from '../dom.js';
import { configCommand } from '../../../core/commands.mjs';
import { state } from '../data.js';
import { enqueue } from '../outbox.js';
import { int } from '../format.js';

/** Settings card: typical items with known values per unit (a bottle of Coke, a Roncola…). */
export function savedItemsCard() {
  const items = state.view.config.items || [];
  const name = h('input', { class: 'input', type: 'text', name: 'saved-item-name', autocomplete: 'off', autocorrect: 'off', 'data-lpignore': 'true', 'data-1p-ignore': 'true', placeholder: 'e.g. Coca-Cola 50 cl', autocapitalize: 'sentences', 'aria-label': 'Item name' });
  const kcal = h('input', { class: 'input', type: 'number', autocomplete: 'off', name: 'saved-item-kcal', inputmode: 'decimal', min: 0, max: 5000, placeholder: 'kcal', 'aria-label': 'kcal per unit' });
  const prot = h('input', { class: 'input', type: 'number', autocomplete: 'off', name: 'saved-item-protein', inputmode: 'decimal', min: 0, max: 400, placeholder: 'protein (g)', 'aria-label': 'protein per unit' });
  const err = h('p', { class: 'note err', role: 'alert' });
  const form = h('div', { class: 'item-form', hidden: true },
    h('label', { class: 'field' }, h('span', null, 'Name (one unit: a bottle, a can, a glass…)'), name),
    h('div', { class: 'two' },
      h('label', { class: 'field' }, h('span', null, 'kcal per unit'), kcal),
      h('label', { class: 'field' }, h('span', null, 'Protein (g) per unit'), prot)),
    err,
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: save }, 'Save item'),
      h('button', { class: 'btn secondary', onclick: () => { form.hidden = true; addBtn.hidden = false; } }, 'Cancel')));
  const addBtn = h('button', { class: 'btn', onclick: () => { form.hidden = false; addBtn.hidden = true; name.focus(); } }, '+ Add item');

  function save() {
    const n = name.value.replace(/\s+/g, ' ').trim();
    const k = Number(kcal.value);
    const p = prot.value === '' ? 0 : Number(prot.value);
    if (!n) return (err.textContent = 'Give the item a name.');
    if (kcal.value === '' || !(k >= 0 && k <= 5000)) return (err.textContent = 'Enter kcal per unit (0–5000).');
    if (!(p >= 0 && p <= 400)) return (err.textContent = 'Protein must be 0–400 g.');
    const rest = items.filter((i) => i.name.toLowerCase() !== n.toLowerCase());
    enqueue(configCommand({ items: [...rest, { name: n, kcal: k, protein_g: p }] }));
    toast(`Saved ${n}`);
  }
  function remove(it) {
    if (!confirm(`Remove ${it.name} from saved items?`)) return;
    enqueue(configCommand({ items: items.filter((i) => i !== it) }));
  }

  return h('section', { class: 'card' },
    h('p', { class: 'note', style: { marginTop: 0 } }, 'Drinks and other things whose numbers you know. Pick them from the dropdown in "Item list" when you log a meal: no estimate needed.'),
    items.length ? null : h('p', { class: 'muted' }, 'No saved items yet.'),
    items.length
      ? h('div', { style: { margin: '10px 0' } }, [...items].sort((a, b) => a.name.localeCompare(b.name)).map((it) => h('div', { class: 'kv' },
        h('span', null, it.name),
        h('span', { class: 'num', style: { display: 'flex', alignItems: 'center', gap: '8px' } },
          h('span', { class: 'muted' }, `${int(it.kcal)} kcal · ${it.protein_g} g`),
          h('button', { class: 'chip-btn', 'aria-label': `Remove ${it.name}`, onclick: () => remove(it) }, '✕')))))
      : null,
    addBtn,
    form);
}

/** Own screen: #/items */
export function savedItemsView() {
  return [
    h('header', { class: 'top' },
      h('a', { class: 'icon-btn', href: '#/settings', 'aria-label': 'Back to settings' }, '‹'),
      h('h1', { style: { flex: 1 } }, 'Saved items')),
    savedItemsCard(),
  ];
}

/** Settings entry point. */
export function savedItemsLink() {
  const n = (state.view.config.items || []).length;
  return h('a', { class: 'card link-card', href: '#/items' },
    h('div', null, h('div', { class: 'link-title' }, 'Saved items'), h('div', { class: 'small muted' }, n ? `${n} item${n === 1 ? '' : 's'} with known numbers` : 'Drinks and things whose numbers you know')),
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));
}
