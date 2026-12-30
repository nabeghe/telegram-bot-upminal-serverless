import React, { useState } from 'react';
import { Search, PlayCircle, PauseCircle, Trash2, Eye, Download } from 'lucide-react';
import { StatusBadge, Pagination, EmptyState } from '../components/ui.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { BotDetailModal } from '../components/BotDetailModal.jsx';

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
  onInspectBot,
  onExportBots,
}) {
  const [confirmBot, setConfirmBot] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState(null);

  const handleOpenDetail = async (bot) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailData(null);
    try {
      const res = await onInspectBot?.(bot.botId);
      setDetailData(res || null);
    } finally {
      setDetailLoading(false);
    }
  };
  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-base font-semibold text-slate-50">{t.bots.title}</h2>
          <span className="px-2.5 py-0.5 rounded-md bg-slate-200/[0.12] text-slate-200 text-xs font-mono tabular-nums">
            {botsMeta.total}
          </span>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="flex items-center gap-2.5 min-h-[44px] flex-1 sm:w-72 rounded-xl bg-[#222834] border border-slate-200/[0.16] focus-within:border-sky-300 px-3.5 transition-colors">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              className="w-full bg-transparent text-[15px] text-slate-50 placeholder:text-slate-400 outline-none py-2"
              placeholder={t.bots.searchPh}
              value={botsMeta.q}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
          {onExportBots && (
            <button
              type="button"
              onClick={onExportBots}
              title={t.analytics.exportBotsCsv}
              className="min-h-[44px] px-3 rounded-xl bg-[#222834] hover:bg-[#2a3140] border border-slate-200/[0.16] text-slate-200 text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">CSV</span>
            </button>
          )}
        </div>
      </div>

      {bots.length === 0 ? (
        <EmptyState text={t.bots.empty} />
      ) : (
        <>
          {/* Desktop Data Table */}
          <div className="hidden md:block rounded-2xl bg-[#222834] border border-slate-200/[0.13] overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/[0.12] bg-[#1a1f29] text-slate-300">
                    <th className="py-3.5 px-4 font-semibold text-start">{t.bots.colBot}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.bots.colRole}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.bots.colOwner}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.bots.colMetrics}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.bots.colStatus}</th>
                    <th className="py-3.5 px-4 font-semibold text-end">{t.bots.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/[0.1]">
                  {bots.map((b) => {
                    const isSuspended = b.status === 'suspended';
                    return (
                      <tr key={b.botId} className="hover:bg-slate-200/[0.05] transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-50 text-[15px]">
                            @{b.username}
                          </div>
                          <div className="text-xs font-mono text-slate-400 tabular-nums mt-0.5">
                            {b.botId}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusBadge tone="zinc">
                            {b.role === 'relay' ? t.bots.roleRelay : t.bots.roleUploader}
                          </StatusBadge>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-300 tabular-nums">
                          {b.ownerUserId}
                        </td>
                        <td className="py-3.5 px-4 text-slate-200 tabular-nums">
                          <span>{b.usersCount ?? 0} {t.bots.users}</span>
                          <span className="text-slate-500 mx-1.5">•</span>
                          <span>{b.filesCount} {t.bots.files}</span>
                          <span className="text-slate-500 mx-1.5">•</span>
                          <span>{b.downloadsCount} {t.bots.downloads}</span>
                        </td>
                        <td className="py-3.5 px-4">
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
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-end gap-2">
                            {onInspectBot && (
                              <button
                                type="button"
                                onClick={() => handleOpenDetail(b)}
                                title={t.bots.detailTitle}
                                className="w-9 h-9 rounded-xl bg-slate-200/[0.08] hover:bg-slate-200/[0.16] border border-slate-200/[0.14] text-slate-200 flex items-center justify-center cursor-pointer"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                            )}
                            {canSuspend && (
                              <button
                                type="button"
                                onClick={() => onToggleSuspend(b.botId)}
                                title={isSuspended ? t.bots.unsuspend : t.bots.suspend}
                                className="w-9 h-9 rounded-xl bg-amber-500/18 hover:bg-amber-500/28 border border-amber-400/35 text-amber-200 flex items-center justify-center cursor-pointer"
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
                                className="w-9 h-9 rounded-xl bg-red-500/18 hover:bg-red-500/28 border border-red-400/35 text-red-200 flex items-center justify-center cursor-pointer"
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
          <div className="md:hidden space-y-3">
            {bots.map((b) => {
              const isSuspended = b.status === 'suspended';
              return (
                <div
                  key={b.botId}
                  className="rounded-2xl bg-[#222834] border border-slate-200/[0.13] p-4 flex items-center justify-between gap-3 shadow-sm"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[15px] text-slate-50 flex items-center gap-2">
                      <span className="truncate">@{b.username}</span>
                      <StatusBadge tone="zinc">
                        {b.role === 'relay' ? t.bots.roleRelay : t.bots.roleUploader}
                      </StatusBadge>
                    </div>
                    <div className="text-sm text-slate-300 mt-1.5 tabular-nums">
                      {t.bots.owner}: {b.ownerUserId} • {t.bots.users}: {b.usersCount ?? 0} •{' '}
                      {t.bots.files}: {b.filesCount} • {t.bots.downloads}: {b.downloadsCount}
                    </div>
                    <div className="mt-2">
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
                  <div className="flex items-center gap-2 shrink-0">
                    {onInspectBot && (
                      <button
                        type="button"
                        onClick={() => handleOpenDetail(b)}
                        className="w-10 h-10 rounded-xl bg-slate-200/[0.08] border border-slate-200/[0.14] text-slate-200 flex items-center justify-center"
                        title={t.bots.detailTitle}
                      >
                        <Eye className="w-5 h-5" />
                      </button>
                    )}
                    {canSuspend && (
                      <button
                        type="button"
                        onClick={() => onToggleSuspend(b.botId)}
                        className="w-10 h-10 rounded-xl bg-amber-500/18 border border-amber-400/35 text-amber-200 flex items-center justify-center"
                        title={isSuspended ? t.bots.unsuspend : t.bots.suspend}
                      >
                        {isSuspended ? (
                          <PlayCircle className="w-5 h-5" />
                        ) : (
                          <PauseCircle className="w-5 h-5" />
                        )}
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmBot(b)}
                        className="w-10 h-10 rounded-xl bg-red-500/18 border border-red-400/35 text-red-200 flex items-center justify-center"
                        title={t.bots.delete}
                      >
                        <Trash2 className="w-5 h-5" />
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
              <div className="font-semibold text-slate-50">@{confirmBot.username}</div>
              <div className="font-mono text-slate-300 tabular-nums text-xs">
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

      <BotDetailModal
        open={detailOpen}
        t={t}
        detail={detailData}
        loading={detailLoading}
        onClose={() => setDetailOpen(false)}
      />
    </div>
  );
}
