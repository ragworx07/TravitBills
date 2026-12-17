import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { BrandMark } from '../components/BrandMark';
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  Building2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  DatabaseBackup,
  FileSpreadsheet,
  FileText,
  Home,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  StickyNote,
  TrendingUp,
  Truck,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '../contexts/AuthContext';
import { useDesktopUpdate } from '../hooks/useDesktopUpdate';
import { useRoleNavigation, type NavItem } from '../hooks/useRoleNavigation';
import { api } from '../services/api';
import { hasPermission, roleDisplayName } from '../utils/access';

function getItemIcon(path: string) {
  switch (path) {
    case '/billing':
      return Home;
    case '/billing/all-bills':
    case '/finance/all-bills':
      return FileText;
    case '/inventory':
      return Warehouse;
    case '/inventory/products':
      return Package;
    case '/inventory/suppliers':
      return Truck;
    case '/inventory/purchase-bills':
      return ClipboardList;
    case '/inventory/stock':
      return BarChart3;
    case '/finance':
      return LayoutDashboard;
    case '/finance/profit-loss':
      return TrendingUp;
    case '/finance/gst':
      return IndianRupee;
    case '/finance/analytics':
      return Activity;
    case '/finance/reports':
      return FileSpreadsheet;
    case '/settings/general':
      return Settings;
    case '/settings/preferences':
      return Sliders;
    case '/settings/updates':
      return RefreshCw;
    case '/settings/backups':
      return DatabaseBackup;
    case '/settings/organization/details':
      return FileText;
    case '/settings/organization/users':
      return Users;
    case '/settings/organization/roles':
      return ShieldCheck;
    case '/settings/organization/audit':
      return ClipboardList;
    case '/ai-search':
      return Bot;
    case '/notes':
      return StickyNote;
    default:
      return Settings;
  }
}

function getSectionIcon(key: NavItem['group']) {
  switch (key) {
    case 'BILLING':
      return Receipt;
    case 'INVENTORY':
      return Package;
    case 'FINANCE':
      return BarChart3;
    case 'SETTINGS':
      return Settings;
    case 'ORGANIZATION':
      return Building2;
    case 'TOOLS':
      return Bot;
  }
}

