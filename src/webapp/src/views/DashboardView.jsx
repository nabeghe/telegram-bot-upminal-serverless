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
      <section aria-label={t.navTitle} className="space-y-3.5">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-sm font-semibold text-slate-300">{t.navTitle}</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {menuSections
            .filter((item) => item.inHub)
            .map(({ id, label, desc, icon: Icon, badge }) => (
              <button
                key={id}
                type="button"
                onClick={() => onNavigate(id)}
                className="group text-start rounded-2xl bg-[#222834] hover:bg-[#2a3140] border border-slate-200/[0.13] hover:border-slate-200/[0.24] p-4 sm:p-5 flex flex-col justify-between gap-3.5 transition-colors cursor-pointer shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="w-10 h-10 rounded-xl bg-slate-200/[0.1] border border-slate-200/[0.15] flex items-center justify-center text-slate-200 group-hover:text-white group-hover:border-slate-200/[0.28] transition-colors shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {badge && (
                      <span className="px-2.5 py-0.5 rounded-md bg-slate-200/[0.12] text-slate-100 text-xs font-mono tabular-nums">
                        {badge}
                      </span>
                    )}
                    <OpenArrow className="w-4 h-4 text-slate-400 group-hover:text-slate-100 transition-colors" />
                  </div>
                </div>

                <div>
                  <div className="font-semibold text-base text-slate-50">{label}</div>
                  <p className="text-sm text-slate-300 mt-1 leading-relaxed line-clamp-2">{desc}</p>
                </div>
              </button>
            ))}
        </div>
      </section>
    </div>
  );
}
