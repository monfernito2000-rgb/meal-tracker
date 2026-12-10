import { h, mount, toast } from './dom.js';
import { state, init, refresh, subscribe, hasPending, pollIssues } from './data.js';
import { flush, enqueue } from './outbox.js';
import { logView } from './views/log.js';
import { editView, detailActions, configEditor } from './views/edit.js';
import { savedItemsView, savedItemsLink } from './views/items.js';
import { retryCommand } from '../../core/commands.mjs';
import { requestPersistence, getSettings, saveSettings, DEMO_REPO } from './store.js';
import { weekView } from './views/week.js';
import { todayView } from './views/today.js';
import { historyView } from './views/history.js';
import { settingsView } from './views/settings.js';
import { detailView } from './views/detail.js';
import { weekKeyStart } from '../../core/weeks.mjs';

const view = document.getElementById('view');
const banner = document.getElementById('banner');

function route() {
  const [, name = 'today', arg] = (location.hash || '#/today').split('/');
  return { name, arg: arg ? decodeURIComponent(arg) : null };
}

const onLog = () => { location.hash = '#/log'; };
const onRetry = () => { enqueue(retryCommand()); toast('Retry sent'); };

function render(fromData) {
  const r = route();
  if (fromData && (r.name === 'log' || r.name === 'edit')) return; // don't wipe a form the user is filling in
  if (fromData && view.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  let content;
  let tab = r.name;
  switch (r.name) {
    case 'history':
      content = historyView();
      break;
    case 'settings':
      content = settingsView({ extra: { config: configEditor, items: savedItemsLink } });
      break;
    case 'items':
      content = savedItemsView();
      tab = 'settings';
      break;
    case 'entry':
      content = detailView(r.arg, { actions: detailActions });
      tab = 'today';
      break;
    case 'edit':
      content = editView(r.arg);
      tab = 'today';
      break;
    case 'log':
      content = logView({ done: () => { location.hash = '#/today'; } });
      tab = 'today';
      break;
    case 'week': {
      let date = null;
      if (r.arg && /^\d{4}-W\d{2}$/.test(r.arg)) date = weekKeyStart(r.arg);
      else if (r.arg && /^\d{4}-\d{2}-\d{2}$/.test(r.arg)) date = r.arg;
      content = weekView({ date, onLog, onRetry });
      break;
    }
    case 'day': // old links to a day: now the Today screen for that date
    case 'today':
    default: {
      tab = 'today';
      const date = r.arg && /^\d{4}-\d{2}-\d{2}$/.test(r.arg) ? r.arg : null;
      content = todayView({ date, onLog, onRetry });
    }
  }
  mount(view, content);
  for (const a of document.querySelectorAll('.tabs a')) a.classList.toggle('active', a.dataset.tab === tab);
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

subscribe(() => { render(true); schedulePoll(); });
window.addEventListener('hashchange', () => {
  render();
  window.scrollTo(0, 0);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    flush();
    refresh();
  }
});
window.addEventListener('online', () => {
  flush();
  refresh();
});

// ---------------------------------------------------------------- polling
// While something is pending: every ~10 s for 5 minutes, then every minute.
let pollTimer = null;
let pollSince = null;
let lastPending = 0;
function schedulePoll() {
  const n = (state.raw?.issues?.length || 0) + (state.view.outbox || 0);
  if (n > lastPending) pollSince = Date.now(); // something new: poll fast again
  lastPending = n;
  if (!hasPending()) {
    clearTimeout(pollTimer);
    pollTimer = null;
    pollSince = null;
    return;
  }
  if (pollTimer) return;
  pollSince ||= Date.now();
  const delay = Date.now() - pollSince < 5 * 60000 ? 10000 : 60000;
  pollTimer = setTimeout(async () => {
    pollTimer = null;
    if (document.visibilityState === 'visible') {
      await flush();
      await pollIssues();
    }
    schedulePoll();
  }, delay);
}

setInterval(() => {
  // keep "Synced N min ago" fresh
  const t = document.querySelector('.sync-text');
  if (t && state.status === 'ok') render();
}, 60000);

// ?demo opens the demo data when nothing is set up yet.
if (new URLSearchParams(location.search).has('demo') && !getSettings().repo) saveSettings({ repo: DEMO_REPO, token: '' });

requestPersistence();
render();
init().then(() => flush());