function userInitials(name?: string | null) {
  const parts = String(name || 'U')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AppLayout() {
  const { user, logout } = useAuth();
  const desktopUpdate = useDesktopUpdate();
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
      path: '/inventory/stock',
    }));
    const low = (invDash?.low_stock_products || []).map((p) => ({
      id: `low-${p.id}`,
      label: `${p.name} low (${p.current_stock} ${p.unit})`,
      tone: 'amber' as const,
      path: '/inventory/stock',
    }));
    return [...out, ...low].slice(0, 8);
  }, [invDash]);
  const updateReady = desktopUpdate.phase === 'available';
  const noticeCount = alertItems.length + (updateReady ? 1 : 0);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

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
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
      if (searchBlurTimerRef.current !== null) {
        window.clearTimeout(searchBlurTimerRef.current);
      }
    };
  }, []);

  const isNavItemActive = (path: string) => {
    if (path === '/billing' || path === '/inventory' || path === '/finance') {
      return location.pathname === path;
    }
    return location.pathname === path || location.pathname.startsWith(`${path}/`);
  };

  const detectActiveGroup = (): NavItem['group'] => {
    if (location.pathname.startsWith('/settings/organization')) return 'ORGANIZATION';
    if (location.pathname.startsWith('/settings')) return 'SETTINGS';
    if (location.pathname.startsWith('/finance')) return 'FINANCE';
    if (location.pathname.startsWith('/inventory')) return 'INVENTORY';
    if (location.pathname.startsWith('/ai-search') || location.pathname.startsWith('/notes')) return 'TOOLS';
    return 'BILLING';
  };

  const [openGroups, setOpenGroups] = useState<Record<NavItem['group'], boolean>>(() => {
    const active = detectActiveGroup();
    return {
      BILLING: active === 'BILLING',
      INVENTORY: active === 'INVENTORY',
      FINANCE: active === 'FINANCE',
      SETTINGS: active === 'SETTINGS' || active === 'ORGANIZATION',
      ORGANIZATION: active === 'ORGANIZATION',
      TOOLS: active === 'TOOLS',
    };
  });

  useEffect(() => {
    const active = detectActiveGroup();
    setOpenGroups((prev) => ({
      ...prev,
      [active]: true,
      ...(active === 'ORGANIZATION' ? { SETTINGS: true } : {}),
    }));
  }, [location.pathname]);

  function toggleGroup(key: NavItem['group']) {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  const quickSearchMatches = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return [];
    return items.filter((item) => item.label.toLowerCase().includes(q)).slice(0, 6);
  }, [globalQuery, items]);

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = globalQuery.trim();
    if (!q) return;
    if (quickSearchMatches.length > 0 && quickSearchMatches[0].label.toLowerCase() === q.toLowerCase()) {
      navigate(quickSearchMatches[0].path);
    } else if (hasPermission(user?.role, 'ai_query_use')) {
      navigate(`/ai-search?q=${encodeURIComponent(q)}`);
      setGlobalQuery('');
    } else if (quickSearchMatches.length > 0) {
      navigate(quickSearchMatches[0].path);
    }
    setSearchFocused(false);
  }

  const primarySections: Array<{ title: string; key: NavItem['group'] }> = [
    { title: 'Billing', key: 'BILLING' },
    { title: 'Inventory Management', key: 'INVENTORY' },
    { title: 'Finance', key: 'FINANCE' },
    { title: 'Settings', key: 'SETTINGS' },
  ];

  function renderSectionBlock(
    title: string,
    key: NavItem['group'],
    isMobile = false,
  ) {
    const sectionItems = items.filter((i) => i.group === key);
    const orgItems = key === 'SETTINGS' ? items.filter((i) => i.group === 'ORGANIZATION') : [];
    if (sectionItems.length === 0 && orgItems.length === 0) return null;

    const SectionIcon = getSectionIcon(key);
    const isExpanded = Boolean(openGroups[key]);
    const isSectionActive =
      sectionItems.some((item) => isNavItemActive(item.path)) ||
      orgItems.some((item) => isNavItemActive(item.path));

    return (
      <div key={key} className="space-y-1">
        <button
          type="button"
          onClick={() => toggleGroup(key)}
          aria-expanded={isExpanded}
          className={clsx(
            'flex w-full items-center justify-between rounded-[11px] px-3.5 py-2.5 text-left text-[13.5px] font-semibold transition-all',
            isSectionActive
              ? 'bg-gradient-to-r from-[#1D63F5] to-[#1553D6] text-white shadow-[0_4px_14px_rgba(21,94,239,0.35)]'
              : 'text-[#CBD5E1] hover:bg-white/[0.07] hover:text-white',
          )}
        >
          <span className="flex min-w-0 items-center gap-3">
            <SectionIcon className="h-[18px] w-[18px] shrink-0" />
            <span className="truncate">{title}</span>
          </span>
          {key !== 'INVENTORY' || isExpanded || sectionItems.length > 0 ? (
            isExpanded ? (
              <ChevronDown className="h-4 w-4 shrink-0 opacity-85" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 opacity-70" />
            )
          ) : null}
        </button>

        {isExpanded && (
          <div className="space-y-0.5 pl-2 pt-0.5">
            {sectionItems.map((item) => {
              const ItemIcon = getItemIcon(item.path);
              const active = isNavItemActive(item.path);
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  end={item.path === '/billing' || item.path === '/inventory' || item.path === '/finance'}
                  onClick={() => {
                    if (isMobile) setMobileMenuOpen(false);
                  }}
                  className={clsx(
                    'flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13px] font-medium transition-all',
                    active
                      ? 'bg-white/[0.11] text-white font-semibold'
                      : 'text-[#B8C4D4] hover:bg-white/[0.06] hover:text-white',
                  )}
                >
                  <ItemIcon className="h-4 w-4 shrink-0 opacity-85" />
                  <span className="truncate">{item.label}</span>
                </NavLink>
              );
            })}

            {orgItems.length > 0 && (
              <div className="pt-1.5">
                <div className="mx-2 mb-2 border-t border-white/10" />
                <button
                  type="button"
                  onClick={() => toggleGroup('ORGANIZATION')}
                  aria-expanded={Boolean(openGroups.ORGANIZATION)}
                  className={clsx(
                    'flex w-full items-center justify-between rounded-[10px] px-3 py-2 text-left text-[13px] font-medium transition-all',
                    orgItems.some((i) => isNavItemActive(i.path))
                      ? 'bg-white/[0.11] text-white font-semibold'
                      : 'text-[#CBD5E1] hover:bg-white/[0.06] hover:text-white',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Building2 className="h-4 w-4 shrink-0 opacity-85" />
                    <span className="truncate">Organization Settings</span>
                  </span>
                  {openGroups.ORGANIZATION ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  )}
                </button>

                {openGroups.ORGANIZATION && (
                  <div className="mt-0.5 space-y-0.5 pl-3">
                    {orgItems.map((item) => {
                      const ItemIcon = getItemIcon(item.path);
                      const active = isNavItemActive(item.path);
                      return (
                        <NavLink
                          key={item.path}
                          to={item.path}
                          onClick={() => {
                            if (isMobile) setMobileMenuOpen(false);
                          }}
                          className={clsx(
                            'flex items-center gap-2.5 rounded-[9px] px-3 py-1.5 text-[12.5px] font-medium transition-all',
                            active
                              ? 'bg-white/[0.12] text-white font-semibold'
                              : 'text-[#B8C4D4] hover:bg-white/[0.06] hover:text-white',
                          )}
                        >
                          <ItemIcon className="h-3.5 w-3.5 shrink-0 opacity-80" />
                          <span className="truncate">{item.label}</span>
                        </NavLink>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  function renderSidebarContent(isMobile = false) {
    return (
      <div className="flex h-full min-h-0 flex-col justify-between bg-gradient-to-b from-[#13233A] to-[#0D1A2D] text-white">
        {/* Brand Block */}
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-[77px] shrink-0 items-center justify-between border-b border-white/10 px-5">
            <NavLink
              to="/"
              onClick={() => {
                if (isMobile) setMobileMenuOpen(false);
              }}
              className="flex items-center gap-3"
            >
              <BrandMark className="h-8 w-8 shrink-0" />
              <div className="leading-tight">
                <p className="text-[18px] font-bold tracking-tight text-white">Business ERP</p>
                <p className="text-[12px] font-medium text-[#CBD5E1]">Accounting & Billing</p>
              </div>
            </NavLink>
            {isMobile && (
              <button
                type="button"
                aria-label="Close Navigation"
                className="rounded-lg p-1.5 text-white/75 hover:bg-white/10"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>

          <nav className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3.5 py-5">
            {primarySections.map((sec) => renderSectionBlock(sec.title, sec.key, isMobile))}
          </nav>
        </div>

        {/* Footer Version & Online Indicator */}
        <div className="border-t border-white/10 px-5 py-4 text-[12px]">
          <p className="font-semibold text-[#E2E8F0]">Business ERP</p>
          <p className="mt-0.5 text-[11px] text-[#94A3B8]">v{desktopUpdate.currentVersion}</p>
          {updateReady ? (
            <p className="mt-0.5 text-[11px] font-semibold text-[#93C5FD]">Update {desktopUpdate.version} ready</p>
          ) : null}
          <div className="mt-1.5 flex items-center gap-2 text-[11.5px] text-[#CBD5E1]">
            <span className={clsx('h-2 w-2 rounded-full', isOnline ? 'bg-[#22C55E]' : 'bg-amber-400')} />
            <span>{isOnline ? 'Online' : 'Offline'}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-[#F3F6FB] text-[#0F172A] lg:flex-row">
      {/* Desktop Fixed Sidebar (256px exact reference width) */}
      <aside className="hidden lg:block fixed inset-y-0 left-0 z-30 w-[256px] border-r border-[#1E3250] shadow-[2px_0_12px_rgba(15,23,42,0.08)]">
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative z-10 h-full w-[256px] max-w-[82vw] shadow-2xl">
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Main Content Wrapper */}
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col lg:ml-[256px]">
        {/* Top Global Header (77px height) */}
        <header className="sticky top-0 z-20 flex h-[77px] w-full shrink-0 items-center justify-between gap-4 border-b border-[#E6ECF5] bg-white px-4 sm:px-7">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-lg border border-[#E2E8F0] p-2 text-[#334155] hover:bg-[#F4F7FB]"
              aria-label="Open Navigation"
            >
              <Menu className="h-5 w-5" />
            </button>

            <form onSubmit={handleSearchSubmit} className="relative min-w-0 w-full max-w-[440px]">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              <input
                ref={searchInputRef}
                id="global-erp-search"
                name="globalSearch"
                aria-label="Search workspace or ask AI Assistant"
                type="text"
                value={globalQuery}
                onFocus={() => {
                  if (searchBlurTimerRef.current !== null) {
                    window.clearTimeout(searchBlurTimerRef.current);
                    searchBlurTimerRef.current = null;
                  }
                  setSearchFocused(true);
                }}
                onBlur={() => {
                  searchBlurTimerRef.current = window.setTimeout(() => setSearchFocused(false), 180);
                }}
                onChange={(e) => setGlobalQuery(e.target.value)}
                placeholder="Search anything... (Ctrl + K)"
                className="h-[42px] w-full rounded-[10px] border border-[#E6ECF5] bg-[#F4F7FB] pl-10 pr-4 text-[13.5px] font-normal text-[#0F172A] placeholder:text-[#64748B] focus:border-[#155EEF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#155EEF]/15"
              />

              {searchFocused && globalQuery.trim().length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-lg">
                  {quickSearchMatches.map((m) => (
                    <button
                      key={m.path}
                      type="button"
                      onMouseDown={() => {
                        navigate(m.path);
                        setGlobalQuery('');
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[13px] font-medium text-[#0F172A] hover:bg-[#EFF6FF] hover:text-[#155EEF]"
                    >
                      <span>{m.label}</span>
                      <span className="text-[11px] text-[#64748B]">{m.path}</span>
                    </button>
                  ))}
                  {hasPermission(user?.role, 'ai_query_use') && (
                    <button
                      type="button"
                      onMouseDown={() => {
                        const q = globalQuery.trim();
                        navigate(`/ai-search?q=${encodeURIComponent(q)}`);
                        setGlobalQuery('');
                      }}
                      className="flex w-full items-center gap-2 rounded-lg border-t border-[#F1F5F9] px-3 py-2 text-left text-[12.5px] font-semibold text-[#155EEF] hover:bg-[#EFF6FF]"
                    >
                      <Bot className="h-3.5 w-3.5" />
                      Ask AI Assistant about "{globalQuery.trim()}"
                    </button>
                  )}
                </div>
              )}
            </form>
          </div>

          <div ref={headerActionsRef} className="flex shrink-0 items-center gap-4 sm:gap-5">
            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((p) => !p);
                  setProfileOpen(false);
                }}
                className="relative flex h-9 w-9 items-center justify-center rounded-full text-[#334155] hover:bg-[#F4F7FB] transition"
                title="Stock & System Alerts"
              >
                <Bell className="h-[19px] w-[19px]" />
                {noticeCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[10px] font-bold text-white">
                    {noticeCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 top-11 z-40 w-72 rounded-xl border border-[#E2E8F0] bg-white p-3 shadow-xl">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-bold text-[#0F172A]">Inventory & ERP Alerts</span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-[#64748B] hover:text-[#0F172A]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {updateReady ? (
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        navigate('/settings/updates');
                      }}
                      className="mb-1.5 flex w-full items-center justify-between rounded-lg bg-[#EFF6FF] px-2.5 py-2 text-left text-xs font-semibold text-[#155EEF] hover:bg-[#DBEAFE]"
                    >
                      <span className="truncate">Version {desktopUpdate.version} is available</span>
                      <span>Update</span>
                    </button>
                  ) : null}
                  {alertItems.length === 0 && !updateReady ? (
                    <p className="py-3 text-center text-xs text-[#64748B]">No active stock alerts.</p>
                  ) : alertItems.length > 0 ? (
                    <div className="space-y-1.5">
                      {alertItems.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            navigate(a.path);
                          }}
                          className="flex w-full items-center justify-between rounded-lg bg-[#F8FAFC] px-2.5 py-2 text-left text-xs font-medium text-[#0F172A] hover:bg-[#EFF6FF]"
                        >
                          <span className="truncate">{a.label}</span>
                          <span className={a.tone === 'rose' ? 'text-[#EF4444] font-bold' : 'text-[#D97706] font-bold'}>
                            {a.tone === 'rose' ? 'Out' : 'Low'}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            {/* Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((p) => !p);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2 hover:bg-[#F4F7FB] transition"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#155EEF] text-[12.5px] font-bold text-white">
                  {userInitials(user?.name)}
                </span>
                <span className="hidden sm:inline text-[13.5px] font-semibold text-[#0F172A]">
                  {user?.name || 'User'}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 top-12 z-40 w-56 rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-xl">
                  <div className="border-b border-[#F1F5F9] px-3 py-2">
                    <p className="truncate text-xs font-bold text-[#0F172A]">{user?.name}</p>
                    <p className="truncate text-[11px] text-[#64748B]">{roleDisplayName(user?.role)}</p>
                  </div>
                  {hasPermission(user?.role, 'ai_query_use') && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        navigate('/ai-search');
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#0F172A] hover:bg-[#F4F7FB]"
                    >
                      <Bot className="h-3.5 w-3.5 text-[#155EEF]" /> AI Query Assistant
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate('/notes');
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#0F172A] hover:bg-[#F4F7FB]"
                  >
                    <StickyNote className="h-3.5 w-3.5 text-[#155EEF]" /> Notes & Reminders
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate('/settings/general');
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#0F172A] hover:bg-[#F4F7FB]"
                  >
                    <Settings className="h-3.5 w-3.5 text-[#64748B]" /> General Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      logout();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg border-t border-[#F1F5F9] px-3 py-2 text-left text-xs font-semibold text-[#EF4444] hover:bg-rose-50"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {updateReady && location.pathname !== '/settings/updates' ? (
          <div className="flex items-center justify-between gap-3 border-b border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2 text-[13px] text-[#1E3A8A] sm:px-7">
            <span>Version {desktopUpdate.version} is available.</span>
            <button
              type="button"
              onClick={() => navigate('/settings/updates')}
              className="shrink-0 font-semibold text-[#155EEF] hover:underline"
            >
              Update
            </button>
          </div>
        ) : null}

        {/* Main Workspace Canvas */}
        <main className="app-main flex-1 px-4 py-5 sm:px-7 sm:py-6">
          <div className="app-page mx-auto max-w-[1440px]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
