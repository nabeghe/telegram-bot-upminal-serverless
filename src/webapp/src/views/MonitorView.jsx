import React, { useState } from 'react';
import { Zap, PlayCircle, Trash2, Eraser, ShieldCheck } from 'lucide-react';
import { Panel, KpiCard, StatusBadge, EmptyState, BTN_SECONDARY } from '../components/ui.jsx';

export function MonitorView({
  t,
  monitor,
  liveRefresh,
  hasAdminPerm = () => true,
  onToggleLive,
  onMonitorAction,
  onClearCache,
  formatAgo,
}) {
  const [busyKey, setBusyKey] = useState('');
  const deletions = monitor?.recentDeletions || [];
  const canActions = hasAdminPerm('monitor.actions');
  const canClearCache = hasAdminPerm('cache.clear');

  const runAction = async (key, fn) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-50">{t.monitor.title}</h2>
        </div>
        <button
          type="button"
          onClick={onToggleLive}
          className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-sm font-medium border flex items-center gap-2 transition-colors cursor-pointer ${
            liveRefresh
              ? 'bg-emerald-500/18 border-emerald-400/35 text-emerald-200'
              : 'bg-[#222834] border-slate-200/[0.15] text-slate-300 hover:text-white'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              liveRefresh ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'
            }`}
          />
          <span>{liveRefresh ? t.monitor.liveOn : t.monitor.liveOff}</span>
        </button>
      </div>

      {monitor && (
        <>
          {/* Worker Heartbeat KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              label={t.monitor.poller}
              value={formatAgo(monitor.pollerHeartbeat?.at, monitor.nowSec)}
              sub={`Active bots: ${monitor.pollerHeartbeat?.activeBots ?? 0}`}
              statusTone={monitor.pollerHeartbeat?.at ? 'emerald' : 'amber'}
            />
            <KpiCard
              label={t.monitor.watchdog}
              value={formatAgo(monitor.watchdogHeartbeat?.at, monitor.nowSec)}
              statusTone={monitor.watchdogHeartbeat?.at ? 'emerald' : 'zinc'}
            />
            <KpiCard
              label={t.monitor.deletions}
              value={formatAgo(monitor.deletionsHeartbeat?.at, monitor.nowSec)}
              sub={`${t.monitor.pending}: ${monitor.queue?.pending ?? 0} • ${t.monitor.done}: ${monitor.queue?.done ?? 0} • ${t.monitor.failed}: ${monitor.queue?.failed ?? 0}`}
              statusTone={(monitor.queue?.failed ?? 0) > 0 ? 'red' : 'amber'}
            />
            <KpiCard
              label={t.monitor.stars}
              value={`${monitor.stars?.totalStars ?? 0} XTR`}
              sub={`${monitor.stars?.txCount ?? 0} tx • ${t.monitor.globalCache}: ${monitor.caches?.globalForceJoin ?? 0} | ${t.monitor.botCache}: ${monitor.caches?.botForceJoin ?? 0}`}
            />
            <KpiCard
              label={t.monitor.healthCheck}
              value={formatAgo(monitor.healthCheck?.at, monitor.nowSec)}
              sub={
                monitor.healthCheck
                  ? `${t.monitor.checked}: ${monitor.healthCheck.checked ?? 0} • ${t.monitor.purged}: ${monitor.healthCheck.purged ?? 0} • ${t.monitor.cleanupQueue}: ${monitor.botCleanups?.active ?? 0}`
                  : `${t.monitor.cleanupQueue}: ${monitor.botCleanups?.active ?? 0}`
              }
              statusTone={
                (monitor.botCleanups?.active ?? 0) > 0
                  ? 'amber'
                  : monitor.healthCheck?.at
                    ? 'emerald'
                    : 'zinc'
              }
            />
          </div>

          {/* Worker Controls & Cache Flush */}
          {(canActions || canClearCache) && (
            <Panel title={t.monitor.actionsTitle}>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {canActions && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => runAction('cleanup', () => onMonitorAction('runCleanupNow'))}
                      className={`${BTN_SECONDARY} disabled:opacity-50`}
                    >
                      <Zap className="w-4 h-4 text-zinc-300" />
                      <span>{t.monitor.runCleanup}</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => runAction('poller', () => onMonitorAction('wakePollerNow'))}
                      className={`${BTN_SECONDARY} disabled:opacity-50`}
                    >
                      <PlayCircle className="w-4 h-4 text-emerald-400" />
                      <span>{t.monitor.wakePoller}</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => runAction('health', () => onMonitorAction('runBotHealthCheckNow'))}
                      className={`${BTN_SECONDARY} disabled:opacity-50`}
                    >
                      <ShieldCheck className="w-4 h-4 text-sky-400" />
                      <span>{t.monitor.runHealthCheck}</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => runAction('purge', () => onMonitorAction('purgeCompletedDeletions'))}
                      className={`${BTN_SECONDARY} disabled:opacity-50`}
                    >
                      <Trash2 className="w-4 h-4 text-zinc-400" />
                      <span>{t.monitor.purgeDone}</span>
                    </button>
                  </>
                )}
                {canClearCache && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => runAction('cache_all', () => onClearCache('all'))}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-500/18 hover:bg-amber-500/28 border border-amber-400/35 text-amber-200 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Eraser className="w-4 h-4" />
                      <span>{t.monitor.clearAllCache}</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => runAction('cache_global', () => onClearCache('global'))}
                      className={`${BTN_SECONDARY} disabled:opacity-50`}
                    >
                      {t.monitor.clearGlobalCache}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => runAction('cache_bot', () => onClearCache('bot'))}
                      className={`${BTN_SECONDARY} disabled:opacity-50`}
                    >
                      {t.monitor.clearBotCache}
                    </button>
                  </>
                )}
              </div>
            </Panel>
          )}

          {/* Scheduled Deletions Queue (Table on Desktop, Cards on Mobile) */}
          <Panel title={t.monitor.recentQueue}>
            {deletions.length === 0 ? (
              <EmptyState text={t.monitor.emptyQueue} />
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto -mx-4 sm:-mx-5">
                  <table className="w-full text-sm text-start border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200/[0.12] text-slate-300 bg-[#1a1f29]">
                        <th className="py-3 px-4 font-semibold text-start">{t.monitor.colId}</th>
                        <th className="py-3 px-4 font-semibold text-start">{t.monitor.colBot}</th>
                        <th className="py-3 px-4 font-semibold text-start">{t.monitor.colMessage}</th>
                        <th className="py-3 px-4 font-semibold text-start">{t.monitor.colRemain}</th>
                        <th className="py-3 px-4 font-semibold text-end">{t.monitor.colStatus}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/[0.1] font-mono tabular-nums">
                      {deletions.map((row) => {
                        const remain = Math.max(
                          0,
                          Number(row.deleteAt || 0) - Number(monitor.nowSec || 0),
                        );
                        const tone =
                          row.status === 'done'
                            ? 'emerald'
                            : row.status === 'failed'
                              ? 'red'
                              : 'amber';
                        return (
                          <tr key={row.id} className="hover:bg-slate-200/[0.05]">
                            <td className="py-3 px-4 text-slate-100">#{row.id}</td>
                            <td className="py-3 px-4 text-slate-300">{row.botId}</td>
                            <td className="py-3 px-4 text-slate-300">{row.messageId}</td>
                            <td className="py-3 px-4 text-amber-200">
                              {row.status === 'pending' ? `${remain}s` : '—'}
                            </td>
                            <td className="py-3 px-4 text-end">
                              <StatusBadge tone={tone}>{row.status}</StatusBadge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile List */}
                <div className="md:hidden space-y-2.5">
                  {deletions.map((row) => {
                    const remain = Math.max(
                      0,
                      Number(row.deleteAt || 0) - Number(monitor.nowSec || 0),
                    );
                    const tone =
                      row.status === 'done'
                        ? 'emerald'
                        : row.status === 'failed'
                          ? 'red'
                          : 'amber';
                    return (
                      <div
                        key={row.id}
                        className="text-sm bg-[#1a1f29] border border-slate-200/[0.12] rounded-xl p-3.5 flex items-center justify-between gap-2"
                      >
                        <div className="font-mono tabular-nums truncate text-slate-100">
                          #{row.id} • bot:{row.botId} • msg:{row.messageId}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {row.status === 'pending' && (
                            <span className="text-amber-200 font-mono tabular-nums">{remain}s</span>
                          )}
                          <StatusBadge tone={tone}>{row.status}</StatusBadge>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
