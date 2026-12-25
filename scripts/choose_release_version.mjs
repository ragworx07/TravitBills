#!/usr/bin/env node
// Picks the next desktop version for a GitHub main-branch release.
import {
  bumpPatch,
  compareSemver,
  readAppVersion,
  writeAppVersion,
} from './app_version.mjs';

async function latestPublishedVersion() {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) {
    throw new Error('GITHUB_REPOSITORY is required to choose a release version.');
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'travitbills-release',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers });
  if (response.status === 404) return '';
  if (!response.ok) {
    throw new Error(`Unable to read the latest GitHub release (${response.status}).`);
  }
  const payload = await response.json();
  return String(payload.tag_name || '').replace(/^v/, '');
}

const current = readAppVersion();
const published = await latestPublishedVersion();

let next = current;
if (published && compareSemver(current, published) <= 0) {
  next = bumpPatch(compareSemver(current, published) >= 0 ? current : published);
}

if (next !== current) {
  writeAppVersion(next);
}

process.stdout.write(`${JSON.stringify({ current, published, version: next, bumped: next !== current })}\n`);
