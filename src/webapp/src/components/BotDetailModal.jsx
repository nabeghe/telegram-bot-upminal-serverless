import React, { useEffect, useRef } from 'react';
import { X, Star, HardDrive, Shield, FileText } from 'lucide-react';
import { StatusBadge } from './ui.jsx';

export function BotDetailModal({ open, t, detail, loading, onClose }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  const bot = detail?.bot;
  const owner = detail?.owner;
  const vaults = detail?.vaults || [];
  const subAdmins = detail?.subAdmins || [];
  const recentFiles = detail?.recentFiles || [];

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose?.();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-2xl rounded-2xl bg-[#222834] border border-slate-200/[0.16] p-0 text-slate-50 shadow-2xl backdrop:bg-slate-950/65 backdrop:backdrop-blur-xs max-h-[88svh] overflow-y-auto"
    >
      {open && (
        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200/[0.12] pb-4">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-50 truncate">
                {bot ? `@${bot.username}` : t.bots.detailTitle}
              </h3>
              {bot && (
                <div className="text-xs font-mono text-slate-300 mt-1 flex flex-wrap items-center gap-2">
                  <span>ID: {bot.botId}</span>
                  <span>
                    {t.bots.owner}: {owner?.username ? `@${owner.username}` : bot.ownerUserId}
                  </span>
                  <StatusBadge tone={bot.status === 'active' ? 'emerald' : 'amber'} dot>
                    {bot.status}
                  </StatusBadge>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-slate-200/[0.1] hover:bg-slate-200/[0.18] text-slate-100 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {loading || !bot ? (
            <div className="py-8 text-center text-sm text-slate-300">...</div>
          ) : (
            <>
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3">
                  <div className="text-xs text-slate-400">{t.bots.users}</div>
                  <div className="text-lg font-bold font-mono text-slate-50 mt-0.5">
                    {detail.totalUsers || 0}
                  </div>
                </div>
                <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3">
                  <div className="text-xs text-slate-400">{t.bots.batchesCount}</div>
                  <div className="text-lg font-bold font-mono text-slate-50 mt-0.5">
                    {detail.totalBatches || 0}
                  </div>
                </div>
                <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3">
                  <div className="text-xs text-slate-400">{t.bots.vaultsCount}</div>
                  <div className="text-lg font-bold font-mono text-slate-50 mt-0.5">
                    {vaults.length}
                  </div>
                </div>
                <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3">
                  <div className="text-xs text-slate-400">{t.bots.starsEarned}</div>
                  <div className="text-lg font-bold font-mono text-amber-200 mt-0.5">
                    {detail.starsEarned || 0} XTR
                  </div>
                </div>
              </div>

              {/* Vaults & Sub-Admins */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <div className="text-sm font-semibold text-slate-200 flex items-center gap-1.5">
                    <HardDrive className="w-4 h-4 text-sky-300" />
                    <span>{t.bots.vaultsCount} ({vaults.length})</span>
                  </div>
                  <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3 space-y-1.5 text-xs">
                    {vaults.length === 0 ? (
                      <span className="text-slate-400">PV Default</span>
                    ) : (
                      vaults.map((v) => (
                        <div key={v.id} className="flex items-center justify-between gap-2">
                          <span className="text-slate-200 truncate">{v.title || v.chatId}</span>
                          <StatusBadge tone={v.isActive ? 'emerald' : 'zinc'}>
                            {v.isActive ? 'ON' : 'OFF'}
                          </StatusBadge>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-semibold text-slate-200 flex items-center gap-1.5">
                    <Shield className="w-4 h-4 text-emerald-300" />
                    <span>{t.bots.subAdminsCount} ({subAdmins.length})</span>
                  </div>
                  <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3 space-y-1.5 text-xs">
                    {subAdmins.length === 0 ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      subAdmins.map((sa) => (
                        <div key={sa.userId} className="font-mono text-slate-200 truncate">
                          {sa.label ? `${sa.label} (${sa.userId})` : sa.userId}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Recent Files */}
              <div className="space-y-2">
                <div className="text-sm font-semibold text-slate-200 flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-sky-300" />
                  <span>{t.bots.recentFiles} ({recentFiles.length})</span>
                </div>
                {recentFiles.length === 0 ? (
                  <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3 text-sm text-slate-400">
                    —
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {recentFiles.map((f) => (
                      <div
                        key={f.id}
                        className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="text-slate-100 font-medium truncate">
                            {f.fileName || f.secret}
                          </div>
                          <div className="text-slate-400 font-mono">
                            {f.mediaType}{f.folder ? ` • 📂 ${f.folder}` : ''}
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
              </div>
            </>
          )}
        </div>
      )}
    </dialog>
  );
}
