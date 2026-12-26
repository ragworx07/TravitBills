import { useQueryClient, type Query } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';

import { useNotify } from '../contexts/NotificationContext';
import { getApiErrorMessage } from '../utils/errors';

/** Sent when the refresh icon is pressed, for the few things that are not loaded through a query. */
export const REFRESH_EVENT = 'travitbills:refresh';

/** Loaded on every page and rarely changed; the company details also carry the logo and signature images. */
const SETTINGS_KEYS = new Set<unknown>(['org-settings', 'general-settings']);
const SETTINGS_FRESH_MS = 5 * 60_000;

/** Loads what the open page shows again. Nothing typed on the page is touched. */
export function RefreshButton() {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const onSettings = useLocation().pathname.startsWith('/settings');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    if (!navigator.onLine) {
      notify.warning('You are offline. Check your internet connection and try again.');
      return;
    }
    setBusy(true);
    window.dispatchEvent(new Event(REFRESH_EVENT));
    const now = Date.now();
    const picked = new Set(
      queryClient
        .getQueryCache()
        .findAll({ type: 'active' })
        .filter((q) => !SETTINGS_KEYS.has(q.queryKey[0]) || onSettings || now - q.state.dataUpdatedAt > SETTINGS_FRESH_MS),
    );
    try {
      // The short wait lets the icon be seen turning when the server answers at once.
      await Promise.all([
        queryClient.refetchQueries({ type: 'active', predicate: (q) => picked.has(q as Query) }),
        new Promise((done) => window.setTimeout(done, 400)),
      ]);
      const failed = [...picked].find((q) => q.state.status === 'error');
      if (failed) notify.error(getApiErrorMessage(failed.state.error, 'Could not refresh this page'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void refresh()}
      disabled={busy}
      className="flex h-9 w-9 items-center justify-center rounded-md text-white/80 hover:bg-white/10 disabled:cursor-default"
      title="Refresh this page"
      aria-label="Refresh this page"
      aria-busy={busy}
    >
      <RefreshCw className={`h-[17px] w-[17px] ${busy ? 'animate-spin' : ''}`} />
    </button>
  );
}
