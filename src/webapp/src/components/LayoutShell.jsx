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
  const mainScrollRef = useRef(null);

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
      mainScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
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
              <div className="px-3 mb-2 text-xs font-semibold text-slate-400">
                {t.groups[groupKey]}
              </div>
            )}
            <ul className="space-y-1">
              {items.map(({ id, label, icon: Icon, badge }) => {
                const current = tab === id;
                return (
                  <li key={id}>
                    <button
                      type="button"
                      title={isCompact ? label : undefined}
                      aria-current={current ? 'page' : undefined}
                      onClick={() => handleNavigate(id)}
                      className={`relative w-full min-h-[44px] rounded-xl flex items-center transition-colors cursor-pointer ${
                        isCompact ? 'justify-center px-0' : 'justify-between gap-2 px-3'
                      } ${
                        current
                          ? 'bg-slate-200/[0.14] text-white font-semibold'
                          : 'text-slate-300 hover:text-white hover:bg-slate-200/[0.08]'
                      }`}
                    >
                      {current && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-2.5 start-0 w-[3px] rounded-full bg-sky-300"
                        />
                      )}
                      <span className="flex items-center gap-3 min-w-0">
                        <Icon
                          className={`w-[18px] h-[18px] shrink-0 ${
                            current ? 'text-sky-200' : 'text-slate-400'
                          }`}
                        />
                        {!isCompact && <span className="text-[15px] truncate">{label}</span>}
                      </span>
                      {!isCompact && badge && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-200/[0.12] text-slate-200 text-xs font-mono tabular-nums shrink-0">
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
    <div className="min-h-screen lg:h-dvh lg:overflow-hidden bg-[#181c24] text-slate-50 flex">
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
        <nav className="drawer-panel flex flex-col justify-between px-4" aria-label={t.navTitle}>
          <div>
            <div className="flex items-center justify-between pb-4 mb-4 border-b border-slate-200/[0.12]">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-950 flex items-center justify-center shrink-0">
                  <Shield className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-base text-slate-50 truncate">{t.brand}</div>
                  <div className="text-xs text-slate-300 truncate">{t.subtitle}</div>
                </div>
              </div>
              <button
                type="button"
                autoFocus
                onClick={closeDrawer}
                aria-label={t.closeMenu}
                className="w-10 h-10 rounded-xl bg-slate-200/[0.1] hover:bg-slate-200/[0.18] text-slate-100 flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderNavList(false)}
          </div>

          <div className="pt-4 mt-5 border-t border-slate-200/[0.12] flex items-center justify-between gap-2 text-sm text-slate-300">
            <div className="min-w-0">
              <div className="font-mono text-xs text-slate-100 truncate">ID: {admin?.userId}</div>
              <div className="text-xs text-slate-400">
                {admin?.isRootSuperAdmin ? t.rootBadge : t.subAdminBadge}
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleLanguage}
              aria-label={lang === 'fa' ? 'English' : 'فارسی'}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-200/[0.1] hover:bg-slate-200/[0.18] text-slate-100 text-sm font-medium flex items-center gap-1.5 shrink-0"
            >
              <Globe className="w-4 h-4" />
              <span>{lang === 'fa' ? 'EN' : 'FA'}</span>
            </button>
          </div>
        </nav>
      </dialog>

      {/* Persistent Desktop Sidebar (Right in RTL, Left in LTR) */}
      <aside
        aria-label={t.navTitle}
        className={`hidden lg:flex flex-col shrink-0 h-full bg-[#1d222c] border-e border-slate-200/[0.12] pt-tg-safe transition-[width] duration-200 ${
          collapsed ? 'w-[72px]' : 'w-68'
        }`}
      >
        {/* Brand Header */}
        <div
          className={`min-h-[60px] py-2 border-b border-slate-200/[0.12] flex items-center shrink-0 ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          {!collapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-950 flex items-center justify-center shrink-0">
                <Shield className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-[15px] text-slate-50 truncate">{t.brand}</div>
                <div className="text-xs text-slate-300 truncate">{t.subtitle}</div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? t.expandSidebar : t.collapseSidebar}
            aria-label={collapsed ? t.expandSidebar : t.collapseSidebar}
            className="w-9 h-9 rounded-xl hover:bg-slate-200/[0.1] text-slate-300 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <CollapseIcon className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4">{renderNavList(collapsed)}</nav>

        {/* Sidebar Footer */}
        <div className="border-t border-slate-200/[0.12] p-3.5 shrink-0">
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onToggleLanguage}
                title={lang === 'fa' ? 'English' : 'فارسی'}
                className="w-10 h-10 rounded-xl hover:bg-slate-200/[0.1] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <Globe className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-mono text-slate-100 tabular-nums truncate">
                  {admin?.userId}
                </div>
                <div className="text-xs text-slate-400 truncate">
                  {admin?.isRootSuperAdmin ? t.rootBadge : t.subAdminBadge}
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleLanguage}
                className="min-h-[36px] px-3 py-1 rounded-xl bg-slate-200/[0.1] hover:bg-slate-200/[0.18] border border-slate-200/[0.14] text-slate-100 text-sm font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Globe className="w-4 h-4 text-slate-300" />
                <span>{lang === 'fa' ? 'EN' : 'FA'}</span>
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div
        ref={mainScrollRef}
        className="flex-1 min-w-0 flex flex-col min-h-screen lg:min-h-0 lg:h-full lg:overflow-y-auto"
      >
        {/* Sticky Top Utility Bar (Telegram Fullscreen safe-area aware) */}
        <header className="sticky top-0 z-20 bg-[#181c24]/92 backdrop-blur-md border-b border-slate-200/[0.12] pt-tg-safe">
          <div className="min-h-[60px] py-2 px-4 lg:px-6 max-w-[1440px] mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {/* Mobile Drawer Button */}
              <button
                type="button"
                onClick={openDrawer}
                aria-label={t.openMenu}
                aria-expanded={drawerOpen}
                aria-controls="admin-nav-drawer"
                className="lg:hidden w-10 h-10 rounded-xl bg-[#222834] hover:bg-[#2a3140] border border-slate-200/[0.15] text-slate-100 flex items-center justify-center shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>

              {tab !== (menuSections[0]?.id || 'dashboard') && (
                <button
                  type="button"
                  onClick={() => handleNavigate(menuSections[0]?.id || 'dashboard')}
                  aria-label={t.backHome}
                  className="lg:hidden w-10 h-10 rounded-xl bg-[#222834] hover:bg-[#2a3140] border border-slate-200/[0.15] text-slate-100 flex items-center justify-center shrink-0"
                >
                  <BackIcon className="w-5 h-5" />
                </button>
              )}

              <div className="min-w-0 flex items-center gap-2.5">
                <h1 className="font-bold text-base sm:text-lg text-slate-50 truncate">
                  {activeMeta.label}
                </h1>
                {stats && (
                  <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-200/[0.08] border border-slate-200/[0.14] text-xs text-slate-200">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        pollerOnline ? 'bg-emerald-400' : 'bg-slate-400'
                      }`}
                    />
                    <span>{pollerOnline ? t.online : t.idle}</span>
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {canFullscreen && (
                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  title={isFullscreen ? t.exitFullscreen : t.enterFullscreen}
                  aria-label={isFullscreen ? t.exitFullscreen : t.enterFullscreen}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-sm font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isFullscreen
                      ? 'bg-slate-100 text-slate-950 border-slate-100 hover:bg-white'
                      : 'bg-[#222834] hover:bg-[#2a3140] border-slate-200/[0.15] text-slate-100'
                  }`}
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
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
                className="lg:hidden min-h-[40px] px-3 py-1.5 rounded-xl bg-[#222834] hover:bg-[#2a3140] border border-slate-200/[0.15] text-sm font-medium text-slate-100 flex items-center gap-1.5"
              >
                <Globe className="w-4 h-4 text-slate-300" />
                <span>{lang === 'fa' ? 'EN' : 'FA'}</span>
              </button>

              <button
                type="button"
                onClick={onRefresh}
                title={t.refresh}
                aria-label={t.refresh}
                className="w-10 h-10 rounded-xl bg-[#222834] hover:bg-[#2a3140] border border-slate-200/[0.15] text-slate-100 flex items-center justify-center cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-white' : ''}`} />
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
            <div className="bg-slate-100 text-slate-950 text-sm font-semibold px-4 py-2 rounded-full shadow-2xl border border-white/30">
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
