import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useState } from 'react';

import { api } from '../services/api';
import { SectionCard } from './SectionCard';

/** Temporary: clears the app once and loads a sample fruit shop. Shown only to the login that stays. */
export function SampleResetSection() {
  const [confirm, setConfirm] = useState('');
  // Everyone else gets a refusal from the server, and then nothing is shown.
  const preview = useQuery({ queryKey: ['sample-reset'], queryFn: api.getSampleReset, retry: false });
  const reset = useMutation({
    mutationFn: () => api.runSampleReset(confirm),
    // Every page may hold old data, so load the app afresh.
    onSuccess: () => window.setTimeout(() => window.location.assign('/'), 4000),
  });

  if (!preview.data || (preview.data.already_done && !reset.isSuccess)) return null;
  const { kept_login, removed_logins, company_name, bills, customers, products } = preview.data;
  const error = reset.error as { response?: { data?: { detail?: string } } } | null;

  return (
    <SectionCard title="Clear all data and load the fruit shop sample" description="This works once.">
      {reset.isSuccess ? (
        <p role="status" className="text-sm font-semibold text-emerald-700">
          Done. {reset.data.copied_rows} old rows were copied aside and the fruit shop is loaded. Reloading the app…
        </p>
      ) : (
        <div className="space-y-4 text-sm text-graphite">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Removed: {bills} bills, {customers} customers, {products} products, and everything else, including
              settings and any Google Drive connection.
            </li>
            <li>Logins removed: {removed_logins.length ? removed_logins.join(', ') : 'none'}.</li>
            <li>Kept: your login {kept_login} as owner, and the company details of {company_name || 'nobody (none are filled in)'}.</li>
            <li>A full copy of the old data stays in the database.</li>
          </ul>
          <label className="block font-semibold">
            Type RESET to confirm
            <input
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              autoComplete="off"
              className="mt-1 block w-48 rounded-lg border border-steel/60 bg-[var(--panel-bg)] px-3 py-2"
            />
          </label>
          <button
            type="button"
            disabled={confirm !== 'RESET' || reset.isPending}
            onClick={() => reset.mutate()}
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
          >
            {reset.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <AlertTriangle className="h-4 w-4" />}
            {reset.isPending ? 'Clearing…' : 'Clear all data'}
          </button>
          {reset.isError ? (
            <p role="alert" className="font-semibold text-rose-700">
              {error?.response?.data?.detail || 'No answer from the server. Refresh the page before you try again.'}
            </p>
          ) : null}
        </div>
      )}
    </SectionCard>
  );
}
