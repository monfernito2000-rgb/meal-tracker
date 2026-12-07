#!/usr/bin/env node
// Step 3: apply the plan (+ estimates), write data, commit, push, then report
// on each issue (comment, labels, close).
//
//   node tool/processor/apply.mjs [--data <meal-data dir>] [--temp <dir>] [--repo owner/meal-data] [--no-push]
//
// The job goes red only on real bugs; Claude failures are recorded on issues.

import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyCommands } from '../core/apply.mjs';
import { today } from '../core/weeks.mjs';
import { renderReadme, estimateComment } from '../core/report.mjs';
import { githubClient, run } from './lib/gh.mjs';
import { options, loadData, writeData, readJson } from './lib/data.mjs';

export const BOT = { name: 'github-actions[bot]', email: '41898282+github-actions[bot]@users.noreply.github.com' };
const STATUS_MARK = (status, reason) => `<!-- meal-status ${status} ${createHash('sha1').update(reason || '').digest('hex').slice(0, 10)} -->`;
const FAIL_LABELS = ['estimate-failed', 'claude-auth'];
export const AUTH_HELP = 'Claude token invalid or expired: run `claude setup-token` and update the `CLAUDE_CODE_OAUTH_TOKEN` secret.';

/** Pure: compute new data and a summary for the commit message. */
export function compute(data, plan, estimates, now = new Date().toISOString()) {
  const commands = plan.items.map((it) => (it.command ? { issue: it.issue, command: it.command } : { issue: it.issue, error: it.error }));
  const r = applyCommands(data.entries, data.config, commands, estimates?.byId || {}, { now, model: estimates?.model || null, optimistic: false });
  return r;
}

export function commitMessage(plan, results) {
  const byType = (type, status = 'logged') => results.filter((r) => r.status === status && !r.already && plan.items.find((i) => i.issue === r.issue)?.command?.type === type).length;
  const parts = [];
  const logged = byType('log');
  const updated = byType('update');
  const deleted = byType('delete');
  const config = byType('config');
  if (logged) parts.push(`+${logged} logged`);
  if (updated) parts.push(`${updated} edited`);
  if (deleted) parts.push(`${deleted} deleted`);
  if (config) parts.push('settings');
  return `meals: ${parts.join(', ') || 'update summary'}`;
}

async function git(cwd, args) {
  const r = await run('git', ['-c', `user.name=${BOT.name}`, '-c', `user.email=${BOT.email}`, ...args], { cwd });
  if (r.code !== 0) {
    const e = new Error(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`);
    e.result = r;
    throw e;
  }
  return r.stdout.trim();
}

/** Write files, commit and push with retries. Returns true when something was committed. */
export async function persist(opts, plan, estimates, { push = true, now } = {}) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const data = loadData(opts.data);
    const r = compute(data, plan, estimates, now);
    const paths = writeData(opts.data, data.entries, r.entries, data.config, r.config);
    const readme = renderReadme(r.entries, r.config, today(r.config.timezone));
    writeFileSync(join(opts.data, 'README.md'), readme);
    paths.push('README.md');

    if (!push) return { results: r.results, committed: false };
    await git(opts.data, ['add', '--all', '--', 'data', 'config.json', 'README.md']);
    const staged = await run('git', ['diff', '--cached', '--quiet'], { cwd: opts.data });
    if (staged.code === 0) return { results: r.results, committed: false }; // nothing changed (e.g. only failures)
    await git(opts.data, ['commit', '-m', commitMessage(plan, r.results)]);
    const p = await run('git', ['push'], { cwd: opts.data });
    if (p.code === 0) return { results: r.results, committed: true };
    console.log(`Push failed (attempt ${attempt}): ${p.stderr.trim()}`);
    // Someone else pushed: start again from the remote state.
    await git(opts.data, ['fetch', 'origin']);
    const branch = await git(opts.data, ['rev-parse', '--abbrev-ref', 'HEAD']);
    await git(opts.data, ['reset', '--hard', `origin/${branch}`]);
    await new Promise((res) => setTimeout(res, 2000 * attempt));
  }
  throw new Error('Could not push after 4 attempts');
}

/** Report on each issue after a successful push. */
export async function report(gh, plan, results) {
  const labelsOf = new Map(plan.items.map((i) => [i.issue, i.labels || []]));
  const errors = [];
  for (const r of results) {
    const labels = labelsOf.get(r.issue) || [];
    try {
      switch (r.status) {
        case 'logged':
        case 'cancelled':
          if (r.estimate) await gh.comment(r.issue, estimateComment(r.estimate));
          for (const l of FAIL_LABELS) if (labels.includes(l)) await gh.removeLabel(r.issue, l);
          await gh.addLabels(r.issue, ['logged']);
          await gh.close(r.issue, 'completed');
          break;
        case 'duplicate':
          await gh.addLabels(r.issue, ['duplicate']);
          await gh.close(r.issue, 'duplicate');
          break;
        case 'invalid':
          await commentOnce(gh, r.issue, 'invalid', `Rejected: ${r.message}`);
          await gh.addLabels(r.issue, ['invalid']);
          await gh.close(r.issue, 'not_planned');
          break;
        case 'estimate-failed':
        case 'claude-auth': {
          const reason = r.status === 'claude-auth' ? AUTH_HELP : `Estimate failed, will retry on the next run: ${r.message}`;
          await commentOnce(gh, r.issue, r.status, reason);
          const other = FAIL_LABELS.find((l) => l !== r.status);
          if (labels.includes(other)) await gh.removeLabel(r.issue, other);
          if (!labels.includes(r.status)) await gh.addLabels(r.issue, [r.status]);
          break;
        }
        case 'waiting':
          break;
        default:
          throw new Error(`Unexpected status ${r.status}`);
      }
    } catch (e) {
      errors.push(`#${r.issue}: ${e.message}`);
    }
  }
  return errors;
}

/** Add an explanatory comment unless the latest status comment already says the same thing. */
export async function commentOnce(gh, issue, status, text) {
  const mark = STATUS_MARK(status, text);
  const comments = await gh.listComments(issue);
  const last = [...comments].reverse().find((c) => c.body.includes('<!-- meal-status '));
  if (last && last.body.includes(mark)) return false;
  await gh.comment(issue, `${text}\n\n${mark}`);
  return true;
}

export async function main({ gh, opts } = {}) {
  opts ||= options();
  const plan = readJson(opts.planFile);
  if (!plan) throw new Error(`No plan at ${opts.planFile}: run plan.mjs first`);
  const estimates = readJson(opts.estimatesFile, null);
  const push = !opts.args['no-push'];
  if (!gh && push) gh = githubClient(opts.repo || plan.repo);

  const { results, committed } = await persist(opts, plan, estimates, { push });
  const counts = results.reduce((m, r) => ((m[r.status] = (m[r.status] || 0) + 1), m), {});
  console.log(`${committed ? 'Committed and pushed' : 'Nothing to commit'}; results: ${JSON.stringify(counts)}`);
  if (!push) {
    for (const r of results) console.log(`  #${r.issue} ${r.status}${r.message ? `: ${r.message}` : ''}`);
    return { results, committed };
  }
  const errors = await report(gh, plan, results);
  if (errors.length) {
    // Data is safe (pushed); the next run will re-close these issues as already logged.
    throw new Error(`Some issues could not be updated:\n${errors.join('\n')}`);
  }
  return { results, committed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.stack || e.message);
    process.exit(1);
  });
}
