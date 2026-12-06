// Device-local storage: settings (repo + token) and the last loaded data.
// The token never leaves this device except in the Authorization header to api.github.com.

const K = { settings: 'mt.settings', cache: 'mt.cache', outbox: 'mt.outbox' };

function read(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}
function write(key, v) {
  localStorage.setItem(key, JSON.stringify(v));
}

export const DEMO_REPO = 'demo';

export function getSettings() {
  return read(K.settings, { repo: '', token: '' });
}
export function saveSettings(s) {
  write(K.settings, { repo: (s.repo || '').trim(), token: (s.token || '').trim() });
}
export function isDemo(s = getSettings()) {
  return s.repo === DEMO_REPO;
}

/** { years: { "2026": "<jsonl>" }, config, issues, syncedAt, repo } */
export function getCache() {
  return read(K.cache, null);
}
export function saveCache(c) {
  try {
    write(K.cache, c);
  } catch {
    // quota: keep going without a cache
  }
}

export function getOutbox() {
  return read(K.outbox, []);
}
export function saveOutbox(list) {
  write(K.outbox, list);
}

export function resetAll() {
  for (const k of Object.values(K)) localStorage.removeItem(k);
}

export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // not supported
  }
}
