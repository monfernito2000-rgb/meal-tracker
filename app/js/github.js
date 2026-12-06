// Minimal GitHub REST client: read files (raw), list and create issues.
// Talks only to api.github.com, never caches responses.

const API = 'https://api.github.com';

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function githubClient({ repo, token }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new GitHubError('Set the repository as owner/name in Settings.', 0);
  if (!token) throw new GitHubError('Add your GitHub token in Settings.', 0);

  async function req(path, { method = 'GET', body, accept = 'application/vnd.github+json' } = {}) {
    let res;
    try {
      res = await fetch(`${API}/repos/${repo}${path}`, {
        method,
        cache: 'no-store',
        headers: {
          Accept: accept,
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new GitHubError('Network error: you may be offline.', -1);
    }
    if (res.status === 401) throw new GitHubError('GitHub rejected the token (expired or revoked).', 401);
    if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') throw new GitHubError('GitHub rate limit reached; try again later.', 403);
    return res;
  }

  return {
    /** Raw file text, or null if it does not exist. */
    async getFile(path) {
      const res = await req(`/contents/${path}`, { accept: 'application/vnd.github.raw+json' });
      if (res.status === 404) return null;
      if (!res.ok) throw new GitHubError(`Could not read ${path} (HTTP ${res.status}).`, res.status);
      return res.text();
    },
    /** Open `meal` issues, oldest first. */
    async listOpenIssues() {
      const out = [];
      for (let page = 1; page <= 5; page++) {
        const res = await req(`/issues?state=open&labels=meal&sort=created&direction=asc&per_page=100&page=${page}`);
        if (res.status === 404) throw new GitHubError('Repository not found, or the token has no access to it.', 404);
        if (!res.ok) throw new GitHubError(`Could not list issues (HTTP ${res.status}).`, res.status);
        const batch = await res.json();
        out.push(...batch.filter((i) => !i.pull_request).map((i) => ({
          number: i.number, title: i.title, body: i.body || '', created_at: i.created_at, state: i.state,
          labels: i.labels.map((l) => (typeof l === 'string' ? l : l.name)),
        })));
        if (batch.length < 100) break;
      }
      return out.sort((a, b) => a.number - b.number);
    },
    async createIssue({ title, body, labels }) {
      const res = await req('/issues', { method: 'POST', body: { title, body, labels } });
      if (!res.ok) throw new GitHubError(`Could not create the issue (HTTP ${res.status}).`, res.status);
      const i = await res.json();
      return { number: i.number };
    },
  };
}
