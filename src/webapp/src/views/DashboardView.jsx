import React from 'react';
import { ArrowUpLeft, ArrowUpRight } from 'lucide-react';
import { KpiCard } from '../components/ui.jsx';

export function DashboardView({ t, isRtl, stats, menuSections, onNavigate }) {
  if (!stats) return null;

  const pollerOnline = Boolean(stats.pollerHeartbeat?.at);
  const OpenArrow = isRtl ? ArrowUpLeft : ArrowUpRight;

  return (
    <div className="space-y-6">
      {/* Primary KPI Strip */}
      <section aria-label="Overview stats" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label={t.stats.users}
          value={stats.totalUsers}
          sub={`${stats.activeUsers} ${t.stats.activeUsers} • ${stats.blockedUsers ?? 0} ${t.stats.blockedUsers}`}
        />
        <KpiCard
          label={t.stats.bots}
          value={stats.totalBots}
          sub={`${stats.activeBots} ${t.stats.activeBots}`}
        />
        <KpiCard
          label={t.stats.files}
          value={stats.totalFiles}
          sub={`${stats.totalDownloads} ${t.stats.downloads}`}
        />
        <KpiCard
          label={t.stats.poller}
          value={pollerOnline ? t.online : t.idle}
          sub={`${stats.pendingDeletions} ${t.stats.deletions}`}
          statusTone={pollerOnline ? 'emerald' : 'amber'}
        />
      </section>

      {/* Architectural Section Directory */}
      <section aria-label={t.navTitle} className="space-y-3">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-xs font-medium text-zinc-400">{t.navTitle}</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {menuSections
            .filter((item) => item.inHub)
            .map(({ id, label, desc, icon: Icon, badge }) => (
              <button
                key={id}
                type="button"
                onClick={() => onNavigate(id)}
                className="group text-start rounded-xl bg-[#111114] hover:bg-[#16161b] border border-white/[0.08] hover:border-white/[0.15] p-4 flex flex-col justify-between gap-3 transition-colors cursor-pointer"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="w-9 h-9 rounded-lg bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-zinc-300 group-hover:text-zinc-50 group-hover:border-white/[0.15] transition-colors shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {badge && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.06] text-zinc-300 text-[11px] font-mono tabular-nums">
                        {badge}
                      </span>
                    )}
                    <OpenArrow className="w-4 h-4 text-zinc-600 group-hover:text-zinc-300 transition-colors" />
                  </div>
                </div>

                <div>
                  <div className="font-semibold text-sm text-zinc-100">{label}</div>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed line-clamp-2">{desc}</p>
                </div>
              </button>
            ))}
        </div>
      </section>
    </div>
  );
}
