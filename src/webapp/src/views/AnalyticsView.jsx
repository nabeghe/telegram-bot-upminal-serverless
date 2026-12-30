import React from 'react';
import { Download, TrendingUp, Star, Bot, FileText } from 'lucide-react';
import { Panel, KpiCard, StatusBadge, EmptyState, BTN_SECONDARY } from '../components/ui.jsx';

function MiniBarChart({ series, field, colorClass = 'bg-sky-400', label }) {
  const values = (series || []).map((d) => Number(d[field] || 0));
  const maxVal = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);

  return (
    <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-100">{label}</span>
        <span className="text-base font-bold font-mono tabular-nums text-slate-50">{total}</span>
      </div>
      <div className="flex items-end gap-1 h-28 pt-2">
        {(series || []).map((d) => {
          const v = Number(d[field] || 0);
          const pct = Math.max(v > 0 ? 8 : 2, Math.round((v / maxVal) * 100));
          return (
            <div
              key={d.date}
              title={`${d.date}: ${v}`}
              className="flex-1 h-full flex flex-col justify-end group"
            >
              <div
                className={`w-full rounded-t transition-all ${v > 0 ? colorClass : 'bg-slate-200/[0.1]'}`}
                style={{ height: `${pct}%` }}
              />
            </div>
          );
        })}
      </div>
      {series && series.length > 0 && (
        <div className="flex items-center justify-between text-xs font-mono text-slate-400 tabular-nums">
          <span>{series[0].date.slice(5)}</span>
          <span>{series[series.length - 1].date.slice(5)}</span>
        </div>
      )}
    </div>
  );
}

export function AnalyticsView({
  t,
  analytics,
  days,
  onChangeDays,
  onExportReport,
}) {
  const series = analytics?.series || [];
  const topBots = analytics?.topBots || [];
  const topFiles = analytics?.topFiles || [];

  const totalUsers = series.reduce((a, d) => a + Number(d.users || 0), 0);
  const totalBots = series.reduce((a, d) => a + Number(d.bots || 0), 0);
  const totalFiles = series.reduce((a, d) => a + Number(d.files || 0), 0);
  const totalStars = series.reduce((a, d) => a + Number(d.stars || 0), 0);

  return (
    <div className="space-y-5">
      {/* Top Toolbar: Period Switcher & Export */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-sky-300" />
          <h2 className="text-base font-semibold text-slate-50">{t.analytics.title}</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-[#222834] border border-slate-200/[0.14] p-1">
            {[7, 30].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => onChangeDays(d)}
                className={`px-3 py-1 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                  days === d
                    ? 'bg-slate-100 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {d === 7 ? t.analytics.days7 : t.analytics.days30}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Period Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard label={t.analytics.newUsers} value={totalUsers} />
        <KpiCard label={t.analytics.newBots} value={totalBots} />
        <KpiCard label={t.analytics.newFiles} value={totalFiles} />
        <KpiCard label={t.analytics.starsRevenue} value={`${totalStars} XTR`} statusTone="amber" />
      </div>

      {/* Daily Charts */}
      <Panel title={t.analytics.chartsTitle}>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <MiniBarChart
            series={series}
            field="users"
            colorClass="bg-sky-400"
            label={t.analytics.newUsers}
          />
          <MiniBarChart
            series={series}
            field="files"
            colorClass="bg-emerald-400"
            label={t.analytics.newFiles}
          />
          <MiniBarChart
            series={series}
            field="stars"
            colorClass="bg-amber-400"
            label={t.analytics.starsRevenue}
          />
        </div>
      </Panel>

      {/* Leaderboards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <Panel title={t.analytics.topBotsTitle}>
          {topBots.length === 0 ? (
            <EmptyState text={t.bots.empty} />
          ) : (
            <div className="space-y-2">
              {topBots.map((b, idx) => (
                <div
                  key={b.botId}
                  className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] px-3.5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xs font-mono text-slate-400 w-6">#{idx + 1}</span>
                    <Bot className="w-4 h-4 text-sky-300 shrink-0" />
                    <span className="font-semibold text-sm text-slate-100 truncate">
                      @{b.username}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-xs font-mono tabular-nums text-slate-300">
                    <span>{b.filesCount || 0} {t.bots.files}</span>
                    <StatusBadge tone="emerald">{b.downloadsCount || 0} DL</StatusBadge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title={t.analytics.topFilesTitle}>
          {topFiles.length === 0 ? (
            <EmptyState text={t.analytics.emptyFiles} />
          ) : (
            <div className="space-y-2">
              {topFiles.map((f, idx) => (
                <div
                  key={f.id}
                  className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] px-3.5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xs font-mono text-slate-400 w-6">#{idx + 1}</span>
                    <FileText className="w-4 h-4 text-emerald-300 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-100 truncate">
                        {f.fileName || f.secret}
                      </div>
                      <div className="text-xs text-slate-400 truncate">
                        @{f.botUsername || '—'} • {f.mediaType}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {Number(f.starPrice || 0) > 0 && (
                      <StatusBadge tone="amber">
                        <Star className="w-3 h-3" /> {f.starPrice}
                      </StatusBadge>
                    )}
                    <StatusBadge tone="zinc">{f.downloadCount || 0} DL</StatusBadge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {/* Report Export Strip */}
      <Panel title={t.analytics.exportTitle} subtitle={t.analytics.exportSubtitle}>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => onExportReport('users', 'csv')}
            className={BTN_SECONDARY}
          >
            <Download className="w-4 h-4" />
            <span>{t.analytics.exportUsersCsv}</span>
          </button>
          <button
            type="button"
            onClick={() => onExportReport('bots', 'csv')}
            className={BTN_SECONDARY}
          >
            <Download className="w-4 h-4" />
            <span>{t.analytics.exportBotsCsv}</span>
          </button>
          <button
            type="button"
            onClick={() => onExportReport('payments', 'csv')}
            className={BTN_SECONDARY}
          >
            <Download className="w-4 h-4" />
            <span>{t.analytics.exportPaymentsCsv}</span>
          </button>
          <button
            type="button"
            onClick={() => onExportReport('payments', 'json')}
            className={BTN_SECONDARY}
          >
            <Download className="w-4 h-4" />
            <span>{t.analytics.exportPaymentsJson}</span>
          </button>
        </div>
      </Panel>
    </div>
  );
}
