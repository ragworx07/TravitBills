import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  NotebookPen,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Search,
  Settings,
  StickyNote,
  TrendingUp,
  Wallet,
  Truck,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';

import { SNB_NAME, SnbLogoPicture } from '../brand/SnbLogo';
import { AIGuideSpotlight } from '../components/ai/AIGuideSpotlight';
import { FloatingAIChatbot } from '../components/ai/FloatingAIChatbot';
import { RefreshButton } from '../components/RefreshButton';
import { AIChatSessionProvider } from '../contexts/AIChatSessionContext';
import { AIGuideProvider } from '../contexts/AIGuideContext';
import { useAuth } from '../contexts/AuthContext';
import { isSettingsItem, useRoleNavigation, type NavItem } from '../hooks/useRoleNavigation';
import { api } from '../services/api';
import { hasPermission, roleDisplayName } from '../utils/access';
import { isSafeRasterImageUri } from '../utils/sanitize';

const ITEM_ICONS: Record<string, typeof Settings> = {
  '/billing': FilePlus2,
  '/billing/quotations': ClipboardList,
  '/billing/challans': Truck,
  '/billing/letter-pad': NotebookPen,
  '/billing/all-bills': FileText,
  '/inventory': Warehouse,
  '/inventory/products': Package,
  '/inventory/customers': Users,
  '/inventory/suppliers': Truck,
  '/inventory/purchase-bills': ClipboardList,
  '/inventory/stock': BarChart3,
  '/finance': LayoutDashboard,
  '/finance/expenses': Wallet,
  '/finance/profit-loss': TrendingUp,
  '/finance/gst': IndianRupee,
  '/finance/analytics': Activity,
  '/finance/reports': FileSpreadsheet,
};

const NAV_SECTIONS: Array<{ title: string; key: NavItem['group'] }> = [
  { title: 'Transactions', key: 'BILLING' },
  { title: 'Inventory', key: 'INVENTORY' },
  { title: 'Reports & Finance', key: 'FINANCE' },
];

/** Keyboard shortcuts shown in the status bar while the sales invoice screen is open. */
const BILLING_SHORTCUTS: Array<[string, string]> = [
  ['F2', 'Customer'],
  ['F3', 'Item'],
  ['F4', 'Edit Qty'],
  ['F8', 'Hold'],
  ['F9', 'Save'],
  ['F10', 'Save & Print'],
  ['Esc', 'Cancel'],
];

function initials(name?: string | null, fallback = 'U') {
  const parts = String(name || fallback)
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return fallback;
  if (parts.length === 1) return parts[0].slice(0, 3).toUpperCase();
  return parts
    .slice(0, 3)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
}

