#!/usr/bin/env node
// Version published for a main-branch desktop update.
// major.minor come from tauri.conf.json. The patch is the commit count, so
// each new commit on main is a newer version than the previous release.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { repoRoot } from './github_release_config.mjs';

const conf = JSON.parse(readFileSync(resolve(repoRoot, 'frontend/src-tauri/tauri.conf.json'), 'utf8'));
const declared = String(conf.version || '');
const match = declared.match(/^(\d+)\.(\d+)\.(\d+)$/);
if (!match) {
  throw new Error(`App version in tauri.conf.json must be major.minor.patch. Found "${declared}".`);
}

const counted = spawnSync('git', ['rev-list', '--count', 'HEAD'], {
  cwd: repoRoot,
  encoding: 'utf8',
});
if (counted.status !== 0) {
  throw new Error(counted.stderr || 'git rev-list --count HEAD failed');
}
const commitCount = Number(counted.stdout.trim());
if (!Number.isInteger(commitCount) || commitCount < 1) {
  throw new Error('Could not count commits on HEAD.');
}

process.stdout.write(`${match[1]}.${match[2]}.${commitCount}\n`);
