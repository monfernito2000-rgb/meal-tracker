// Generates deterministic sample data: ~3 weeks of realistic meals
// (2026-11-16 to 2026-12-06, ISO weeks W47–W49), a config and a few open
// issues. Places are generic on purpose: nothing personal in this repo.
//
//   node tests/fixtures/generate.mjs
//
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { addDays, weekdayIndex } from '../../core/weeks.mjs';
import { toJsonl, DEFAULT_CONFIG } from '../../core/apply.mjs';
import { logCommand, updateCommand, deleteCommand, commandBody, commandTitle } from '../../core/commands.mjs';

const dir = dirname(fileURLToPath(import.meta.url));

// Seeded PRNG (mulberry32) so the output never changes.
let seed = 20261206;
function rand() {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (a) => a[Math.floor(rand() * a.length)];
const idSuffix = () => Array.from({ length: 4 }, () => '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(rand() * 36)]).join('');

const it = (name, kcal, protein_g) => ({ name, kcal, protein_g });

const DISHES = {
  breakfast: [
    { place: 'Home', d: 'café, 2 tartines beurre confiture', items: [it('café noir', 0, 0), it('2 tartines de baguette (~80 g)', 220, 7), it('beurre (10 g)', 75, 0), it('confiture (20 g)', 50, 0)], conf: 'high', lib: 'Home · café, tartines beurre confiture' },
    { place: 'Home', d: 'bol de céréales, lait demi-écrémé', items: [it('céréales (~50 g)', 190, 4), it('lait demi-écrémé (200 ml)', 90, 7)], conf: 'high', lib: 'Home · céréales, lait' },
    { place: 'Home', d: 'yaourt nature, banane, café', items: [it('yaourt nature (125 g)', 60, 5), it('banane', 105, 1), it('café noir', 0, 0)], conf: 'high', lib: 'Home · yaourt, banane, café' },
  ],
  lunchCafeteria: [
    { d: 'poulet basquaise, riz, yaourt', items: [it('poulet basquaise (~150 g)', 260, 30), it('riz blanc (~200 g cuit)', 260, 5), it('yaourt aux fruits', 110, 4)], conf: 'medium', lib: 'Cafeteria · poulet basquaise, riz, yaourt' },
    { d: 'lasagnes bolognaise, salade, pomme', items: [it('lasagnes bolognaise (~300 g)', 450, 24), it('salade verte + vinaigrette', 80, 1), it('pomme', 80, 0)], conf: 'medium', lib: 'Cafeteria · lasagnes, salade, pomme' },
    { d: 'poisson pané, purée, compote', items: [it('poisson pané (2 pièces)', 300, 18), it('purée (~200 g)', 200, 4), it('compote', 80, 0)], conf: 'medium', lib: 'Cafeteria · poisson pané, purée, compote' },
    { d: 'chili con carne, riz, flan', items: [it('chili con carne (~250 g)', 330, 22), it('riz blanc (~150 g cuit)', 200, 4), it('flan', 140, 4)], conf: 'medium', lib: 'Cafeteria · chili con carne, riz, flan' },
    { d: 'lunch', items: [it('plat chaud du jour', 450, 25), it('accompagnement féculent', 250, 5), it('dessert', 120, 3)], conf: 'low', lib: 'Cafeteria · menu du jour', assumptions: 'Menu typique : plat, féculent, dessert.' },
  ],
  lunchBistro: [
    { d: 'steak haché, frites, salade', items: [it('steak haché (~125 g cuit)', 300, 27), it('frites (~150 g)', 450, 5), it('salade verte + vinaigrette', 80, 1)], conf: 'medium', lib: 'Bistro · steak haché, frites, salade' },
    { d: 'croque-monsieur, salade', items: [it('croque-monsieur', 450, 24), it('salade verte + vinaigrette', 80, 1)], conf: 'medium', lib: 'Bistro · croque-monsieur, salade' },
  ],
  dinner: [
    { place: 'Home', d: 'pâtes au thon, tomate', items: [it('pâtes (~250 g cuites)', 390, 13), it('thon au naturel (80 g)', 90, 20), it('sauce tomate (100 g)', 50, 2), it("huile d'olive (1 c. à s.)", 90, 0)], conf: 'medium', lib: 'Home · pâtes au thon' },
    { place: 'Home', d: 'omelette 3 oeufs, pain, salade', items: [it('omelette 3 œufs + beurre', 290, 19), it('pain (~50 g)', 140, 4), it('salade + vinaigrette', 80, 1)], conf: 'medium', lib: 'Home · omelette, pain, salade' },
    { place: 'Home', d: 'riz, poulet, légumes sautés', items: [it('riz (~200 g cuit)', 260, 5), it('blanc de poulet (~120 g)', 200, 37), it('légumes sautés + huile', 120, 3)], conf: 'medium', lib: 'Home · riz, poulet, légumes' },
    { place: 'Home', d: 'soupe de légumes, fromage, pain', items: [it('soupe de légumes (300 ml)', 120, 3), it('emmental (30 g)', 115, 8), it('pain (~60 g)', 165, 5)], conf: 'medium', lib: 'Home · soupe, fromage, pain' },
    { place: 'Restaurant', d: 'pizza margherita', items: [it('pizza margherita (~33 cm)', 850, 35)], conf: 'medium', lib: 'Restaurant · pizza margherita' },
  ],
  snack: [
    { place: 'Other', d: 'pain au chocolat', items: [it('pain au chocolat', 280, 5)], conf: 'high', lib: 'pain au chocolat' },
    { place: 'Home', d: 'pomme et poignée d’amandes', items: [it('pomme', 80, 0), it('amandes (~25 g)', 150, 5)], conf: 'medium', lib: 'Home · pomme, amandes' },
  ],
};

const start = '2026-11-16';
const end = '2026-12-06';
const entries = [];
let issue = 1;

function add(date, time, slot, dish, place, opts = {}) {
  const portion = opts.portion || (rand() < 0.12 ? 'large' : rand() < 0.08 ? 'small' : 'normal');
  const f = portion === 'large' ? 1.3 : portion === 'small' ? 0.75 : 1;
  const items = dish.items.map((x) => ({ name: x.name, kcal: Math.round((x.kcal * f) / 10) * 10, protein_g: Math.round(x.protein_g * f) }));
  const kcal = Math.round(items.reduce((s, x) => s + x.kcal, 0) / 10) * 10;
  const protein_g = items.reduce((s, x) => s + x.protein_g, 0);
  const eaten_at = `${date}T${time}:00+01:00`;
  const id = `m_${date.replace(/-/g, '')}_${time.replace(':', '')}_${idSuffix()}`;
  const createdUtc = new Date(Date.parse(eaten_at) + 4 * 60000).toISOString().replace(/\.\d+Z$/, 'Z');
  const e = {
    id, eaten_at, local_date: date, slot, place, portion,
    description: dish.d, kcal, protein_g, items,
    confidence: dish.conf,
    assumptions: dish.assumptions || (place === 'Home' ? 'Portions maison habituelles.' : 'Portion standard.'),
    library_name: dish.lib,
    source: opts.source || 'claude',
    model: opts.source && opts.source !== 'claude' ? null : 'haiku',
    original_estimate: null,
    issue: issue++,
    created_at: createdUtc,
    updated_at: createdUtc,
  };
  if (e.source === 'favorite') { e.confidence = null; e.assumptions = ''; }
  entries.push(e);
  return e;
}

const hm = (h, spread) => {
  const m = h * 60 + Math.floor(rand() * spread);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

for (let date = start; date <= end; date = addDays(date, 1)) {
  const wd = weekdayIndex(date);
  const weekend = wd >= 5;
  if (rand() < 0.08) continue; // a day I forgot to log
  if (rand() < 0.85) add(date, hm(weekend ? 9 : 7, 50), 'breakfast', pick(DISHES.breakfast), 'Home', { source: rand() < 0.5 ? 'favorite' : 'claude' });
  if (weekend) add(date, hm(12, 80), 'lunch', pick(DISHES.dinner), 'Home');
  else if (rand() < 0.75) add(date, hm(11, 120), 'lunch', pick(DISHES.lunchCafeteria), 'Cafeteria');
  else add(date, hm(12, 60), 'lunch', pick(DISHES.lunchBistro), 'Bistro');
  if (rand() < 0.35) { const s = pick(DISHES.snack); add(date, hm(16, 90), 'snack', s, s.place); }
  if (rand() < 0.95) { const d = pick(DISHES.dinner); add(date, hm(19, 120), 'dinner', d, d.place); }
}

// Two manual overrides (calibration examples) and one meal typed with numbers.
const overrides = entries.filter((e) => e.library_name.startsWith('Bistro · steak')).slice(0, 1)
  .concat(entries.filter((e) => e.library_name === 'Restaurant · pizza margherita').slice(0, 1));
for (const e of overrides) {
  e.original_estimate = { kcal: e.kcal, protein_g: e.protein_g };
  e.kcal = Math.round((e.kcal * 1.2) / 10) * 10;
  e.protein_g = Math.round(e.protein_g * 1.1);
  e.source = 'manual';
  e.updated_at = new Date(Date.parse(e.updated_at) + 3600000).toISOString().replace(/\.\d+Z$/, 'Z');
}
const manual = add('2026-12-05', '21:40', 'snack', { d: 'barre protéinée', items: [it('barre protéinée', 200, 20)], conf: null, lib: 'barre protéinée' }, 'Other', { source: 'manual', portion: 'normal' });
manual.items = [];
manual.confidence = null;
manual.assumptions = '';

writeFileSync(join(dir, 'meals-2026.jsonl'), toJsonl(entries));

const config = { ...structuredClone(DEFAULT_CONFIG), places: ['Cafeteria', 'Bistro', 'Home', 'Restaurant', 'Other'], targets: { daily_kcal: 2000, daily_protein_g: 90 }, items: [{ name: 'Coca-Cola 33 cl', kcal: 140, protein_g: 0 }, { name: 'Bière pression 25 cl', kcal: 100, protein_g: 1 }] };
writeFileSync(join(dir, 'config.json'), JSON.stringify(config, null, 2) + '\n');

// Open issues: what the app sees while commands wait for the next run.
const last = entries.filter((e) => e.local_date === '2026-12-05').at(-2);
const cmds = [
  logCommand({ id: 'm_20261206_1248_q7tz', eaten_at: '2026-12-06T12:48:00+01:00', local_date: '2026-12-06', slot: 'lunch', place: 'Home', portion: 'normal', description: 'gratin dauphinois, jambon, salade' }),
  logCommand({ id: 'm_20261206_1610_a2bc', eaten_at: '2026-12-06T16:10:00+01:00', local_date: '2026-12-06', slot: 'snack', place: 'Other', portion: 'normal', description: 'pain au chocolat', values: { kcal: 280, protein_g: 5, items: [it('pain au chocolat', 280, 5)] }, from_favorite: 'pain au chocolat' }),
  updateCommand(last.id, { kcal: last.kcal + 100 }),
  deleteCommand(entries.at(-1).id),
];
const issues = cmds.map((c, i) => ({
  number: issue + i,
  title: commandTitle(c, { description: entries.find((e) => e.id === c.id)?.description }),
  body: commandBody(c),
  state: 'open',
  labels: [{ name: 'meal' }],
  created_at: `2026-12-06T${String(11 + i).padStart(2, '0')}:50:00Z`,
}));
issues.push({ number: issue + cmds.length, title: 'pâtes carbonara', body: 'typed by hand in the GitHub app', state: 'open', labels: [{ name: 'meal' }], created_at: '2026-12-06T19:05:00Z' });
writeFileSync(join(dir, 'issues.json'), JSON.stringify(issues, null, 2) + '\n');

console.log(`${entries.length} entries, ${issues.length} open issues`);
