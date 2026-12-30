import React, { useState } from 'react';
import { Search, PlayCircle, PauseCircle, Trash2 } from 'lucide-react';
import { StatusBadge, Pagination, EmptyState } from '../components/ui.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';

export function BotsView({
  t,
  isRtl,
  bots,
  botsMeta,
  canSuspend = true,
  canDelete = true,
  onSearchChange,
  onPageChange,
  onToggleSuspend,
  onDelete,
}) {
  const [confirmBot, setConfirmBot] = useState(null);
  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-zinc-100">{t.bots.title}</h2>
          <span className="px-2 py-0.5 rounded bg-white/[0.06] text-zinc-400 text-xs font-mono tabular-nums">
            {botsMeta.total}
          </span>
        </div>

        <div className="flex items-center gap-2.5 min-h-[40px] w-full sm:w-80 rounded-lg bg-[#111114] border border-white/[0.09] focus-within:border-zinc-400 px-3 transition-colors">
          <Search className="w-4 h-4 text-zinc-500 shrink-0" />
          <input
            className="w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 outline-none py-1.5"
            placeholder={t.bots.searchPh}
            value={botsMeta.q}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
      </div>

      {bots.length === 0 ? (
        <EmptyState text={t.bots.empty} />
      ) : (
        <>
          {/* Desktop Data Table */}
          <div className="hidden md:block rounded-xl bg-[#111114] border border-white/[0.08] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.07] bg-[#0a0a0d] text-zinc-500">
                    <th className="py-3 px-4 font-medium text-start">{t.bots.colBot}</th>
                    <th className="py-3 px-4 font-medium text-start">{t.bots.colRole}</th>
                    <th className="py-3 px-4 font-medium text-start">{t.bots.colOwner}</th>
                    <th className="py-3 px-4 font-medium text-start">{t.bots.colMetrics}</th>
                    <th className="py-3 px-4 font-medium text-start">{t.bots.colStatus}</th>
                    <th className="py-3 px-4 font-medium text-end">{t.bots.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {bots.map((b) => {
                    const isSuspended = b.status === 'suspended';
                    return (
                      <tr key={b.botId} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-zinc-100 text-[13px]">
                            @{b.username}
                          </div>
                          <div className="text-[11px] font-mono text-zinc-500 tabular-nums">
                            {b.botId}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone="zinc">
                            {b.role === 'relay' ? t.bots.roleRelay : t.bots.roleUploader}
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-4 font-mono text-zinc-400 tabular-nums">
                          {b.ownerUserId}
                        </td>
                        <td className="py-3 px-4 text-zinc-300 tabular-nums">
                          <span>{b.usersCount ?? 0} {t.bots.users}</span>
                          <span className="text-zinc-600 mx-1.5">•</span>
                          <span>{b.filesCount} {t.bots.files}</span>
                          <span className="text-zinc-600 mx-1.5">•</span>
                          <span>{b.downloadsCount} {t.bots.downloads}</span>
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge
                            tone={
                              b.status === 'active'
                                ? 'emerald'
                                : b.status === 'revoked'
                                  ? 'red'
                                  : 'amber'
                            }
                            dot
                          >
                            {b.status}
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            {canSuspend && (
                              <button
                                type="button"
                                onClick={() => onToggleSuspend(b.botId)}
                                title={isSuspended ? t.bots.unsuspend : t.bots.suspend}
                                className="w-8 h-8 rounded-lg bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/25 text-amber-300 flex items-center justify-center cursor-pointer"
                              >
                                {isSuspended ? (
                                  <PlayCircle className="w-4 h-4" />
                                ) : (
                                  <PauseCircle className="w-4 h-4" />
                                )}
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setConfirmBot(b)}
                                title={t.bots.delete}
                                className="w-8 h-8 rounded-lg bg-red-500/12 hover:bg-red-500/20 border border-red-500/25 text-red-400 flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List */}
          <div className="md:hidden space-y-2.5">
            {bots.map((b) => {
              const isSuspended = b.status === 'suspended';
              return (
                <div
                  key={b.botId}
                  className="rounded-xl bg-[#111114] border border-white/[0.08] p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-zinc-100 flex items-center gap-2">
                      <span className="truncate">@{b.username}</span>
                      <StatusBadge tone="zinc">
                        {b.role === 'relay' ? t.bots.roleRelay : t.bots.roleUploader}
                      </StatusBadge>
                    </div>
                    <div className="text-xs text-zinc-400 mt-1 tabular-nums">
                      {t.bots.owner}: {b.ownerUserId} • {t.bots.users}: {b.usersCount ?? 0} •{' '}
                      {t.bots.files}: {b.filesCount} • {t.bots.downloads}: {b.downloadsCount}
                    </div>
                    <div className="mt-1.5">
                      <StatusBadge
                        tone={
                          b.status === 'active'
                            ? 'emerald'
                            : b.status === 'revoked'
                              ? 'red'
                              : 'amber'
                        }
                        dot
                      >
                        {b.status}
                      </StatusBadge>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {canSuspend && (
                      <button
                        type="button"
                        onClick={() => onToggleSuspend(b.botId)}
                        className="w-9 h-9 rounded-lg bg-amber-500/12 border border-amber-500/25 text-amber-300 flex items-center justify-center"
                        title={isSuspended ? t.bots.unsuspend : t.bots.suspend}
                      >
                        {isSuspended ? (
                          <PlayCircle className="w-4 h-4" />
                        ) : (
                          <PauseCircle className="w-4 h-4" />
                        )}
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmBot(b)}
                        className="w-9 h-9 rounded-lg bg-red-500/12 border border-red-500/25 text-red-400 flex items-center justify-center"
                        title={t.bots.delete}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <Pagination
        page={botsMeta.page}
        total={botsMeta.total}
        isRtl={isRtl}
        onChange={onPageChange}
      />

      <ConfirmDialog
        open={Boolean(confirmBot)}
        title={t.bots.confirmDeleteTitle}
        description={t.bots.confirmDeleteDesc}
        details={
          confirmBot && (
            <>
              <div className="font-semibold text-zinc-100">@{confirmBot.username}</div>
              <div className="font-mono text-zinc-400 tabular-nums">
                ID: {confirmBot.botId} • {confirmBot.filesCount ?? 0} {t.bots.files} •{' '}
                {confirmBot.usersCount ?? 0} {t.bots.users}
              </div>
            </>
          )
        }
        confirmLabel={t.bots.confirmDeleteBtn}
        cancelLabel={t.bots.cancelDelete}
        busyLabel={t.bots.deleting}
        onCancel={() => setConfirmBot(null)}
        onConfirm={() => onDelete(confirmBot.botId)}
      />
    </div>
  );
}
