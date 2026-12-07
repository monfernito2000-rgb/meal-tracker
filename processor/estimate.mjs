#!/usr/bin/env node
// Step 2: one `claude -p` call for every meal that needs an estimate.
//
//   node tool/processor/estimate.mjs [--data <meal-data dir>] [--temp <dir>]
//   node tool/processor/estimate.mjs --meals meals.json [--data <dir>] [--out file]   (try it locally)
//
// Env: CLAUDE_MODEL (default haiku), CLAUDE_BIN (path to the CLI),
//      ESTIMATOR_FAKE=1 (fixture estimates, no Claude call).
// Writes meal-estimates.json: { model, cli_version, byId: { id: {ok, estimate} | {ok:false, error, kind} } }.
// Claude errors never crash this step: they are recorded per meal.

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deriveFavorites } from '../core/favorites.mjs';
import { validateEstimates } from '../core/validate.mjs';
import { today } from '../core/weeks.mjs';
import { run } from './lib/gh.mjs';
import { options, loadData, readJson, writeJson, readText, TOOL_DIR } from './lib/data.mjs';

export const SYSTEM_PROMPT_FILE = join(TOOL_DIR, 'prompts', 'estimator-system.md');
export const SCHEMA_FILE = join(TOOL_DIR, 'prompts', 'estimates.schema.json');

// ---------------------------------------------------------------- user message

export function buildUserMessage({ guide, entries, config, requests, todayDate }) {
  const out = [];
  out.push('# Estimation guide', '', (guide || '').trim() || '_(no guide yet)_', '');

  out.push('# Favorites', '');
  const favs = deriveFavorites(entries, config, todayDate, { limit: 20 });
  if (!favs.length) out.push('_(none yet)_');
  for (const f of favs) {
    const items = (f.items || []).slice(0, 5).map((i) => i.name).join(', ');
    out.push(`- ${f.name}: ${f.kcal} kcal, ${f.protein_g} g protein${items ? ` (${items})` : ''}`);
  }
  out.push('');

  out.push('# Recent corrections', '');
  const corrections = entries
    .filter((e) => e.original_estimate && typeof e.kcal === 'number')
    .sort((a, b) => Date.parse(b.updated_at || b.eaten_at) - Date.parse(a.updated_at || a.eaten_at))
    .slice(0, 10);
  if (!corrections.length) out.push('_(none yet)_');
  for (const e of corrections) {
    const o = e.original_estimate;
    out.push(`- ${e.place ? `${e.place}: ` : ''}${e.description} (${e.portion}): you said ${o.kcal} kcal / ${o.protein_g} g → actually ${e.kcal} kcal / ${e.protein_g} g`);
  }
  out.push('');

  out.push('# Meals to estimate', '', '```json');
  out.push(JSON.stringify(requests.map(({ id, eaten_at, slot, place, portion, description }) => ({ id, eaten_at, slot, place, portion, description })), null, 2));
  out.push('```', '');
  return out.join('\n');
}

// ---------------------------------------------------------------- fake estimator

/** Deterministic estimates for tests: ~250 kcal per comma-separated component. */
export function fakeEstimates(requests) {
  const f = { small: 0.75, normal: 1, large: 1.3 };
  return {
    estimates: requests.map((r) => {
      const parts = r.description.split(/[,+]| et | and /).map((s) => s.trim()).filter(Boolean);
      const items = (parts.length ? parts : ['repas']).map((name) => {
        let h = 0;
        for (const c of name) h = (h * 31 + c.codePointAt(0)) % 997;
        return { name, kcal: Math.round((150 + (h % 300)) * (f[r.portion] || 1)), protein_g: Math.round((5 + (h % 25)) * (f[r.portion] || 1)) };
      });
      return {
        id: r.id,
        items,
        kcal: items.reduce((s, i) => s + i.kcal, 0),
        protein_g: items.reduce((s, i) => s + i.protein_g, 0),
        confidence: parts.length > 1 ? 'medium' : 'low',
        assumptions: 'Fake estimate (ESTIMATOR_FAKE=1).',
        library_name: r.place ? `${r.place} · ${r.description}` : r.description,
      };
    }),
  };
}

// ---------------------------------------------------------------- Claude CLI

