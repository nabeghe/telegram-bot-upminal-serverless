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
          <h2 className="text-sm font-semibold text-zinc-100">{t.monitor.title}</h2>
        </div>
        <button
          type="button"
          onClick={onToggleLive}
          className={`min-h-[36px] px-3 rounded-lg text-xs font-medium border flex items-center gap-2 transition-colors cursor-pointer ${
            liveRefresh
              ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
              : 'bg-[#111114] border-white/[0.09] text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              liveRefresh ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-600'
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
                      className="min-h-[40px] px-3.5 rounded-lg bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/25 text-amber-300 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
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
                <div className="hidden md:block overflow-x-auto -mx-4">
                  <table className="w-full text-xs text-start border-collapse">
                    <thead>
                      <tr className="border-b border-white/[0.07] text-zinc-500 bg-[#0a0a0d]">
                        <th className="py-2.5 px-4 font-medium text-start">{t.monitor.colId}</th>
                        <th className="py-2.5 px-4 font-medium text-start">{t.monitor.colBot}</th>
                        <th className="py-2.5 px-4 font-medium text-start">{t.monitor.colMessage}</th>
                        <th className="py-2.5 px-4 font-medium text-start">{t.monitor.colRemain}</th>
                        <th className="py-2.5 px-4 font-medium text-end">{t.monitor.colStatus}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] font-mono tabular-nums">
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
                          <tr key={row.id} className="hover:bg-white/[0.02]">
                            <td className="py-2.5 px-4 text-zinc-300">#{row.id}</td>
                            <td className="py-2.5 px-4 text-zinc-400">{row.botId}</td>
                            <td className="py-2.5 px-4 text-zinc-400">{row.messageId}</td>
                            <td className="py-2.5 px-4 text-amber-300">
                              {row.status === 'pending' ? `${remain}s` : '—'}
                            </td>
                            <td className="py-2.5 px-4 text-end">
                              <StatusBadge tone={tone}>{row.status}</StatusBadge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile List */}
                <div className="md:hidden space-y-2">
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
                        className="text-xs bg-[#0a0a0d] border border-white/[0.07] rounded-lg p-3 flex items-center justify-between gap-2"
                      >
                        <div className="font-mono tabular-nums truncate text-zinc-300">
                          #{row.id} • bot:{row.botId} • msg:{row.messageId}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {row.status === 'pending' && (
                            <span className="text-amber-300 font-mono tabular-nums">{remain}s</span>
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
