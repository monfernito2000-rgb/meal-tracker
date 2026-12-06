# Meal Tracker

A small personal app: log what you ate from your phone in a few seconds, Claude estimates calories and protein, and the app shows your week (Monday to Sunday). It runs for free on a Claude subscription plus a free GitHub account: no API keys, no servers.

**App:** `https://<your-user>.github.io/meal-tracker/app/` · **Demo with sample data:** add `?demo` to the URL.

## How it works

```
 phone: PWA on GitHub Pages (this repo, public)
   │ 1. creates an issue = a "command"        ▲ 4. reads data/meals-YYYY.jsonl
   ▼                                          │    and open issues (pending)
 private repo meal-data
   issues ──(issues: opened)──▶ GitHub Actions workflow "process-meals"
                                   2. claude -p, only when an estimate is needed
   data/meals-YYYY.jsonl ◀──────── 3. write data, commit, comment, close the issue
```

- **This repo** holds all code: the PWA (`app/`), shared pure logic (`core/`, used by both the browser and Node), the processor scripts (`processor/`), the estimator prompt and schema (`prompts/`) and the template for the data repo (`templates/data-repo/`). Nothing personal lives here.
- **`meal-data`** (private) holds your meals (`data/meals-YYYY.jsonl`), `config.json`, your `estimation-guide.md` and the workflow. The workflow is the only writer of its files.
- Every change from the app (log, edit, delete, settings) is an issue labeled `meal` with a JSON command. The workflow processes all open `meal` issues in order, calls Claude Code headless (`claude -p`, no tools, structured output) only for meals that need an estimate, commits the data, comments the estimate and closes the issue.

## Layout

| Path | What |
|---|---|
| `app/` | PWA: plain HTML, CSS, ES modules. No build step, no dependencies. |
| `core/` | Pure modules: ISO weeks and time zones (`weeks`), commands (`commands`), applying commands (`apply`), favorites, estimate validation, CSV, reports. |
| `processor/` | `plan.mjs` → `estimate.mjs` → `apply.mjs`, run by the workflow. Node built-ins + `gh` only. |
| `prompts/` | Estimator system prompt and JSON schema. |
| `templates/data-repo/` | Initial content for `meal-data` (workflow, config, guide). |
| `tests/` | `node --test`, no dependencies. `tests/fixtures/generate.mjs` makes the sample data. |

## Development

```sh
node --test                    # all tests
python3 -m http.server 8000    # then open http://localhost:8000/app/?demo
```

Run the processor against a local checkout of `meal-data` (uses your normal Claude Code login):

```sh
cd meal-data
node ../meal-tracker/processor/plan.mjs --repo <user>/meal-data
node ../meal-tracker/processor/estimate.mjs           # ESTIMATOR_FAKE=1 to skip Claude
node ../meal-tracker/processor/apply.mjs --no-push    # writes files, no commit or issue changes
```

Try the estimator on any meals: `node processor/estimate.mjs --meals meals.json --data <meal-data dir> --out result.json`.

After changing files under `app/`, bump `VERSION` in both `app/js/version.js` and `app/sw.js` so phones see "Update available".

## Setup from scratch

1. Create `meal-tracker` (public) and `meal-data` (private) under your account. Push this repo; copy `templates/data-repo/` into `meal-data`, replacing `__GITHUB_USER__` in the workflow with your username.
2. In `meal-data`: create the labels `meal`, `logged`, `estimate-failed`, `claude-auth`, `invalid`, `duplicate`; set the repository variable `CLAUDE_MODEL=haiku`; set your places in `config.json`; set Watch → **Ignore**.
3. Enable GitHub Pages on `meal-tracker` (branch `main`, root).
4. Add the two tokens below, then on your phone open the app → Settings → repository + token → Test connection → Add to Home Screen.

## Tokens (and renewing them)

Both tokens last about a year. Put a reminder in your calendar ~11 months after creating them.

**Claude token** (lets the workflow call Claude with your subscription). When it expires, the app shows a banner and waiting meals get the `claude-auth` label; they are estimated automatically once the new token is in.

```sh
claude setup-token
gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo <user>/meal-data   # paste the token at the prompt
```

**Phone token** (lets the app read files and create issues). When it expires, the app says "GitHub rejected your token".

1. github.com → Settings → Developer settings → Fine-grained tokens → Generate new token (or regenerate the old one).
2. Repository access: only `meal-data`. Permissions: Contents **read-only**, Issues **read and write**. Expiration: 1 year.
3. In the app: Settings → paste the token → Save → Test connection.

Never put either token in a repo, a URL or a chat.

## Costs

About 5 short workflow runs a day (well inside GitHub Free's included Actions minutes for private repos) and a few small `claude -p` calls on your Claude plan. Switch `CLAUDE_MODEL` to `sonnet` if estimates look poor.

## License

MIT