/** Locate the CLI. On Windows an npm `claude.cmd` shim is resolved to `node cli.js`, since .cmd files can't be spawned without a shell. */
export async function resolveClaude() {
  if (process.env.CLAUDE_BIN) return { cmd: process.env.CLAUDE_BIN, pre: [] };
  if (process.platform !== 'win32') return { cmd: 'claude', pre: [] };
  const r = await run('where', ['claude']);
  const hits = r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const exe = hits.find((h) => /\.exe$/i.test(h));
  if (exe) return { cmd: exe, pre: [] };
  const shim = hits.find((h) => /\.cmd$/i.test(h));
  if (shim) {
    const cli = join(dirname(shim), 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
    if (existsSync(cli)) return { cmd: process.execPath, pre: [cli] };
  }
  return { cmd: 'claude', pre: [] };
}

const AUTH_RE = /(invalid api key|authentication|unauthori[sz]ed|401|oauth token|token (has )?expired|please run \/login|not logged in|credit balance|setup-token)/i;
const LIMIT_RE = /(usage limit|rate limit|limit reached|429|overloaded|quota)/i;

export function classifyError(text) {
  if (AUTH_RE.test(text)) return 'auth';
  return 'failed';
}

/** One claude -p call. Returns { ok, output?, error?, kind?, cliVersion }. */
export async function callClaude(userMessage, { model = 'haiku', claude } = {}) {
  claude ||= await resolveClaude();
  const version = await run(claude.cmd, [...claude.pre, '--version']).catch((e) => ({ code: -1, stdout: '', stderr: e.message }));
  const cliVersion = (version.stdout || version.stderr).trim();
  console.log(`Claude Code CLI: ${cliVersion || 'not found'}`);
  if (version.code !== 0) return { ok: false, kind: 'failed', error: `Claude Code CLI not available: ${cliVersion}`, cliVersion };

  const args = [
    ...claude.pre,
    '-p',
    '--model', model,
    '--output-format', 'json',
    '--json-schema', readText(SCHEMA_FILE),
    '--system-prompt', readText(SYSTEM_PROMPT_FILE),
    '--tools', '',
    '--max-turns', '3',
    '--no-session-persistence',
    '--setting-sources', '',
    '--strict-mcp-config',
  ];
  const cwd = mkdtempSync(join(tmpdir(), 'meal-estimate-'));
  try {
    const r = await run(claude.cmd, args, { input: userMessage, cwd });
    let result = null;
    try {
      result = JSON.parse(r.stdout);
    } catch {
      // not JSON: fall through with the raw text
    }
    const text = result ? String(result.result ?? result.error ?? '') : `${r.stdout}\n${r.stderr}`;
    if (!result || result.is_error || r.code !== 0) {
      const msg = (text || r.stderr || `exit code ${r.code}`).trim().slice(0, 300);
      return { ok: false, kind: classifyError(`${msg} ${r.stderr}`), error: LIMIT_RE.test(msg) ? `Claude usage limit or overload: ${msg}` : `Claude error: ${msg}`, cliVersion };
    }
    if (!result.structured_output) {
      return { ok: false, kind: 'failed', error: 'Claude returned no structured output.', cliVersion };
    }
    return { ok: true, output: result.structured_output, cliVersion, usage: result.usage, cost: result.total_cost_usd };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

/** Estimate a list of requests. Never throws for Claude problems. */
export async function estimate({ requests, guide, entries, config, model, fake, todayDate, claude }) {
  const ids = requests.map((r) => r.id);
  const out = { model, cli_version: null, byId: {} };
  if (!requests.length) return out;
  const userMessage = buildUserMessage({ guide, entries, config, requests, todayDate });
  let res;
  if (fake) res = { ok: true, output: fakeEstimates(requests), cliVersion: 'fake' };
  else res = await callClaude(userMessage, { model, claude });
  out.cli_version = res.cliVersion || null;
  if (!res.ok) {
    for (const id of ids) out.byId[id] = { ok: false, error: res.error, kind: res.kind };
    return out;
  }
  const v = validateEstimates(res.output, ids);
  for (const id of ids) out.byId[id] = v.byId[id].ok ? v.byId[id] : { ok: false, error: `Estimate rejected: ${v.byId[id].error}`, kind: 'failed' };
  if (v.extra.length) console.log(`Ignored estimates for unknown ids: ${v.extra.join(', ')}`);
  out.raw = res.output;
  return out;
}

export async function main() {
  const opts = options();
  const model = process.env.CLAUDE_MODEL || 'haiku';
  const fake = process.env.ESTIMATOR_FAKE === '1';
  const data = loadData(opts.data);
  const todayDate = today(data.config.timezone);
  let requests;
  if (opts.args.meals) requests = readJson(opts.args.meals);
  else requests = readJson(opts.planFile, { requests: [] }).requests;

  let result;
  try {
    result = await estimate({ requests, ...data, model, fake, todayDate });
  } catch (e) {
    // Never crash the job over an estimate: record the failure for every meal.
    console.error(e.stack || e.message);
    result = { model, cli_version: null, byId: Object.fromEntries(requests.map((r) => [r.id, { ok: false, kind: 'failed', error: `Estimator error: ${e.message}` }])) };
  }
  const outFile = opts.args.out || opts.estimatesFile;
  writeJson(outFile, result);
  const ok = Object.values(result.byId).filter((x) => x.ok).length;
  console.log(`Estimated ${ok}/${requests.length} meal(s) with ${fake ? 'the fake estimator' : model}; wrote ${outFile}`);
  for (const [id, r] of Object.entries(result.byId)) {
    console.log(r.ok ? `  ${id}: ${r.estimate.kcal} kcal, ${r.estimate.protein_g} g (${r.estimate.confidence})` : `  ${id}: FAILED (${r.kind}) ${r.error}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    // A crash here would skip Apply; record nothing and let Apply mark the meals as failed.
    console.error(e.stack || e.message);
    process.exit(1);
  });
}

