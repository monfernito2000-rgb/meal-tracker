// Reading and writing the meal-data checkout, and shared CLI plumbing.

import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, appendFileSync, unlinkSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonl, normalizeConfig, changedYearFiles } from '../../core/apply.mjs';

export const TOOL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Parse --key value / --flag arguments. */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
    else out[k] = true;
  }
  return out;
}

/** Common options: data dir (meal-data checkout), temp dir, repo. */
export function options(args = parseArgs()) {
  const data = resolve(args.data || process.env.MEAL_DATA_DIR || process.cwd());
  const temp = resolve(args.temp || process.env.RUNNER_TEMP || join(data, '.meal-tmp'));
  mkdirSync(temp, { recursive: true });
  return {
    data,
    temp,
    repo: args.repo || process.env.GITHUB_REPOSITORY || null,
    planFile: join(temp, 'meal-plan.json'),
    estimatesFile: join(temp, 'meal-estimates.json'),
    args,
  };
}

export function loadData(dir) {
  const dataDir = join(dir, 'data');
  const entries = [];
  const errors = [];
  if (existsSync(dataDir)) {
    for (const f of readdirSync(dataDir).filter((f) => /^meals-\d{4}\.jsonl$/.test(f)).sort()) {
      const r = parseJsonl(readFileSync(join(dataDir, f), 'utf8'));
      entries.push(...r.entries);
      errors.push(...r.errors.map((e) => ({ file: f, ...e })));
    }
  }
  if (errors.length) throw new Error(`Unreadable lines in data files: ${JSON.stringify(errors)}`);
  const cfgPath = join(dir, 'config.json');
  const config = normalizeConfig(existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, 'utf8')) : null);
  const guidePath = join(dir, 'estimation-guide.md');
  const guide = existsSync(guidePath) ? readFileSync(guidePath, 'utf8') : '';
  return { entries, config, guide };
}

/** Write changed year files (deleting empty ones) and config. Returns relative paths written. */
export function writeData(dir, before, after, configBefore, configAfter) {
  const written = [];
  const files = changedYearFiles(before, after);
  mkdirSync(join(dir, 'data'), { recursive: true });
  for (const [year, text] of Object.entries(files)) {
    const rel = `data/meals-${year}.jsonl`;
    const p = join(dir, rel);
    if (text === '') {
      if (existsSync(p)) unlinkSync(p);
    } else writeFileSync(p, text);
    written.push(rel);
  }
  const a = JSON.stringify(configBefore, null, 2);
  const b = JSON.stringify(configAfter, null, 2);
  if (a !== b || !existsSync(join(dir, 'config.json'))) {
    writeFileSync(join(dir, 'config.json'), b + '\n');
    written.push('config.json');
  }
  return written;
}

export function readJson(p, fallback) {
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback;
}

export function writeJson(p, v) {
  writeFileSync(p, JSON.stringify(v, null, 2) + '\n');
}

/** Set a GitHub Actions step output (no-op outside Actions). */
export function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  console.log(`output ${name}=${value}`);
}

export function readText(p) {
  return readFileSync(p, 'utf8');
}
