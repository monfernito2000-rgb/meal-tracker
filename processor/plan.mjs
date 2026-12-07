#!/usr/bin/env node
// Step 1: list open `meal` issues, parse their commands, decide what to do.
//
//   node tool/processor/plan.mjs [--data <meal-data dir>] [--temp <dir>] [--repo owner/meal-data]
//
// Writes meal-plan.json to the temp dir and sets outputs has_work / needs_claude.

import { pathToFileURL } from 'node:url';
import { parseIssue } from '../core/commands.mjs';
import { estimateRequests } from '../core/apply.mjs';
import { githubClient } from './lib/gh.mjs';
import { options, loadData, writeJson, setOutput } from './lib/data.mjs';

/** Pure planning step. */
export function makePlan(issues, { entries, config }) {
  const items = [...issues]
    .sort((a, b) => a.number - b.number)
    .map((issue) => {
      const r = parseIssue(issue, config);
      return {
        issue: issue.number,
        title: issue.title,
        labels: issue.labels || [],
        ...(r.ok ? { command: r.command, fallback: !!r.fallback } : { error: r.error }),
      };
    });
  const requests = estimateRequests(entries, config, items);
  return { items, requests, has_work: items.length > 0, needs_claude: requests.length > 0 };
}

export async function main({ gh, opts } = {}) {
  opts ||= options();
  if (!gh) {
    if (!opts.repo) throw new Error('Set --repo owner/name or GITHUB_REPOSITORY');
    gh = githubClient(opts.repo);
  }
  const data = loadData(opts.data);
  const issues = await gh.listOpenMealIssues();
  const plan = { generated_at: new Date().toISOString(), repo: opts.repo, ...makePlan(issues, data) };
  writeJson(opts.planFile, plan);
  console.log(`${plan.items.length} open command(s), ${plan.requests.length} meal(s) to estimate`);
  for (const it of plan.items) console.log(`  #${it.issue} ${it.command ? it.command.type : 'INVALID'}${it.fallback ? ' (plain text)' : ''}`);
  setOutput('has_work', plan.has_work);
  setOutput('needs_claude', plan.needs_claude);
  return plan;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.stack || e.message);
    process.exit(1);
  });
}
