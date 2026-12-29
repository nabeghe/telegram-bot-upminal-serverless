import React from 'react';
import { Send, XCircle } from 'lucide-react';
import { Panel, StatusBadge, EmptyState, INPUT_CLS, BTN_PRIMARY } from '../components/ui.jsx';

export function BroadcastView({
  t,
  broadcastData,
  broadcastForm,
  setBroadcastForm,
  onStartBroadcast,
  onCancelBroadcast,
}) {
  const jobs = broadcastData.jobs || [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Composer Panel */}
      <div className="lg:col-span-5">
        <Panel title={t.broadcast.title} subtitle={t.broadcast.subtitle}>
          <form onSubmit={onStartBroadcast} className="space-y-3">
            <select
              className={INPUT_CLS}
              value={broadcastForm.targetType}
              onChange={(e) => setBroadcastForm({ ...broadcastForm, targetType: e.target.value })}
            >
              <option value="manager">
                {t.broadcast.targetManager} ({broadcastData.managerReachable} {t.broadcast.reachable})
              </option>
              <option value="all_bots">
                {t.broadcast.targetAllBots} ({broadcastData.allBotsReachableTotal}{' '}
                {t.broadcast.reachable})
              </option>
              <option value="single_bot">{t.broadcast.targetSingleBot}</option>
            </select>

            {broadcastForm.targetType === 'single_bot' && (
              <select
                className={INPUT_CLS}
                value={broadcastForm.targetBotId}
                onChange={(e) =>
                  setBroadcastForm({ ...broadcastForm, targetBotId: e.target.value })
                }
                required
              >
                <option value="">{t.broadcast.selectBot}</option>
                {(broadcastData.bots || []).map((b) => (
                  <option key={b.botId} value={b.botId}>
                    @{b.username} — {b.reachableUsers} {t.broadcast.reachable} ({b.status})
                  </option>
                ))}
              </select>
            )}

            <textarea
              rows="5"
              className={INPUT_CLS}
              placeholder={t.broadcast.textPh}
              value={broadcastForm.text}
              onChange={(e) => setBroadcastForm({ ...broadcastForm, text: e.target.value })}
              required
            />

            <button type="submit" className={`w-full ${BTN_PRIMARY}`}>
              <Send className="w-4 h-4" />
              <span>{t.broadcast.send}</span>
            </button>
          </form>
        </Panel>
      </div>

      {/* Jobs History Panel */}
      <div className="lg:col-span-7">
        <Panel title={t.broadcast.history}>
          {jobs.length === 0 ? (
            <EmptyState text={t.broadcast.empty} />
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => {
                const total = Math.max(1, Number(job.totalRecipients || 0));
                const processed =
                  Number(job.sentCount || 0) +
                  Number(job.blockedCount || 0) +
                  Number(job.failedCount || 0);
                const pct = Math.min(100, Math.round((processed / total) * 100));
                const tone =
                  job.status === 'completed'
                    ? 'emerald'
                    : job.status === 'cancelled' || job.status === 'failed'
                      ? 'red'
                      : 'amber';

                return (
                  <div
                    key={job.id}
                    className="rounded-lg bg-[#0a0a0d] border border-white/[0.07] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-zinc-200 font-mono tabular-nums">
                        #{job.id} • {job.targetType}
                        {job.targetBotId ? ` (${job.targetBotId})` : ''}
                      </span>
                      <StatusBadge tone={tone}>{job.status}</StatusBadge>
                    </div>

                    <div className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                      {job.text}
                    </div>

                    {/* Progress bar */}
                    <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full bg-zinc-200 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums">
                      <div className="flex items-center gap-3 font-mono text-[11px]">
                        <span className="text-emerald-400">
                          ✓ {job.sentCount}/{job.totalRecipients}
                        </span>
                        <span className="text-zinc-500">blocked: {job.blockedCount}</span>
                        <span className="text-red-400">err: {job.failedCount}</span>
                      </div>
                      {(job.status === 'queued' || job.status === 'running') && (
                        <button
                          type="button"
                          onClick={() => onCancelBroadcast(job.id)}
                          className="text-red-400 hover:text-red-300 inline-flex items-center gap-1 font-medium cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{t.broadcast.cancel}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
