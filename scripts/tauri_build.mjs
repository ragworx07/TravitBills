import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { ensureTauriIcons } from './ensure_tauri_icons.mjs';
import { githubReleaseConfig, repoRoot } from './github_release_config.mjs';

// --no-updater builds an unsigned installer without the in-app update feed.
const args = process.argv.slice(2);
const noUpdater = args.includes('--no-updater');
const tauriArgs = args.filter((arg) => arg !== '--no-updater');

const env = { ...process.env };
let overlay;
if (noUpdater) {
  overlay = { bundle: { createUpdaterArtifacts: false } };
  console.log('Updater disabled for this build.');
} else {
  const { endpoint, repo } = githubReleaseConfig();
  overlay = { plugins: { updater: { endpoints: [endpoint] } } };
  env.UPDATE_GITHUB_REPO = repo;
  console.log(`Updater endpoint: ${endpoint}`);
}

ensureTauriIcons();

// Passed as a file because cmd.exe strips the quotes from inline JSON on Windows.
const overlayDir = mkdtempSync(join(tmpdir(), 'tauri-config-'));
const overlayPath = join(overlayDir, 'overlay.json');
writeFileSync(overlayPath, JSON.stringify(overlay));

const windows = process.platform === 'win32';
let result;
try {
  result = spawnSync(
    'npx',
    ['@tauri-apps/cli', 'build', '--config', windows ? `"${overlayPath}"` : overlayPath, ...tauriArgs],
    { cwd: resolve(repoRoot, 'frontend'), stdio: 'inherit', shell: windows, env },
  );
} finally {
  rmSync(overlayDir, { recursive: true, force: true });
}

process.exit(result.status ?? 1);
