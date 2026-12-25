// Creates the icon files tauri.conf.json lists but git ignores. Existing icons are never replaced.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

import { repoRoot } from './github_release_config.mjs';

export function ensureTauriIcons() {
  const frontendDir = resolve(repoRoot, 'frontend');
  const tauriDir = resolve(frontendDir, 'src-tauri');
  const config = JSON.parse(readFileSync(resolve(tauriDir, 'tauri.conf.json'), 'utf8'));
  const missing = config.bundle.icon.filter((icon) => !existsSync(resolve(tauriDir, icon)));
  if (missing.length === 0) return;

  const outDir = mkdtempSync(join(tmpdir(), 'tauri-icons-'));
  try {
    const result = spawnSync(
      'npx',
      ['@tauri-apps/cli', 'icon', 'public/favicon.svg', '--output', `"${outDir}"`],
      { cwd: frontendDir, stdio: 'inherit', shell: true },
    );
    if (result.status !== 0) throw new Error('Could not generate the app icons.');
    for (const icon of missing) {
      copyFileSync(join(outDir, basename(icon)), resolve(tauriDir, icon));
    }
    console.log(`Generated icons: ${missing.join(', ')}`);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}
