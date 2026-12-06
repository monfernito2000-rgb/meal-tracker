import { h } from '../dom.js';
import { state, refresh } from '../data.js';
import { ago } from '../format.js';
import { isDemo } from '../store.js';

export function syncLine() {
  const loading = state.status === 'loading';
  const err = state.status === 'error';
  const text = loading ? 'Syncing…' : err ? state.error : `Synced ${ago(state.syncedAt)}${isDemo() ? ' · demo data' : ''}`;
  return h('div', { class: `sync${err ? ' error' : ''}` },
    h('span', { class: 'sync-text' }, text),
    h('button', { class: 'icon-btn', onclick: () => refresh(), 'aria-label': 'Refresh', disabled: loading }, '↻'),
    err && state.errorStatus === 0 ? h('a', { href: '#/settings' }, 'Settings') : null);
}
