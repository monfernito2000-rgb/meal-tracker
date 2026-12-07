import { h, toast } from '../dom.js';
import { configCommand } from '../../../core/commands.mjs';
import { state } from '../data.js';
import { enqueue } from '../outbox.js';
import { int } from '../format.js';

/** Settings card: typical items with known values per unit (a bottle of Coke, a Roncola…). */
export function savedItemsCard() {
  const items = state.view.config.items || [];
  const name = h('input', { class: 'input', placeholder: 'e.g. Coca-Cola 50 cl', autocapitalize: 'sentences', 'aria-label': 'Item name' });
  const kcal = h('input', { class: 'input', type: 'number', inputmode: 'decimal', min: 0, max: 5000, placeholder: 'kcal', 'aria-label': 'kcal per unit' });
  const prot = h('input', { class: 'input', type: 'number', inputmode: 'decimal', min: 0, max: 400, placeholder: 'protein (g)', 'aria-label': 'protein per unit' });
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
    h('h2', null, 'Saved items'),
    h('p', { class: 'note', style: { marginTop: 0 } }, 'Drinks and other things whose numbers you know. Use them in "Item list" when you log a meal: no estimate needed.'),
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
