#!/usr/bin/env node
// Writes the GitHub Actions APP_ENV_FILE secret to the root .env used by the desktop build.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { repoRoot } from './github_release_config.mjs';

const contents = process.env.APP_ENV_FILE;
if (!contents || !contents.trim()) {
  throw new Error('Add the repository secret APP_ENV_FILE with the full root .env contents.');
}

const repo = process.env.GITHUB_REPOSITORY || process.env.UPDATE_GITHUB_REPO;
if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
  throw new Error('GITHUB_REPOSITORY must be set to owner/name.');
}

const lines = contents.replace(/^\uFEFF/, '').split(/\r?\n/);
const kept = lines.filter((line) => !/^\s*UPDATE_GITHUB_(REPO|TAG_PREFIX)\s*=/.test(line) && !/^\s*UPDATE_MANIFEST_NAME\s*=/.test(line));
if (kept.length && kept[kept.length - 1] !== '') kept.push('');
kept.push(`UPDATE_GITHUB_REPO=${repo}`);
kept.push('UPDATE_GITHUB_TAG_PREFIX=v');
kept.push('UPDATE_MANIFEST_NAME=latest.json');
kept.push('');

writeFileSync(resolve(repoRoot, '.env'), kept.join('\n'));
process.stdout.write(`Wrote .env for updater repository ${repo}.\n`);
