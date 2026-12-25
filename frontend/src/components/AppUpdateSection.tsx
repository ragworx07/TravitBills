import { check, type DownloadEvent } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { getVersion } from '@tauri-apps/api/app';
import { Download, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';

import { APP_VERSION } from '../appVersion';
import { SectionCard } from './SectionCard';

type UpdateStatus = 'idle' | 'checking' | 'available' | 'current' | 'downloading' | 'error';

type AvailableUpdate = {
  version: string;
  body?: string;
  downloadAndInstall?: (onEvent?: (event: DownloadEvent) => void) => Promise<void>;
};

function isTauriRuntime() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function updateRepo() {
  return String(import.meta.env.VITE_UPDATE_GITHUB_REPO || 'ragworx07/TravitBills');
}

function normalizeVersion(version: string) {
  return version.replace(/^v/, '');
}

function isNewerVersion(latest: string, current: string) {
  const next = normalizeVersion(latest).split('.').map((part) => Number(part) || 0);
  const installed = normalizeVersion(current).split('.').map((part) => Number(part) || 0);
  for (let index = 0; index < 3; index += 1) {
    if ((next[index] || 0) > (installed[index] || 0)) return true;
    if ((next[index] || 0) < (installed[index] || 0)) return false;
  }
  return false;
}

async function readGithubRelease() {
  const response = await fetch(`https://api.github.com/repos/${updateRepo()}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error('Unable to read the latest GitHub release.');
  }
  const payload = (await response.json()) as { tag_name?: string; body?: string; name?: string };
  const version = normalizeVersion(String(payload.tag_name || payload.name || ''));
  if (!version) return null;
  return { version, body: payload.body || '' };
}

export function AppUpdateSection() {
  const desktop = isTauriRuntime();
  const [currentVersion, setCurrentVersion] = useState(APP_VERSION);
  const [status, setStatus] = useState<UpdateStatus>('idle');
  const [available, setAvailable] = useState<AvailableUpdate | null>(null);
  const [progress, setProgress] = useState<string>('');
  const [error, setError] = useState('');

  async function checkForUpdate(installedVersion = currentVersion) {
    setError('');
    setStatus('checking');
    setAvailable(null);
    try {
      if (desktop) {
        const update = await check();
        if (!update) {
          setStatus('current');
          return;
        }
        setAvailable(update);
        setStatus('available');
        return;
      }

      const release = await readGithubRelease();
      if (!release || !isNewerVersion(release.version, installedVersion)) {
        setStatus(release ? 'current' : 'idle');
        if (!release) {
          setError('No GitHub release has been published yet.');
          setStatus('error');
        }
        return;
      }
      setAvailable({ version: release.version, body: release.body });
      setStatus('available');
    } catch (cause) {
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Unable to check for updates.');
    }
  }

  useEffect(() => {
    let cancelled = false;

    async function load() {
      let installedVersion = APP_VERSION;
      if (desktop) {
        try {
          installedVersion = await getVersion();
        } catch {
          installedVersion = APP_VERSION;
        }
      }
      if (cancelled) return;
      setCurrentVersion(installedVersion);
      await checkForUpdate(installedVersion);
    }

    void load();
    return () => {
      cancelled = true;
    };
    // The Updates page should recommend a GitHub release as soon as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop]);

  async function installUpdate() {
    if (!available?.downloadAndInstall) return;
    setError('');
    setStatus('downloading');
    setProgress('Downloading the latest version…');
    try {
      let downloaded = 0;
      let total = 0;
      await available.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          total = event.data.contentLength ?? 0;
          setProgress(total > 0 ? 'Downloading 0%' : 'Downloading the latest version…');
        } else if (event.event === 'Progress') {
          downloaded += event.data.chunkLength;
          if (total > 0) {
            setProgress(`Downloading ${Math.min(100, Math.round((downloaded / total) * 100))}%`);
          }
        } else if (event.event === 'Finished') {
          setProgress('Installing and restarting…');
        }
      });
      await relaunch();
    } catch (cause) {
      setStatus('available');
      setError(cause instanceof Error ? cause.message : 'The update could not be installed.');
    }
  }

  return (
    <SectionCard title="App version">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-wider text-slate">Installed version</p>
            <p className="mt-1 font-display text-3xl text-graphite">{currentVersion}</p>
          </div>
          {status === 'checking' ? (
            <span className="rounded-full bg-steel/20 px-3 py-1 text-sm font-bold text-slate">Checking GitHub…</span>
          ) : null}
          {status === 'current' ? (
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-800">Up to date</span>
          ) : null}
          {status === 'available' && available ? (
            <span className="rounded-full bg-clay/10 px-3 py-1 text-sm font-bold text-clay">
              Update recommended: version {available.version}
            </span>
          ) : null}
        </div>

        {status === 'available' && available ? (
          <div className="rounded-2xl border border-clay/30 bg-clay/10 p-4">
            <p className="text-sm font-bold text-graphite">
              A newer version is on GitHub. Version {available.version} is ready to install.
            </p>
            {available.body ? (
              <p className="mt-2 whitespace-pre-wrap text-sm font-semibold text-slate">{available.body}</p>
            ) : null}
          </div>
        ) : null}

        {desktop ? (
          <p className="text-sm font-semibold text-slate">
            When main is updated on GitHub, this page checks the latest release and recommends the new version. The app
            restarts after the update finishes.
          </p>
        ) : (
          <p className="text-sm font-semibold text-slate">
            This page reads the latest GitHub release. Install the recommended version from the desktop app.
          </p>
        )}

        {progress && status === 'downloading' ? (
          <p className="text-sm font-bold text-graphite">{progress}</p>
        ) : null}
        {error ? <p className="text-sm font-bold text-rose-700">{error}</p> : null}

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void checkForUpdate()}
            disabled={status === 'checking' || status === 'downloading'}
            className="inline-flex items-center gap-2 rounded-xl border border-steel px-4 py-2 text-sm font-bold text-graphite transition hover:border-clay hover:text-clay disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RefreshCw className={`h-4 w-4 ${status === 'checking' ? 'animate-spin' : ''}`} />
            {status === 'checking' ? 'Checking…' : 'Check for updates'}
          </button>
          <button
            type="button"
            onClick={() => void installUpdate()}
            disabled={!desktop || !available?.downloadAndInstall || status === 'downloading'}
            className="inline-flex items-center gap-2 rounded-xl bg-clay px-4 py-2 text-sm font-bold text-[color:var(--on-accent)] transition disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-4 w-4" />
            {status === 'downloading' ? 'Updating…' : 'Update to latest'}
          </button>
        </div>
      </div>
    </SectionCard>
  );
}
