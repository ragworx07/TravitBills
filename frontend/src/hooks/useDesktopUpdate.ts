import { getVersion } from '@tauri-apps/api/app';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { useEffect, useState } from 'react';

export type DesktopUpdatePhase = 'idle' | 'checking' | 'available' | 'current' | 'unpublished' | 'error';

export type DesktopUpdateState = {
  desktop: boolean;
  currentVersion: string;
  phase: DesktopUpdatePhase;
  version: string;
  notes: string;
  error: string;
};

type Listener = (state: DesktopUpdateState) => void;

function isTauriRuntime() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const listeners = new Set<Listener>();
let pendingUpdate: Update | null = null;
let inFlight: Promise<void> | null = null;
let didAutoCheck = false;
let state: DesktopUpdateState = {
  desktop: isTauriRuntime(),
  currentVersion: '1.0.0',
  phase: 'idle',
  version: '',
  notes: '',
  error: '',
};

function publish(next: DesktopUpdateState) {
  state = next;
  listeners.forEach((listener) => listener(state));
}

function missingRelease(cause: unknown) {
  const message = cause instanceof Error ? cause.message : String(cause ?? '');
  return /404|not found|could not fetch a valid release/i.test(message);
}

export function getPendingDesktopUpdate() {
  return pendingUpdate;
}

export function checkDesktopUpdate() {
  if (inFlight) return inFlight;
  if (!isTauriRuntime()) {
    publish({ ...state, desktop: false, phase: 'idle', error: '' });
    return Promise.resolve();
  }

  inFlight = (async () => {
    publish({ ...state, desktop: true, phase: 'checking', error: '' });
    let currentVersion = state.currentVersion || '1.0.0';
    try {
      currentVersion = await getVersion().catch(() => currentVersion);
      const update = await check();
      if (!update) {
        pendingUpdate = null;
        publish({
          desktop: true,
          currentVersion,
          phase: 'current',
          version: '',
          notes: '',
          error: '',
        });
        return;
      }
      pendingUpdate = update;
      publish({
        desktop: true,
        currentVersion,
        phase: 'available',
        version: update.version,
        notes: update.body ?? '',
        error: '',
      });
    } catch (cause) {
      pendingUpdate = null;
      const message = cause instanceof Error ? cause.message : 'Unable to check for updates.';
      publish({
        desktop: true,
        currentVersion,
        phase: missingRelease(cause) ? 'unpublished' : 'error',
        version: '',
        notes: '',
        error: missingRelease(cause)
          ? 'No update has been published yet. A push to the main branch publishes the next version.'
          : message,
      });
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

export function useDesktopUpdate() {
  const [snapshot, setSnapshot] = useState(state);

  useEffect(() => {
    listeners.add(setSnapshot);
    setSnapshot(state);
    if (!didAutoCheck && isTauriRuntime()) {
      didAutoCheck = true;
      void checkDesktopUpdate();
    }
    return () => {
      listeners.delete(setSnapshot);
    };
  }, []);

  return snapshot;
}
