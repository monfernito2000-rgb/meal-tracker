// Outbox: every command is saved on the device first, then sent to GitHub
// as an issue, in order, stopping at the first failure. Meal ids make
// retries safe (the processor deduplicates by id).

import { commandBody, commandTitle } from '../../core/commands.mjs';
import { githubClient } from './github.js';
import { getOutbox, saveOutbox, getSettings, isDemo } from './store.js';
import { state, derive, notify, entryById } from './data.js';

let sending = null;

export function enqueue(command) {
  const describe = command.id ? { description: entryById(command.id)?.description } : {};
  const item = {
    localId: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    command,
    title: commandTitle(command, describe),
    queuedAt: new Date().toISOString(),
  };
  saveOutbox([...getOutbox(), item]);
  derive();
  notify();
  flush();
  return item;
}

export function outboxCount() {
  return getOutbox().length;
}

/** Send queued commands in order. Resolves to the number sent. */
export function flush() {
  if (sending) return sending;
  sending = (async () => {
    let sent = 0;
    const s = getSettings();
    const demo = isDemo(s);
    let gh = null;
    if (!demo) {
      try {
        gh = githubClient(s);
      } catch {
        return 0;
      }
    }
    for (;;) {
      const [item] = getOutbox();
      if (!item) break;
      if (!demo && !navigator.onLine) break;
      let number;
      try {
        if (demo) number = 100000 + Math.floor(Math.random() * 1e5);
        else number = (await gh.createIssue({ title: item.title, body: commandBody(item.command), labels: ['meal'] })).number;
      } catch (e) {
        state.outboxError = e.message;
        notify();
        break;
      }
      state.outboxError = null;
      // Move it from the outbox to the open issues we know about.
      if (state.raw) {
        state.raw.issues = [...(state.raw.issues || []), {
          number, title: item.title, body: commandBody(item.command), labels: ['meal'], created_at: new Date().toISOString(), state: 'open', local: true,
        }];
      }
      saveOutbox(getOutbox().filter((x) => x.localId !== item.localId));
      sent += 1;
      derive();
      notify();
    }
    return sent;
  })().finally(() => {
    sending = null;
  });
  return sending;
}
