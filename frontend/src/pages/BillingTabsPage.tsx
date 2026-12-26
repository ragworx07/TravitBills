import { ClipboardList, FileText, Plus, Receipt, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { REFRESH_EVENT } from '../components/RefreshButton';
import { useNotify } from '../contexts/NotificationContext';
import { clearTabDraft, GeneralBillingPage, type BillingTabSummary } from './GeneralBillingPage';

/**
 * Several invoices open at once, like browser tabs. Every tab stays mounted (hidden when not in
 * front), so switching is instant and nothing typed is lost; drafts also survive a page refresh.
 */

const TABS_KEY = 'travitbills.billingTabs';
const MAX_TABS = 10;

interface TabsState {
  ids: string[];
  active: string;
}

const newId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function freshState(): TabsState {
  const id = newId();
  return { ids: [id], active: id };
}

function readTabs(): TabsState {
  try {
    const raw = window.localStorage.getItem(TABS_KEY);
    const parsed = raw ? (JSON.parse(raw) as TabsState) : null;
    if (parsed && Array.isArray(parsed.ids) && parsed.ids.length) {
      return {
        ids: parsed.ids.slice(0, MAX_TABS),
        active: parsed.ids.includes(parsed.active) ? parsed.active : parsed.ids[0],
      };
    }
  } catch {
    /* fall through to a fresh tab */
  }
  return freshState();
}

const money = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function BillingTabsPage() {
  const [tabs, setTabs] = useState<TabsState>(readTabs);
  const [summaries, setSummaries] = useState<Record<string, BillingTabSummary>>({});
  const [numberEpoch, setNumberEpoch] = useState(0);
  const [searchParams, setSearchParams] = useSearchParams();
  const notify = useNotify();
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    window.localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
  }, [tabs]);

  // The refresh icon also checks the next free invoice number.
  useEffect(() => {
    const onRefresh = () => setNumberEpoch((n) => n + 1);
    window.addEventListener(REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(REFRESH_EVENT, onRefresh);
  }, []);

  const addTab = useCallback(() => {
    setTabs((t) => {
      if (t.ids.length >= MAX_TABS) return t;
      const id = newId();
      return { ids: [...t.ids, id], active: id };
    });
  }, []);

  const selectTab = useCallback((id: string) => setTabs((t) => (t.ids.includes(id) ? { ...t, active: id } : t)), []);

  const closeTab = useCallback(
    (id: string) => {
      const s = summaries[id];
      if (s?.dirty && !window.confirm(`Close ${s.customer ? `the invoice for ${s.customer}` : 'this invoice'}? Anything not saved will be lost.`)) {
        return;
      }
      clearTabDraft(id);
      setSummaries(({ [id]: _gone, ...rest }) => rest);
      setTabs((t) => {
        const index = t.ids.indexOf(id);
        const ids = t.ids.filter((x) => x !== id);
        if (!ids.length) return freshState();
        const active = t.active === id ? ids[Math.min(index, ids.length - 1)] : t.active;
        return { ids, active };
      });
    },
    [summaries],
  );

  /* Alt+N new tab, Alt+W close tab, Alt+1..9 jump to a tab, Alt+[ / Alt+] previous / next. */
  const shortcuts = useRef({ addTab, closeTab, selectTab, tabs });
  shortcuts.current = { addTab, closeTab, selectTab, tabs };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const { addTab: add, closeTab: close, selectTab: select, tabs: t } = shortcuts.current;
      const key = e.key.toLowerCase();
      const index = t.ids.indexOf(t.active);
      let handled = true;
      if (key === 'n') add();
      else if (key === 'w') close(t.active);
      else if (/^[1-9]$/.test(e.key)) select(t.ids[Number(e.key) - 1] ?? t.ids[t.ids.length - 1]);
      else if (e.key === ']') select(t.ids[(index + 1) % t.ids.length]);
      else if (e.key === '[') select(t.ids[(index - 1 + t.ids.length) % t.ids.length]);
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* Keep the tab in front visible in the strip. */
  useEffect(() => {
    stripRef.current?.querySelector<HTMLElement>(`[data-tab="${tabs.active}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tabs.active]);

  const onSaved = useCallback(() => setNumberEpoch((n) => n + 1), []);
  const summaryHandlers = useRef<Record<string, (s: BillingTabSummary) => void>>({});
  const summaryFor = (id: string) => {
    if (!summaryHandlers.current[id]) {
      summaryHandlers.current[id] = (s: BillingTabSummary) => setSummaries((all) => ({ ...all, [id]: s }));
    }
    return summaryHandlers.current[id];
  };

  const full = tabs.ids.length >= MAX_TABS;

  /* Editing an invoice that is already open brings its tab forward instead of opening a second copy. */
  const editParam = Number(searchParams.get('edit')) || 0;
  const openEditTab = editParam ? tabs.ids.find((id) => summaries[id]?.editingBillId === editParam) : undefined;
  useEffect(() => {
    if (!openEditTab) return;
    selectTab(openEditTab);
    setSearchParams({}, { replace: true });
  }, [openEditTab, selectTab, setSearchParams]);

  const openFreshTab = useCallback(() => {
    if (full) notify.warning(`${MAX_TABS} invoices are already open. Close one to open this one.`);
    else addTab();
  }, [full, addTab, notify]);

  return (
    <div className="space-y-3">
      <div className="flex items-end gap-2 border-b border-[#DDE3EC]">
        <div ref={stripRef} role="tablist" aria-label="Open invoices" className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto overflow-y-hidden pt-0.5">
          {tabs.ids.map((id, i) => {
            const s = summaries[id];
            const selected = id === tabs.active;
            const Icon = s?.kind === 'quotation' ? ClipboardList : s?.kind === 'non_gst' ? Receipt : FileText;
            const name = s?.customer || `${s?.kind === 'quotation' ? 'Quotation' : 'Invoice'} ${i + 1}`;
            return (
              <div
                key={id}
                data-tab={id}
                className={`group relative -mb-px flex shrink-0 items-center rounded-t-[6px] border text-[12px] ${
                  selected
                    ? 'border-[#DDE3EC] border-b-white bg-white text-[#0F172A] shadow-[inset_0_2px_0_#0F2147]'
                    : 'border-transparent bg-[#EEF1F5] text-[#475569] hover:bg-[#E4E8EF]'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => selectTab(id)}
                  title={`${name}${s?.number ? ` · ${s.number}` : ''}${i < 9 ? ` (Alt+${i + 1})` : ''}`}
                  className="flex max-w-[230px] items-center gap-1.5 py-2 pl-3 pr-1 text-left"
                >
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${selected ? 'text-[#0F2147]' : 'text-[#94A3B8]'}`} />
                  <span className="truncate font-semibold">{name}</span>
                  {s && s.lines > 0 && <span className="shrink-0 tabular-nums text-[11px] text-[#64748B]">{money(s.total)}</span>}
                  {s?.dirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D97706]" aria-label="Not saved yet" />}
                </button>
                <button
                  type="button"
                  onClick={() => closeTab(id)}
                  aria-label={`Close ${name}`}
                  title="Close tab (Alt+W)"
                  className="mr-1.5 rounded p-0.5 text-[#94A3B8] hover:bg-[#E2E8F0] hover:text-[#0F172A]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={addTab}
            disabled={full}
            title={full ? `Up to ${MAX_TABS} invoices can be open` : 'New invoice tab (Alt+N)'}
            aria-label="New invoice tab"
            className="mb-1 ml-0.5 inline-flex h-7 shrink-0 items-center gap-1 rounded-[4px] px-2 text-[12px] font-semibold text-[#0F2147] hover:bg-[#EEF0F5] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="h-4 w-4" /> New
          </button>
        </div>
        <p className="mb-2 hidden shrink-0 text-[11px] text-[#94A3B8] xl:block">Alt+N new · Alt+1–9 switch · Alt+W close</p>
      </div>

      {tabs.ids.map((id) => (
        <div key={id} role="tabpanel" hidden={id !== tabs.active}>
          <GeneralBillingPage
            tabId={id}
            active={id === tabs.active}
            numberEpoch={numberEpoch}
            onSaved={onSaved}
            onSummary={summaryFor(id)}
            onNeedFreshTab={openFreshTab}
          />
        </div>
      ))}
    </div>
  );
}
