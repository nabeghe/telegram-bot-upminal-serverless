import React, { useState } from 'react';
import { Search, Star, Ban } from 'lucide-react';
import { StatusBadge, Pagination, EmptyState } from '../components/ui.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';

export function UsersView({
  t,
  isRtl,
  users,
  usersMeta,
  canGrantSlots = true,
  canBan = true,
  onSearchChange,
  onPageChange,
  onGrantSlot,
  onToggleBan,
}) {
  const [confirmBanUser, setConfirmBanUser] = useState(null);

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
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-zinc-100">{t.users.title}</h2>
          <span className="px-2 py-0.5 rounded bg-white/[0.06] text-zinc-400 text-xs font-mono tabular-nums">
            {usersMeta.total}
          </span>
        </div>

        <div className="flex items-center gap-2.5 min-h-[40px] w-full sm:w-80 rounded-lg bg-[#111114] border border-white/[0.09] focus-within:border-zinc-400 px-3 transition-colors">
          <Search className="w-4 h-4 text-zinc-500 shrink-0" />
          <input
            className="w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 outline-none py-1.5"
            placeholder={t.users.searchPh}
            value={usersMeta.q}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
      </div>

      {users.length === 0 ? (
        <EmptyState text={t.users.empty} />
      ) : (
        <>
          {/* Desktop Data Table */}
          <div className="hidden md:block rounded-xl bg-[#111114] border border-white/[0.08] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.07] bg-[#0a0a0d] text-zinc-500">
                    <th className="py-3 px-4 font-medium text-start">{t.users.colUser}</th>
                    <th className="py-3 px-4 font-medium text-start">{t.users.colId}</th>
                    <th className="py-3 px-4 font-medium text-start">{t.users.colStatus}</th>
                    <th className="py-3 px-4 font-medium text-start">{t.users.colSlots}</th>
                    <th className="py-3 px-4 font-medium text-end">{t.users.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {users.map((u) => (
                    <tr key={u.chatId} className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-zinc-100 text-[13px] truncate max-w-[220px]">
                          {u.firstName || u.username || u.chatId}
                        </div>
                        {u.username && (
                          <div className="text-[11px] text-zinc-500">@{u.username}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-zinc-400 tabular-nums">
                        {u.chatId}
                      </td>
                      <td className="py-3 px-4">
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
                      <td className="py-3 px-4 font-mono text-zinc-300 tabular-nums">
                        +{u.extraBotSlots || 0}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          {canGrantSlots && (
                            <button
                              type="button"
                              aria-label={`${t.users.slots} +1`}
                              title={`${t.users.slots} +1`}
                              onClick={() => onGrantSlot(u.chatId)}
                              className="h-8 px-2.5 rounded-lg bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/25 text-amber-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Star className="w-3.5 h-3.5" />
                              <span>+1</span>
                            </button>
                          )}
                          {canBan && (
                            <button
                              type="button"
                              onClick={() => handleBanClick(u)}
                              className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                                u.isBanned
                                  ? 'bg-emerald-500/12 hover:bg-emerald-500/20 border-emerald-500/25 text-emerald-300'
                                  : 'bg-red-500/12 hover:bg-red-500/20 border-red-500/25 text-red-300'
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
          <div className="md:hidden space-y-2.5">
            {users.map((u) => (
              <div
                key={u.chatId}
                className="rounded-xl bg-[#111114] border border-white/[0.08] p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-zinc-100 truncate">
                    {u.firstName || u.username || u.chatId}
                  </div>
                  <div className="text-xs text-zinc-400 mt-1 tabular-nums">
                    ID: {u.chatId} • {u.status} • {t.users.slots}: {u.extraBotSlots || 0}
                    {u.isBanned ? ' • BANNED' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {canGrantSlots && (
                    <button
                      type="button"
                      aria-label={`${t.users.slots} +1`}
                      onClick={() => onGrantSlot(u.chatId)}
                      className="min-h-[36px] px-2.5 rounded-lg bg-amber-500/12 border border-amber-500/25 text-amber-300 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Star className="w-3.5 h-3.5" />
                      +1
                    </button>
                  )}
                  {canBan && (
                    <button
                      type="button"
                      onClick={() => handleBanClick(u)}
                      className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 ${
                        u.isBanned
                          ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-300'
                          : 'bg-red-500/12 border-red-500/25 text-red-300'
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
              <div className="font-semibold text-zinc-100">
                {confirmBanUser.firstName || confirmBanUser.username || confirmBanUser.chatId}
              </div>
              <div className="font-mono text-zinc-400">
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
    </div>
  );
}
