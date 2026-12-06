import { h, mount, toast } from './dom.js';
import { state, init, refresh, subscribe } from './data.js';
import { requestPersistence, getSettings, saveSettings, DEMO_REPO } from './store.js';
import { weekView } from './views/week.js';
import { historyView } from './views/history.js';
import { settingsView } from './views/settings.js';
import { detailView } from './views/detail.js';
import { weekKeyStart } from '../../core/weeks.mjs';

const view = document.getElementById('view');
const banner = document.getElementById('banner');

function route() {
  const [, name = 'week', arg] = (location.hash || '#/week').split('/');
  return { name, arg: arg ? decodeURIComponent(arg) : null };
}

function render() {
  const r = route();
  let content;
  let tab = r.name;
  switch (r.name) {
    case 'history':
      content = historyView();
      break;
    case 'settings':
      content = settingsView();
      break;
    case 'entry':
      content = detailView(r.arg);
      tab = 'week';
      break;
    case 'day':
    case 'week':
    default: {
      tab = 'week';
      let date = null;
      if (r.arg && /^\d{4}-W\d{2}$/.test(r.arg)) date = weekKeyStart(r.arg);
      else if (r.arg && /^\d{4}-\d{2}-\d{2}$/.test(r.arg)) date = r.arg;
      content = weekView({ date, onLog: () => toast('Logging comes in the next build step.'), onRetry: null });
    }
  }
  mount(view, content);
  for (const a of document.querySelectorAll('.tabs a')) a.classList.toggle('active', a.dataset.tab === tab);
  if (r.name === 'day' && r.arg) document.getElementById(`d-${r.arg}`)?.scrollIntoView({ block: 'start' });
  renderBanner();
}

function renderBanner() {
  let msg = null;
  if (state.view.authProblem) msg = 'Claude token expired or invalid: estimates are paused. See Settings.';
  else if (state.errorStatus === 401) msg = 'GitHub rejected your token. Update it in Settings.';
  if (updateReady) {
    mount(banner, 'Update available. ', h('button', { class: 'chip-btn', onclick: applyUpdate }, 'Reload'));
    banner.hidden = false;
  } else if (msg) {
    mount(banner, msg);
    banner.hidden = false;
  } else banner.hidden = true;
}

// ---------------------------------------------------------------- service worker

let updateReady = null;
function applyUpdate() {
  updateReady?.postMessage('skipWaiting');
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const track = (w) => w && w.addEventListener('statechange', () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller) {
        updateReady = w;
        renderBanner();
      }
    });
    if (reg.waiting && navigator.serviceWorker.controller) {
      updateReady = reg.waiting;
      renderBanner();
    }
    reg.addEventListener('updatefound', () => track(reg.installing));
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!reloaded && updateReady) {
      reloaded = true;
      location.reload();
    }
  });
}

// ---------------------------------------------------------------- wiring

subscribe(render);
window.addEventListener('hashchange', () => {
  render();
  window.scrollTo(0, 0);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refresh();
});
setInterval(() => {
  // keep "Synced N min ago" fresh
  const t = document.querySelector('.sync-text');
  if (t && state.status === 'ok') render();
}, 60000);

// ?demo opens the demo data when nothing is set up yet.
if (new URLSearchParams(location.search).has('demo') && !getSettings().repo) saveSettings({ repo: DEMO_REPO, token: '' });

requestPersistence();
render();
init();
