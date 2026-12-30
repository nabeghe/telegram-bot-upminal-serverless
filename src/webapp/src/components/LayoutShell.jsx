import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Shield,
  Menu,
  X,
  ArrowRight,
  ArrowLeft,
  Globe,
  RefreshCw,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';

const SIDEBAR_COLLAPSED_KEY = 'upminal_admin_sidebar_collapsed';

export function LayoutShell({
  t,
  lang,
  isRtl,
  tab,
  admin,
  stats,
  menuSections,
  refreshing,
  toast,
  isFullscreen,
  canFullscreen,
  onToggleFullscreen,
  onNavigate,
  onToggleLanguage,
  onRefresh,
  children,
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const drawerRef = useRef(null);

  const openDrawer = useCallback(() => {
    const dlg = drawerRef.current;
    if (dlg && !dlg.open) {
      dlg.showModal();
      setDrawerOpen(true);
    }
  }, []);

  const closeDrawer = useCallback(() => {
    const dlg = drawerRef.current;
    if (dlg && dlg.open) {
      dlg.close();
    }
    setDrawerOpen(false);
  }, []);

  const handleNavigate = useCallback(
    (targetTab) => {
      onNavigate(targetTab);
      closeDrawer();
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [onNavigate, closeDrawer],
  );

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  // Close mobile drawer automatically if viewport widens to desktop
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e) => {
      if (e.matches) closeDrawer();
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [closeDrawer]);

  // Close mobile drawer automatically when navigating tabs (e.g. Telegram native BackButton)
  useEffect(() => {
    closeDrawer();
  }, [tab, closeDrawer]);

  const activeMeta = menuSections.find((m) => m.id === tab) || menuSections[0] || { label: t.brand };
  const BackIcon = isRtl ? ArrowRight : ArrowLeft;
  const CollapseIcon = isRtl
    ? collapsed
      ? PanelRightOpen
      : PanelRightClose
    : collapsed
      ? PanelLeftOpen
      : PanelLeftClose;

  const groupedOrder = ['overview', 'operations', 'system'];
  const pollerOnline = Boolean(stats?.pollerHeartbeat?.at);

  const renderNavList = (isCompact = false) => (
    <div className="space-y-5">
      {groupedOrder.map((groupKey) => {
        const items = menuSections.filter((m) => m.group === groupKey);
        if (items.length === 0) return null;
        return (
          <div key={groupKey}>
            {!isCompact && (
              <div className="px-2.5 mb-1.5 text-[11px] font-medium text-zinc-500">
                {t.groups[groupKey]}
              </div>
            )}
            <ul className="space-y-0.5">
              {items.map(({ id, label, icon: Icon, badge }) => {
                const current = tab === id;
                return (
                  <li key={id}>
                    <button
                      type="button"
                      title={isCompact ? label : undefined}
                      aria-current={current ? 'page' : undefined}
                      onClick={() => handleNavigate(id)}
                      className={`relative w-full min-h-[40px] rounded-lg flex items-center transition-colors cursor-pointer ${
                        isCompact ? 'justify-center px-0' : 'justify-between gap-2 px-2.5'
                      } ${
                        current
                          ? 'bg-white/[0.08] text-zinc-50 font-medium'
                          : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                      }`}
                    >
                      {current && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-2 start-0 w-[2.5px] rounded-full bg-zinc-100"
                        />
                      )}
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            current ? 'text-zinc-100' : 'text-zinc-500'
                          }`}
                        />
                        {!isCompact && <span className="text-[13px] truncate">{label}</span>}
                      </span>
                      {!isCompact && badge && (
                        <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400 text-[11px] font-mono tabular-nums shrink-0">
                          {badge}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100 flex">
      {/* Mobile / Narrow Native Accessible <dialog> Drawer */}
      <dialog
        ref={drawerRef}
        id="admin-nav-drawer"
        className="admin-drawer lg:hidden"
        aria-label={t.navTitle}
        onCancel={() => setDrawerOpen(false)}
        onClick={(e) => {
          if (e.target === drawerRef.current) closeDrawer();
        }}
      >
        <nav className="drawer-panel flex flex-col justify-between px-3.5" aria-label={t.navTitle}>
          <div>
            <div className="flex items-center justify-between pb-3.5 mb-4 border-b border-white/[0.07]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-zinc-100 text-zinc-950 flex items-center justify-center shrink-0">
                  <Shield className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-zinc-100 truncate">{t.brand}</div>
                  <div className="text-[11px] text-zinc-500 truncate">{t.subtitle}</div>
                </div>
              </div>
              <button
                type="button"
                autoFocus
                onClick={closeDrawer}
                aria-label={t.closeMenu}
                className="w-9 h-9 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderNavList(false)}
          </div>

          <div className="pt-3.5 mt-5 border-t border-white/[0.07] flex items-center justify-between gap-2 text-xs text-zinc-400">
            <div className="min-w-0">
              <div className="font-mono text-[11px] text-zinc-300 truncate">ID: {admin?.userId}</div>
              <div className="text-[10px] text-zinc-500">
                {admin?.isRootSuperAdmin ? t.rootBadge : t.subAdminBadge}
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleLanguage}
              aria-label={lang === 'fa' ? 'English' : 'فارسی'}
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 flex items-center gap-1.5 shrink-0"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{lang === 'fa' ? 'EN' : 'FA'}</span>
            </button>
          </div>
        </nav>
      </dialog>

      {/* Persistent Desktop Sidebar (Right in RTL, Left in LTR) */}
      <aside
        aria-label={t.navTitle}
        className={`hidden lg:flex flex-col shrink-0 sticky top-0 h-screen bg-[#0c0c0f] border-e border-white/[0.075] pt-tg-safe transition-[width] duration-200 ${
          collapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        {/* Brand Header */}
        <div
          className={`h-14 border-b border-white/[0.075] flex items-center shrink-0 ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          {!collapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-zinc-100 text-zinc-950 flex items-center justify-center shrink-0">
                <Shield className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-[13px] text-zinc-100 truncate">{t.brand}</div>
                <div className="text-[11px] text-zinc-500 truncate">{t.subtitle}</div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? t.expandSidebar : t.collapseSidebar}
            aria-label={collapsed ? t.expandSidebar : t.collapseSidebar}
            className="w-8 h-8 rounded-lg hover:bg-white/[0.06] text-zinc-400 hover:text-zinc-100 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <CollapseIcon className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Navigation */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-4">{renderNavList(collapsed)}</nav>

        {/* Sidebar Footer */}
        <div className="border-t border-white/[0.075] p-3 shrink-0">
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onToggleLanguage}
                title={lang === 'fa' ? 'English' : 'فارسی'}
                className="w-9 h-9 rounded-lg hover:bg-white/[0.06] text-zinc-400 hover:text-zinc-100 flex items-center justify-center cursor-pointer"
              >
                <Globe className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-mono text-zinc-200 tabular-nums truncate">
                  {admin?.userId}
                </div>
                <div className="text-[11px] text-zinc-500 truncate">
                  {admin?.isRootSuperAdmin ? t.rootBadge : t.subAdminBadge}
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleLanguage}
                className="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] text-zinc-200 text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Globe className="w-3.5 h-3.5 text-zinc-400" />
                <span>{lang === 'fa' ? 'EN' : 'FA'}</span>
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Sticky Top Utility Bar (Telegram Fullscreen safe-area aware) */}
        <header className="sticky top-0 z-20 bg-[#09090b]/90 backdrop-blur-md border-b border-white/[0.075] pt-tg-safe">
          <div className="h-14 px-4 lg:px-6 max-w-[1440px] mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {/* Mobile Drawer Button */}
              <button
                type="button"
                onClick={openDrawer}
                aria-label={t.openMenu}
                aria-expanded={drawerOpen}
                aria-controls="admin-nav-drawer"
                className="lg:hidden w-9 h-9 rounded-lg bg-[#111114] hover:bg-[#18181d] border border-white/[0.08] text-zinc-200 flex items-center justify-center shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>

              {tab !== 'dashboard' && (
                <button
                  type="button"
                  onClick={() => handleNavigate('dashboard')}
                  aria-label={t.backHome}
                  className="lg:hidden w-9 h-9 rounded-lg bg-[#111114] hover:bg-[#18181d] border border-white/[0.08] text-zinc-300 flex items-center justify-center shrink-0"
                >
                  <BackIcon className="w-4 h-4" />
                </button>
              )}

              <div className="min-w-0 flex items-center gap-2.5">
                <h1 className="font-semibold text-sm sm:text-[15px] text-zinc-100 truncate">
                  {activeMeta.label}
                </h1>
                {stats && (
                  <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[11px] text-zinc-400">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        pollerOnline ? 'bg-emerald-400' : 'bg-zinc-500'
                      }`}
                    />
                    <span>{pollerOnline ? t.online : t.idle}</span>
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {canFullscreen && (
                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  title={isFullscreen ? t.exitFullscreen : t.enterFullscreen}
                  aria-label={isFullscreen ? t.exitFullscreen : t.enterFullscreen}
                  className={`h-9 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isFullscreen
                      ? 'bg-zinc-100 text-zinc-950 border-zinc-100 hover:bg-white'
                      : 'bg-[#111114] hover:bg-[#18181d] border-white/[0.08] text-zinc-200'
                  }`}
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden md:inline">
                    {isFullscreen ? t.exitFullscreen : t.enterFullscreen}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onToggleLanguage}
                aria-label={lang === 'fa' ? 'English' : 'فارسی'}
                className="lg:hidden h-9 px-2.5 rounded-lg bg-[#111114] hover:bg-[#18181d] border border-white/[0.08] text-xs font-medium text-zinc-200 flex items-center gap-1.5"
              >
                <Globe className="w-3.5 h-3.5 text-zinc-400" />
                <span>{lang === 'fa' ? 'EN' : 'FA'}</span>
              </button>

              <button
                type="button"
                onClick={onRefresh}
                title={t.refresh}
                aria-label={t.refresh}
                className="w-9 h-9 rounded-lg bg-[#111114] hover:bg-[#18181d] border border-white/[0.08] text-zinc-200 flex items-center justify-center cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-zinc-100' : ''}`} />
              </button>
            </div>
          </div>
        </header>

        {/* Accessible Live Toast (safe-area aware for Telegram 8.0+ Fullscreen) */}
        <div
          aria-live="polite"
          className="fixed top-tg-toast left-1/2 -translate-x-1/2 z-50 pointer-events-none"
        >
          {toast && (
            <div className="bg-zinc-100 text-zinc-950 text-xs font-semibold px-4 py-2 rounded-full shadow-2xl border border-white/20">
              {toast}
            </div>
          )}
        </div>

        {/* Main Workspace Canvas */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 lg:px-6 px-tg-safe py-5 pb-tg-safe">
          {children}
        </main>
      </div>
    </div>
  );
}
