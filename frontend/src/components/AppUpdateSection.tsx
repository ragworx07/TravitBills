import type { DownloadEvent } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { Download, RefreshCw } from 'lucide-react';
import { useState } from 'react';

import { checkDesktopUpdate, getPendingDesktopUpdate, useDesktopUpdate } from '../hooks/useDesktopUpdate';
import { SectionCard } from './SectionCard';

export function AppUpdateSection() {
  const update = useDesktopUpdate();
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState('');
  const [installError, setInstallError] = useState('');

  async function installUpdate() {
    const pending = getPendingDesktopUpdate();
    if (!pending) return;
    setInstallError('');
    setInstalling(true);
    setProgress('Downloading the latest version…');
    try {
      let downloaded = 0;
      let total = 0;
      await pending.downloadAndInstall((event: DownloadEvent) => {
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
      setInstalling(false);
      setInstallError(cause instanceof Error ? cause.message : 'The update could not be installed.');
    }
  }

  const busy = update.phase === 'checking' || installing;
  const statusText = installError
    ? installError
    : installing
      ? progress
      : update.phase === 'checking'
        ? 'Checking GitHub for a newer release…'
        : update.phase === 'current'
          ? 'This install is the latest published version.'
          : update.phase === 'available'
            ? `Version ${update.version} is ready to install. The app restarts when the update finishes.`
            : update.error;

  return (
    <SectionCard title="App version">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-wider text-slate">Installed version</p>
            <p className="mt-1 font-display text-3xl text-graphite">{update.currentVersion}</p>
          </div>
          {update.phase === 'current' ? (
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-800">Up to date</span>
          ) : null}
          {update.phase === 'available' ? (
            <span className="rounded-full bg-clay/10 px-3 py-1 text-sm font-bold text-clay">
              Version {update.version} is available
            </span>
          ) : null}
          {update.phase === 'checking' ? (
            <span className="rounded-full bg-slate/10 px-3 py-1 text-sm font-bold text-slate">Checking…</span>
          ) : null}
        </div>

        {update.notes ? (
          <p className="whitespace-pre-wrap text-sm font-semibold text-slate">{update.notes}</p>
        ) : null}

        {update.desktop ? (
          <p className="text-sm font-semibold text-slate">
            A push to the main branch builds the next desktop release. This page checks that release when it opens and installs it from here.
          </p>
        ) : (
          <p className="text-sm font-semibold text-slate">
            Version updates run inside the installed desktop app. This browser preview can show the current version only.
          </p>
        )}

        {statusText ? (
          <p className={`text-sm font-bold ${installError || update.phase === 'error' ? 'text-rose-700' : 'text-graphite'}`}>
            {statusText}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              setInstallError('');
              void checkDesktopUpdate();
            }}
            disabled={!update.desktop || busy}
            className="inline-flex items-center gap-2 rounded-xl border border-steel px-4 py-2 text-sm font-bold text-graphite transition hover:border-clay hover:text-clay disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RefreshCw className={`h-4 w-4 ${update.phase === 'checking' ? 'animate-spin' : ''}`} />
            {update.phase === 'checking' ? 'Checking…' : 'Check for updates'}
          </button>
          <button
            type="button"
            onClick={installUpdate}
            disabled={!update.desktop || update.phase !== 'available' || installing}
            className="inline-flex items-center gap-2 rounded-xl bg-clay px-4 py-2 text-sm font-bold text-[color:var(--on-accent)] transition disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-4 w-4" />
            {installing ? 'Updating…' : 'Update to latest'}
          </button>
        </div>
      </div>
    </SectionCard>
  );
}
