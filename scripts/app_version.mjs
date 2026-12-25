#!/usr/bin/env node
// Reads or writes the desktop app version in every file the updater compares.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const files = {
  tauri: resolve(repoRoot, 'frontend/src-tauri/tauri.conf.json'),
  cargo: resolve(repoRoot, 'frontend/src-tauri/Cargo.toml'),
  cargoLock: resolve(repoRoot, 'frontend/src-tauri/Cargo.lock'),
  pkg: resolve(repoRoot, 'frontend/package.json'),
  pkgLock: resolve(repoRoot, 'frontend/package-lock.json'),
  appVersion: resolve(repoRoot, 'frontend/src/appVersion.ts'),
};

export function parseSemver(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version).replace(/^v/, ''));
  if (!match) {
    throw new Error(`Version must be MAJOR.MINOR.PATCH, got ${version}`);
  }
  return match.slice(1).map(Number);
}

export function compareSemver(left, right) {
  const a = parseSemver(left);
  const b = parseSemver(right);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] > b[index]) return 1;
    if (a[index] < b[index]) return -1;
  }
  return 0;
}

export function bumpPatch(version) {
  const [major, minor, patch] = parseSemver(version);
  return `${major}.${minor}.${patch + 1}`;
}

export function readAppVersion() {
  const conf = JSON.parse(readFileSync(files.tauri, 'utf8'));
  parseSemver(conf.version);
  return String(conf.version);
}

function replaceFirstJsonVersion(path, version) {
  const text = readFileSync(path, 'utf8');
  const next = text.replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`);
  if (next === text) {
    throw new Error(`Unable to update the version in ${path}`);
  }
  writeFileSync(path, next);
}

export function writeAppVersion(version) {
  parseSemver(version);

  replaceFirstJsonVersion(files.tauri, version);

  const cargo = readFileSync(files.cargo, 'utf8').replace(/^version = "[^"]+"/m, `version = "${version}"`);
  writeFileSync(files.cargo, cargo);

  const cargoLock = readFileSync(files.cargoLock, 'utf8').replace(
    /(name = "kkr_erp_desktop"\nversion = ")[^"]+(")/,
    `$1${version}$2`,
  );
  writeFileSync(files.cargoLock, cargoLock);

  replaceFirstJsonVersion(files.pkg, version);

  const pkgLock = readFileSync(files.pkgLock, 'utf8')
    .replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`)
    .replace(/("packages"\s*:\s*\{\s*""\s*:\s*\{\s*"name"\s*:\s*"[^"]+"\s*,\s*"version"\s*:\s*")[^"]+(")/, `$1${version}$2`);
  writeFileSync(files.pkgLock, pkgLock);

  writeFileSync(files.appVersion, `export const APP_VERSION = '${version}';\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const command = process.argv[2] || '--print';
  if (command === '--print') {
    process.stdout.write(`${readAppVersion()}\n`);
  } else if (command === '--next-patch') {
    process.stdout.write(`${bumpPatch(readAppVersion())}\n`);
  } else if (command === '--set') {
    const version = process.argv[3];
    if (!version) throw new Error('Missing version for --set');
    writeAppVersion(version);
    process.stdout.write(`${version}\n`);
  } else {
    throw new Error('Usage: node scripts/app_version.mjs [--print|--next-patch|--set X.Y.Z]');
  }
}
