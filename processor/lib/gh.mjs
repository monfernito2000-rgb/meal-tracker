// Thin GitHub client over the `gh` CLI (`gh api`, REST only). Everything the
// processor needs from GitHub goes through this interface so tests can stub it.

import { spawn } from 'node:child_process';

export function run(cmd, args, { input, cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, env: env || process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, stdout: out, stderr: err }));
    p.stdin.end(input ?? '');
  });
}

async function api(method, path, body) {
  const args = ['api', '-X', method, path, '-H', 'Accept: application/vnd.github+json'];
  if (body !== undefined) args.push('--input', '-');
  const r = await run('gh', args, { input: body !== undefined ? JSON.stringify(body) : '' });
  if (r.code !== 0) {
    const e = new Error(`gh api ${method} ${path} failed: ${(r.stderr || r.stdout).trim()}`);
    e.stderr = r.stderr;
    throw e;
  }
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

/** GitHub client bound to one repo ("owner/name"). */
export function githubClient(repo) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new Error(`Bad repo: ${repo}`);
  const base = `repos/${repo}`;
  return {
    repo,
    /** Open issues labeled `meal`, oldest first (pull requests excluded). */
    async listOpenMealIssues() {
      const all = [];
      for (let page = 1; page <= 20; page++) {
        const batch = await api('GET', `${base}/issues?state=open&labels=meal&sort=created&direction=asc&per_page=100&page=${page}`);
        all.push(...batch.filter((i) => !i.pull_request));
        if (batch.length < 100) break;
      }
      return all
        .map((i) => ({ number: i.number, title: i.title, body: i.body || '', created_at: i.created_at, labels: i.labels.map((l) => (typeof l === 'string' ? l : l.name)) }))
        .sort((a, b) => a.number - b.number);
    },
    async listComments(number) {
      const out = [];
      for (let page = 1; page <= 10; page++) {
        const batch = await api('GET', `${base}/issues/${number}/comments?per_page=100&page=${page}`);
        out.push(...batch.map((c) => ({ id: c.id, body: c.body || '', user: c.user?.login, created_at: c.created_at })));
        if (batch.length < 100) break;
      }
      return out;
    },
    comment: (number, body) => api('POST', `${base}/issues/${number}/comments`, { body }),
    addLabels: (number, labels) => api('POST', `${base}/issues/${number}/labels`, { labels }),
    async removeLabel(number, label) {
      try {
        await api('DELETE', `${base}/issues/${number}/labels/${encodeURIComponent(label)}`);
      } catch (e) {
        if (!/404|Label does not exist/i.test(e.message)) throw e;
      }
    },
    close: (number, reason = 'completed') => api('PATCH', `${base}/issues/${number}`, { state: 'closed', state_reason: reason }),
  };
}
