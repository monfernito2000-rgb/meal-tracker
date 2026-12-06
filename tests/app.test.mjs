// Static checks on the PWA: service worker shell, versions, CSP, relative paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, 'app');

test('service worker caches every app module and matches the app version', () => {
  const sw = readFileSync(join(app, 'sw.js'), 'utf8');
  const shell = JSON.parse(sw.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  for (const f of shell) if (f !== './') assert.ok(existsSync(join(app, f)), `missing ${f}`);
  const js = (d) => readdirSync(join(app, d)).filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`);
  for (const f of [...js('js'), ...js('js/views')]) assert.ok(shell.includes(f), `${f} not in SHELL`);
  const swVersion = sw.match(/const VERSION = '([^']+)'/)[1];
  const appVersion = readFileSync(join(app, 'js/version.js'), 'utf8').match(/VERSION = '([^']+)'/)[1];
  assert.equal(swVersion, appVersion);
});

test('every core module imported by the app is in the shell', () => {
  const sw = readFileSync(join(app, 'sw.js'), 'utf8');
  const files = [...readdirSync(join(app, 'js')).map((f) => join(app, 'js', f)), ...readdirSync(join(app, 'js/views')).map((f) => join(app, 'js/views', f))].filter((f) => f.endsWith('.js'));
  const imports = new Set();
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)) {
      const p = join(dirname(file), m[1]);
      if (p.includes('/core/')) imports.add(p.split('/core/')[1]);
      visit(p);
    }
  };
  files.forEach(visit);
  for (const c of imports) assert.ok(sw.includes(`'../core/${c}'`), `core/${c} not cached`);
});

test('CSP, no inline scripts, relative manifest paths, no innerHTML', () => {
  const html = readFileSync(join(app, 'index.html'), 'utf8');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src 'self' https:\/\/api\.github\.com;/);
  assert.ok(!/<script(?![^>]*src=)[^>]*>/.test(html), 'inline script found');
  const m = JSON.parse(readFileSync(join(app, 'manifest.webmanifest'), 'utf8'));
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  for (const i of m.icons) assert.ok(existsSync(join(app, i.src)));
  for (const d of ['js', 'js/views']) for (const f of readdirSync(join(app, d)).filter((x) => x.endsWith('.js'))) {
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(readFileSync(join(app, d, f), 'utf8')), `${d}/${f} uses HTML injection`);
  }
  for (const f of readdirSync(join(app, 'js'), { recursive: true }).filter((x) => String(x).endsWith('.js'))) {
    assert.ok(!/fetch\(['"`]https?:\/\/(?!api\.github\.com)/.test(readFileSync(join(app, 'js', String(f)), 'utf8')), `${f} talks to another host`);
  }
});

test('log sheet: "Place: description" prefix picks a known place', async () => {
  const { splitPlacePrefix } = await import('../app/js/views/log.js');
  const places = ['CROUS', 'Le Magnan', 'Home', 'Restaurant', 'Other'];
  assert.deepEqual(splitPlacePrefix('CROUS: poulet basquaise, riz, yaourt', places), { place: 'CROUS', text: 'poulet basquaise, riz, yaourt' });
  assert.deepEqual(splitPlacePrefix('Magnan: steak haché, frites', places), { place: 'Le Magnan', text: 'steak haché, frites' });
  assert.deepEqual(splitPlacePrefix('crous : pâtes', places), { place: 'CROUS', text: 'pâtes' });
  assert.deepEqual(splitPlacePrefix('Note: rien', places), { place: null, text: 'Note: rien' });
  assert.deepEqual(splitPlacePrefix('pâtes au thon', places), { place: null, text: 'pâtes au thon' });
});
