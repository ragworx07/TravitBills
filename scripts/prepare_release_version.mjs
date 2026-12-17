#!/usr/bin/env node
// Writes one release version into the files the desktop build reads.
// Used by the main-branch publish workflow. It does not create a git commit.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { repoRoot } from './github_release_config.mjs';

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || '')) {
  throw new Error('Usage: node scripts/prepare_release_version.mjs <major.minor.patch>');
}

function replaceFile(relativePath, pattern, replacement) {
  const path = resolve(repoRoot, relativePath);
  const original = readFileSync(path, 'utf8');
  const next = original.replace(pattern, replacement);
  if (next === original) {
    throw new Error(`Could not update the version in ${relativePath}`);
  }
  writeFileSync(path, next);
}

replaceFile('frontend/src-tauri/tauri.conf.json', /"version": "[^"]+"/, `"version": "${version}"`);
replaceFile('frontend/package.json', /"version": "[^"]+"/, `"version": "${version}"`);
replaceFile('frontend/src-tauri/Cargo.toml', /^version = "[^"]+"/m, `version = "${version}"`);
replaceFile(
  'frontend/src-tauri/Cargo.lock',
  /(name = "kkr_erp_desktop"\r?\nversion = )"[^"]+"/,
  `$1"${version}"`,
);

console.log(`Release version set to ${version}`);
