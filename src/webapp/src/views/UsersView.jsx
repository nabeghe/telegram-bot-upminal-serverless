import React, { useState } from 'react';
import { Search, Star, Ban, Eye, Download } from 'lucide-react';
import { StatusBadge, Pagination, EmptyState } from '../components/ui.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { UserDetailModal } from '../components/UserDetailModal.jsx';

export function UsersView({
  t,
  isRtl,
  users,
  usersMeta,
  canGrantSlots = true,
  canBan = true,
  canMessage = true,
  onSearchChange,
  onPageChange,
  onGrantSlot,
  onToggleBan,
  onInspectUser,
  onSendDirectMessage,
  onSetUserVip,
  onExportUsers,
}) {
  const [confirmBanUser, setConfirmBanUser] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState(null);

  const handleOpenDetail = async (user) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailData(null);
    try {
      const res = await onInspectUser?.(user.chatId);
      setDetailData(res || null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSetVipInModal = async (chatId, days) => {
    await onSetUserVip?.(chatId, days);
    const refreshed = await onInspectUser?.(chatId);
    if (refreshed) setDetailData(refreshed);
  };

  const handleBanClick = (user) => {
    if (user.isBanned) {
      onToggleBan(user.chatId);
    } else {
      setConfirmBanUser(user);
    }
  };
  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-base font-semibold text-slate-50">{t.users.title}</h2>
          <span className="px-2.5 py-0.5 rounded-md bg-slate-200/[0.12] text-slate-200 text-xs font-mono tabular-nums">
            {usersMeta.total}
          </span>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="flex items-center gap-2.5 min-h-[44px] flex-1 sm:w-72 rounded-xl bg-[#222834] border border-slate-200/[0.16] focus-within:border-sky-300 px-3.5 transition-colors">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              className="w-full bg-transparent text-[15px] text-slate-50 placeholder:text-slate-400 outline-none py-2"
              placeholder={t.users.searchPh}
              value={usersMeta.q}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
          {onExportUsers && (
            <button
              type="button"
              onClick={onExportUsers}
              title={t.analytics.exportUsersCsv}
              className="min-h-[44px] px-3 rounded-xl bg-[#222834] hover:bg-[#2a3140] border border-slate-200/[0.16] text-slate-200 text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">CSV</span>
            </button>
          )}
        </div>
      </div>

      {users.length === 0 ? (
        <EmptyState text={t.users.empty} />
      ) : (
        <>
          {/* Desktop Data Table */}
          <div className="hidden md:block rounded-2xl bg-[#222834] border border-slate-200/[0.13] overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/[0.12] bg-[#1a1f29] text-slate-300">
                    <th className="py-3.5 px-4 font-semibold text-start">{t.users.colUser}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.users.colId}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.users.colStatus}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.users.colSlots}</th>
                    <th className="py-3.5 px-4 font-semibold text-end">{t.users.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/[0.1]">
                  {users.map((u) => (
                    <tr key={u.chatId} className="hover:bg-slate-200/[0.05] transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-50 text-[15px] truncate max-w-[220px]">
                          {u.firstName || u.username || u.chatId}
                        </div>
                        {u.username && (
                          <div className="text-xs text-slate-400 mt-0.5">@{u.username}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-300 tabular-nums">
                        {u.chatId}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5">
                          <StatusBadge
                            tone={u.status === 'active' ? 'emerald' : 'zinc'}
                            dot
                          >
                            {u.status}
                          </StatusBadge>
                          {u.isBanned && <StatusBadge tone="red">BANNED</StatusBadge>}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-200 tabular-nums">
                        +{u.extraBotSlots || 0}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-2">
                          {onInspectUser && (
                            <button
                              type="button"
                              title={t.users.detailTitle}
                              onClick={() => handleOpenDetail(u)}
                              className="w-9 h-9 rounded-xl bg-slate-200/[0.08] hover:bg-slate-200/[0.16] border border-slate-200/[0.14] text-slate-200 flex items-center justify-center cursor-pointer"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                          )}
                          {canGrantSlots && (
                            <button
                              type="button"
                              aria-label={`${t.users.slots} +1`}
                              title={`${t.users.slots} +1`}
                              onClick={() => onGrantSlot(u.chatId)}
                              className="min-h-[36px] px-3 py-1 rounded-xl bg-amber-500/18 hover:bg-amber-500/28 border border-amber-400/35 text-amber-200 text-sm font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Star className="w-3.5 h-3.5" />
                              <span>+1</span>
                            </button>
                          )}
                          {canBan && (
                            <button
                              type="button"
                              onClick={() => handleBanClick(u)}
                              className={`min-h-[36px] px-3 py-1 rounded-xl border text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                                u.isBanned
                                  ? 'bg-emerald-500/18 hover:bg-emerald-500/28 border-emerald-400/35 text-emerald-200'
                                  : 'bg-red-500/18 hover:bg-red-500/28 border-red-400/35 text-red-200'
                              }`}
                            >
                              <Ban className="w-3.5 h-3.5" />
                              <span>{u.isBanned ? t.users.unban : t.users.ban}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List */}
          <div className="md:hidden space-y-3">
            {users.map((u) => (
              <div
                key={u.chatId}
                className="rounded-2xl bg-[#222834] border border-slate-200/[0.13] p-4 flex items-center justify-between gap-3 shadow-sm"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[15px] text-slate-50 truncate">
                    {u.firstName || u.username || u.chatId}
                  </div>
                  <div className="text-sm text-slate-300 mt-1 tabular-nums">
                    ID: {u.chatId} • {u.status} • {t.users.slots}: {u.extraBotSlots || 0}
                    {u.isBanned ? ' • BANNED' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onInspectUser && (
                    <button
                      type="button"
                      title={t.users.detailTitle}
                      onClick={() => handleOpenDetail(u)}
                      className="w-9 h-9 rounded-xl bg-slate-200/[0.08] border border-slate-200/[0.14] text-slate-200 flex items-center justify-center"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  )}
                  {canGrantSlots && (
                    <button
                      type="button"
                      aria-label={`${t.users.slots} +1`}
                      onClick={() => onGrantSlot(u.chatId)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-500/18 border border-amber-400/35 text-amber-200 text-sm font-semibold inline-flex items-center gap-1"
                    >
                      <Star className="w-3.5 h-3.5" />
                      +1
                    </button>
                  )}
                  {canBan && (
                    <button
                      type="button"
                      onClick={() => handleBanClick(u)}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-sm font-semibold inline-flex items-center gap-1 ${
                        u.isBanned
                          ? 'bg-emerald-500/18 border-emerald-400/35 text-emerald-200'
                          : 'bg-red-500/18 border-red-400/35 text-red-200'
                      }`}
                    >
                      <Ban className="w-3.5 h-3.5" />
                      {u.isBanned ? t.users.unban : t.users.ban}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <Pagination
        page={usersMeta.page}
        total={usersMeta.total}
        isRtl={isRtl}
        onChange={onPageChange}
      />

      <ConfirmDialog
        open={Boolean(confirmBanUser)}
        title={t.users.confirmBanTitle}
        description={t.users.confirmBanDesc}
        details={
          confirmBanUser && (
            <>
              <div className="font-semibold text-slate-50">
                {confirmBanUser.firstName || confirmBanUser.username || confirmBanUser.chatId}
              </div>
              <div className="font-mono text-slate-300 text-xs">
                ID: {confirmBanUser.chatId}
                {confirmBanUser.username ? ` • @${confirmBanUser.username}` : ''}
              </div>
            </>
          )
        }
        confirmLabel={t.users.confirmBanBtn}
        cancelLabel={t.bots.cancelDelete}
        busyLabel={t.users.confirmBanBtn}
        onCancel={() => setConfirmBanUser(null)}
        onConfirm={() => onToggleBan(confirmBanUser.chatId)}
      />

      <UserDetailModal
        open={detailOpen}
        t={t}
        detail={detailData}
        loading={detailLoading}
        canMessage={canMessage}
        canManageVip={canGrantSlots}
        onClose={() => setDetailOpen(false)}
        onSendMessage={onSendDirectMessage}
        onSetUserVip={handleSetVipInModal}
      />
    </div>
  );
}