/** "FY 2026-27" for the financial year that contains today. */
function financialYearLabel(startMonth = 4) {
  const now = new Date();
  const start = now.getMonth() + 1 >= startMonth ? now.getFullYear() : now.getFullYear() - 1;
  if (startMonth === 1) return `FY ${start}`;
  return `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function AppLayout() {
  const { user, logout } = useAuth();
  const items = useRoleNavigation();
  const location = useLocation();
  const navigate = useNavigate();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchBlurTimerRef = useRef<number | null>(null);
  const headerActionsRef = useRef<HTMLDivElement>(null);

  const { data: organization } = useQuery({
    queryKey: ['org-settings'],
    queryFn: api.getOrganizationSettings,
    staleTime: 5 * 60_000,
  });
  const { data: generalSettings } = useQuery({
    queryKey: ['general-settings'],
    queryFn: api.getGeneralSettings,
    staleTime: 5 * 60_000,
  });

  const canViewInventory = hasPermission(user?.role, 'tab_inventory');
  const { data: invDash } = useQuery({
    queryKey: ['inventory-dashboard'],
    queryFn: api.getInventoryDashboard,
    enabled: canViewInventory,
    staleTime: 60_000,
  });

  const alertItems = useMemo(() => {
    const out = (invDash?.out_of_stock_products || []).map((p) => ({
      id: `out-${p.id}`,
      label: `${p.name} is out of stock`,
      tone: 'rose' as const,
    }));
    const low = (invDash?.low_stock_products || []).map((p) => ({
      id: `low-${p.id}`,
      label: `${p.name} low (${p.current_stock} ${p.unit})`,
      tone: 'amber' as const,
    }));
    return [...out, ...low].slice(0, 8);
  }, [invDash]);

  const companyName = organization?.trade_name || organization?.company_name || SNB_NAME;
  const fyLabel = financialYearLabel(generalSettings?.financial_year_start_month || 4);
  const todayLabel = new Date().toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const onBillingScreen = location.pathname === '/billing';

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setSearchFocused(false);
        setNotifOpen(false);
        setProfileOpen(false);
        setMobileMenuOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (headerActionsRef.current && !headerActionsRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
      if (searchBlurTimerRef.current !== null) window.clearTimeout(searchBlurTimerRef.current);
    };
  }, []);

  useEffect(() => setMobileMenuOpen(false), [location.pathname]);

  const isNavItemActive = (path: string) => {
    if (path === '/billing' || path === '/inventory' || path === '/finance') return location.pathname === path;
    return location.pathname === path || location.pathname.startsWith(`${path}/`);
  };

  const quickSearchMatches = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return [];
    return items.filter((item) => item.label.toLowerCase().includes(q)).slice(0, 6);
  }, [globalQuery, items]);

  const canAskAi = hasPermission(user?.role, 'ai_query_use');

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = globalQuery.trim();
    if (!q) return;
    if (quickSearchMatches.length > 0 && (quickSearchMatches[0].label.toLowerCase() === q.toLowerCase() || !canAskAi)) {
      navigate(quickSearchMatches[0].path);
    } else if (canAskAi) {
      navigate(`/ai-search?q=${encodeURIComponent(q)}`);
    }
    setGlobalQuery('');
    setSearchFocused(false);
  }

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const activeItem = items.find((item) => {
      if (item.path === '/billing' || item.path === '/inventory' || item.path === '/finance') {
        return location.pathname === item.path;
      }
      return location.pathname === item.path || location.pathname.startsWith(`${item.path}/`);
    });
    if (activeItem) {
      setOpenSections((prev) => (prev[activeItem.group] ? prev : { ...prev, [activeItem.group]: true }));
    }
  }, [items, location.pathname]);

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // The first settings page this role may open; the rest are tabs on that screen.
  const settingsPath = items.find(isSettingsItem)?.path;

  const sidebar = (
    <nav className="app-sidebar flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto py-3">
        {NAV_SECTIONS.map(({ title, key }) => {
          const sectionItems = items.filter((i) => i.group === key);
          if (sectionItems.length === 0) return null;
          const isOpen = Boolean(openSections[key]);
          return (
            <div key={key} className="mb-3">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => toggleSection(key)}
                className="app-sidebar-group flex w-full items-center justify-between px-5 pb-1.5 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.12em] transition-colors"
              >
                <span>{title}</span>
                {isOpen ? (
                  <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                )}
              </button>
              {isOpen && sectionItems.map((item) => {
                const Icon = ITEM_ICONS[item.path] || Settings;
                const active = isNavItemActive(item.path);
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.path === '/billing' || item.path === '/inventory' || item.path === '/finance'}
                    className={clsx(
                      'app-sidebar-item relative flex items-center gap-3 px-5 py-[9px] text-[13px] transition-colors',
                      active && 'is-active font-semibold',
                    )}
                  >
                    <Icon className="app-sidebar-icon h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label === 'General Billing' ? 'Sales Invoice' : item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="app-sidebar-footer flex items-center gap-2 border-t px-3 py-2.5">
        <SidebarIconLink to="/notes" label="Notes & Reminders" icon={StickyNote} active={location.pathname === '/notes'} />
        {settingsPath && (
          <SidebarIconLink to={settingsPath} label="Settings" icon={Settings} active={location.pathname.startsWith('/settings')} />
        )}
      </div>
    </nav>
  );

  return (
    <AIGuideProvider>
    <AIChatSessionProvider>
    <div className="app-shell flex h-full min-h-0 w-full flex-col text-[#0F172A]">
      {/* ---------- Top bar ---------- */}
      <header className="app-chrome z-30 flex h-[68px] shrink-0 items-center gap-3 px-3 text-white sm:px-4">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="rounded-md p-2 text-white/80 hover:bg-white/10 lg:hidden"
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" />
        </button>

        <NavLink to="/" className="flex min-w-0 items-center gap-2.5 lg:w-[220px] lg:shrink-0">
          {isSafeRasterImageUri(organization?.logo_image) ? (
            <>
              <img
                src={organization?.logo_image || undefined}
                alt=""
                className="h-9 max-w-[88px] shrink-0 rounded-[4px] bg-white object-contain p-0.5"
              />
              <span className="min-w-0 truncate text-[12.5px] font-bold uppercase tracking-[0.04em]">{companyName}</span>
            </>
          ) : (
            <SnbLogoPicture className="h-[54px] w-auto rounded-md bg-white px-2 py-1" />
          )}
        </NavLink>

        <form onSubmit={handleSearchSubmit} data-ai-guide="global-search" className="relative hidden min-w-0 max-w-[480px] flex-1 md:block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/50" />
          <input
            ref={searchInputRef}
            id="global-erp-search"
            name="globalSearch"
            aria-label="Search pages or ask the AI assistant"
            type="text"
            value={globalQuery}
            onFocus={() => {
              if (searchBlurTimerRef.current !== null) window.clearTimeout(searchBlurTimerRef.current);
              setSearchFocused(true);
            }}
            onBlur={() => {
              searchBlurTimerRef.current = window.setTimeout(() => setSearchFocused(false), 180);
            }}
            onChange={(e) => setGlobalQuery(e.target.value)}
            placeholder="Search pages, invoices, customers (Ctrl+K)"
            className="h-9 w-full rounded-[4px] border border-white/15 bg-white/[0.08] pl-9 pr-3 text-[12.5px] text-white placeholder:text-white/45 focus:border-white/40 focus:bg-white/[0.12] focus:outline-none"
          />
          {searchFocused && globalQuery.trim() && (
            <div className="absolute left-0 right-0 top-full z-40 mt-1 rounded-[6px] border border-[#E2E8F0] bg-white p-1 text-[#0F172A] shadow-xl">
              {quickSearchMatches.map((m) => (
                <button
                  key={m.path}
                  type="button"
                  onMouseDown={() => {
                    navigate(m.path);
                    setGlobalQuery('');
                  }}
                  className="flex w-full items-center justify-between rounded px-3 py-2 text-left text-[12.5px] hover:bg-[#EEF0F5]"
                >
                  <span className="font-medium">{m.label}</span>
                  <span className="text-[11px] text-[#64748B]">{m.path}</span>
                </button>
              ))}
              {canAskAi && (
                <button
                  type="button"
                  onMouseDown={() => {
                    navigate(`/ai-search?q=${encodeURIComponent(globalQuery.trim())}`);
                    setGlobalQuery('');
                  }}
                  className="flex w-full items-center gap-2 rounded border-t border-[#F1F5F9] px-3 py-2 text-left text-[12px] font-semibold text-[#0F2147] hover:bg-[#EEF0F5]"
                >
                  <Bot className="h-3.5 w-3.5" /> Ask the AI assistant about "{globalQuery.trim()}"
                </button>
              )}
              {quickSearchMatches.length === 0 && !canAskAi && (
                <p className="px-3 py-2 text-[12px] text-[#64748B]">No matching pages.</p>
              )}
            </div>
          )}
        </form>

        <div ref={headerActionsRef} className="ml-auto flex shrink-0 items-center gap-1 sm:gap-3">
          <span className="hidden text-[12px] text-white/75 xl:inline">{fyLabel}</span>

          <RefreshButton />

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setNotifOpen((p) => !p);
                setProfileOpen(false);
              }}
              className="relative flex h-9 w-9 items-center justify-center rounded-md text-white/80 hover:bg-white/10"
              title="Stock alerts"
            >
              <Bell className="h-[18px] w-[18px]" />
              {alertItems.length > 0 && (
                <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#EF4444] px-1 text-[9.5px] font-bold">
                  {alertItems.length}
                </span>
              )}
            </button>
            {notifOpen && (
              <div className="absolute right-0 top-11 z-40 w-72 rounded-[6px] border border-[#E2E8F0] bg-white p-3 text-[#0F172A] shadow-xl">
                <p className="mb-2 text-[12px] font-bold">Stock alerts</p>
                {alertItems.length === 0 ? (
                  <p className="py-3 text-center text-[12px] text-[#64748B]">No active stock alerts.</p>
                ) : (
                  <div className="space-y-1">
                    {alertItems.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          navigate('/inventory/stock');
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded bg-[#F8FAFC] px-2.5 py-2 text-left text-[12px] hover:bg-[#EEF0F5]"
                      >
                        <span className="truncate">{a.label}</span>
                        <span className={a.tone === 'rose' ? 'font-bold text-[#DC2626]' : 'font-bold text-[#B45309]'}>
                          {a.tone === 'rose' ? 'Out' : 'Low'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setProfileOpen((p) => !p);
                setNotifOpen(false);
              }}
              className="flex items-center gap-2 rounded-md py-1 pl-1 pr-1.5 hover:bg-white/10"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2B3A5C] text-[11.5px] font-bold">
                {initials(user?.name).slice(0, 2)}
              </span>
              <span className="hidden max-w-[120px] truncate text-[12.5px] sm:inline">{user?.name || 'User'}</span>
              <ChevronDown className="h-3.5 w-3.5 text-white/60" />
            </button>
            {profileOpen && (
              <div className="absolute right-0 top-11 z-40 w-56 rounded-[6px] border border-[#E2E8F0] bg-white p-1 text-[#0F172A] shadow-xl">
                <div className="border-b border-[#F1F5F9] px-3 py-2">
                  <p className="truncate text-[12px] font-bold">{user?.name}</p>
                  <p className="truncate text-[11px] text-[#64748B]">{roleDisplayName(user?.role)}</p>
                </div>
                {canAskAi && (
                  <MenuButton icon={Bot} label="AI Query Assistant" onClick={() => navigate('/ai-search')} close={setProfileOpen} />
                )}
                <MenuButton icon={StickyNote} label="Notes & Reminders" onClick={() => navigate('/notes')} close={setProfileOpen} />
                {settingsPath && (
                  <MenuButton icon={Settings} label="Settings" onClick={() => navigate(settingsPath)} close={setProfileOpen} />
                )}
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    logout();
                  }}
                  className="flex w-full items-center gap-2 rounded border-t border-[#F1F5F9] px-3 py-2 text-left text-[12px] font-semibold text-[#DC2626] hover:bg-rose-50"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign Out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* ---------- Sidebar ---------- */}
        <aside className="app-sidebar-aside hidden w-[232px] shrink-0 border-r lg:block">{sidebar}</aside>

        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative z-10 flex h-full w-[260px] max-w-[82vw] flex-col shadow-2xl">
              <div className="app-chrome flex h-[68px] shrink-0 items-center justify-between px-4 text-white">
                <SnbLogoPicture className="h-[54px] w-auto rounded-md bg-white px-2 py-1" />
                <button
                  type="button"
                  aria-label="Close navigation"
                  className="rounded-md p-1.5 text-white/80 hover:bg-white/10"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="min-h-0 flex-1">{sidebar}</div>
            </div>
          </div>
        )}

        {/* ---------- Workspace ---------- */}
        {/* Bottom space lets the last row scroll clear of the assistant button. */}
        <main className="app-main min-w-0 flex-1 px-3 pb-20 pt-4 sm:px-6 sm:pt-5">
          <div className="app-page mx-auto max-w-[1680px]">
            <Outlet />
          </div>
        </main>
      </div>
      {/* ---------- Status bar ---------- */}
      <footer className="app-chrome hidden h-8 shrink-0 items-center gap-4 px-4 text-[11px] text-white/75 lg:flex">
        {onBillingScreen && (
          <div className="flex min-w-0 items-center gap-3.5 overflow-hidden">
            {BILLING_SHORTCUTS.map(([key, label]) => (
              <span key={key} className="flex shrink-0 items-center gap-1.5">
                <kbd className="rounded-[3px] bg-white/15 px-1.5 py-px font-sans text-[10px] font-semibold text-white">{key}</kbd>
                {label}
              </span>
            ))}
          </div>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-4">
          <span className="max-w-[260px] truncate font-semibold text-white">{companyName}</span>
          {organization?.gstin && <span>GSTIN: {organization.gstin}</span>}
          <span>{todayLabel}</span>
          <span className="flex items-center gap-1.5">
            <span className={clsx('h-2 w-2 rounded-full', isOnline ? 'bg-[#22C55E]' : 'bg-amber-400')} />
            {isOnline ? 'Connected' : 'Offline'}
          </span>
        </div>
      </footer>
      <FloatingAIChatbot />
      <AIGuideSpotlight />
    </div>
    </AIChatSessionProvider>
    </AIGuideProvider>
  );
}

function SidebarIconLink({
  to,
  label,
  icon: Icon,
  active,
}: {
  to: string;
  label: string;
  icon: typeof Settings;
  active: boolean;
}) {
  return (
    <NavLink
      to={to}
      title={label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={clsx(
        'app-sidebar-icon-link flex h-10 w-10 shrink-0 items-center justify-center rounded-md transition-colors',
        active && 'is-active',
      )}
    >
      <Icon className="h-5 w-5" />
    </NavLink>
  );
}

function MenuButton({
  icon: Icon,
  label,
  onClick,
  close,
}: {
  icon: typeof Settings;
  label: string;
  onClick: () => void;
  close: (open: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        close(false);
        onClick();
      }}
      className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-[12px] font-medium hover:bg-[#F4F7FB]"
    >
      <Icon className="h-3.5 w-3.5 text-[#0F2147]" /> {label}
    </button>
  );
}
