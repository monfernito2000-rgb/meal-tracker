import { h, toast } from '../dom.js';
import { getSettings, saveSettings, resetAll, DEMO_REPO, isDemo } from '../store.js';
import { githubClient } from '../github.js';
import { state, refresh } from '../data.js';
import { entriesToCsv } from '../../../core/csv.mjs';
import { int } from '../format.js';
import { VERSION } from '../version.js';

export function settingsView({ extra } = {}) {
  const s = getSettings();
  const cfg = state.view.config;
  const repo = h('input', { class: 'input', id: 'repo', value: s.repo === DEMO_REPO ? '' : s.repo, placeholder: 'your-username/meal-data', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const token = h('input', { class: 'input', id: 'token', type: 'password', value: s.token, placeholder: 'github_pat_…', autocomplete: 'off', spellcheck: 'false' });
  const result = h('p', { class: 'note', role: 'status' });

  async function save() {
    saveSettings({ repo: repo.value, token: token.value });
    toast('Saved');
    await refresh();
  }
  async function test() {
    result.className = 'note';
    result.textContent = 'Testing…';
    try {
      const gh = githubClient({ repo: repo.value.trim(), token: token.value.trim() });
      const cfgText = await gh.getFile('config.json');
      const issues = await gh.listOpenIssues();
      result.className = 'note ok';
      result.textContent = `Connected. ${cfgText ? 'config.json found' : 'config.json not found yet'}; ${issues.length} open meal issue(s).`;
    } catch (e) {
      result.className = 'note err';
      result.textContent = e.message;
    }
  }
  function exportCsv() {
    const entries = state.view.entries.filter((e) => typeof e.kcal === 'number' && !e.pending);
    const blob = new Blob([entriesToCsv(entries)], { type: 'text/csv;charset=utf-8' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `meals-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  return [
    h('header', { class: 'top' }, h('h1', null, 'Settings')),
    state.view.authProblem ? h('section', { class: 'card err' },
      h('h2', null, 'Claude token problem'),
      h('p', null, 'Estimates are paused. On your computer run "claude setup-token", then update the CLAUDE_CODE_OAUTH_TOKEN secret of your data repository. Waiting meals will be estimated automatically.')) : null,

    h('section', { class: 'card' },
      h('h2', null, 'GitHub connection'),
      h('label', { class: 'field' }, h('span', null, 'Data repository (owner/name)'), repo),
      h('label', { class: 'field' }, h('span', null, 'Fine-grained token (stored only on this device)'), token),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: save }, 'Save'),
        h('button', { class: 'btn secondary', onclick: test }, 'Test connection')),
      result,
      isDemo(s)
        ? h('p', { class: 'note' }, 'Showing demo data. Enter your repository and token, then Save, to use your own log.')
        : h('p', { class: 'note' }, 'No repository yet? ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); saveSettings({ repo: DEMO_REPO, token: '' }); refresh(); location.hash = '#/week'; } }, 'Try the demo data'))),

    h('section', { class: 'card' },
      h('h2', null, 'Daily targets'),
      h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Energy'), h('span', { class: 'num' }, cfg.targets.daily_kcal ? `${int(cfg.targets.daily_kcal)} kcal / day` : 'not set')),
      h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Protein'), h('span', { class: 'num' }, cfg.targets.daily_protein_g ? `${cfg.targets.daily_protein_g} g / day` : 'not set')),
      h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Places'), h('span', null, cfg.places.join(', '))),
      extra?.config ? extra.config() : h('p', { class: 'note' }, 'Editing targets, places and favorites comes with logging.')),

    h('section', { class: 'card' },
      h('h2', null, 'Your data'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn secondary', onclick: exportCsv }, 'Export CSV'),
        h('button', { class: 'btn danger', onclick: () => { if (confirm('Remove the token and cached data from this device? Your log on GitHub is not affected.')) { resetAll(); location.reload(); } } }, 'Reset this device'))),

    h('section', { class: 'card' },
      h('h2', null, 'Add to Home Screen'),
      h('p', { class: 'small' }, h('b', null, 'iPhone (Safari)')),
      h('ol', { class: 'steps small' }, h('li', null, 'Tap the Share button.'), h('li', null, 'Choose "Add to Home Screen", then "Add".')),
      h('p', { class: 'small' }, h('b', null, 'Android (Chrome)')),
      h('ol', { class: 'steps small' }, h('li', null, 'Tap the ⋮ menu.'), h('li', null, 'Choose "Add to Home screen" (or "Install app").'))),

    h('p', { class: 'note', style: { textAlign: 'center' } }, `Meal Tracker ${VERSION}`),
  ];
}
