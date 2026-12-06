import { h } from '../dom.js';
import { state, refresh } from '../data.js';
import { ago } from '../format.js';
import { isDemo, getOutbox } from '../store.js';

export function syncLine() {
  const loading = state.status === 'loading';
  const err = state.status === 'error';
  const queued = getOutbox().length;
  let text = loading ? 'Syncing…' : err ? state.error : `Synced ${ago(state.syncedAt)}${isDemo() ? ' · demo data' : ''}`;
  if (queued) text += ` · ${queued} waiting to send${state.outboxError ? ` (${state.outboxError})` : ''}`;
  return h('div', { class: `sync${err ? ' error' : ''}` },
    h('span', { class: 'sync-text' }, text),
    h('button', { class: 'icon-btn', onclick: () => refresh(), 'aria-label': 'Refresh', disabled: loading }, '↻'),
    err && state.errorStatus === 0 ? h('a', { href: '#/settings' }, 'Settings') : null);
}
