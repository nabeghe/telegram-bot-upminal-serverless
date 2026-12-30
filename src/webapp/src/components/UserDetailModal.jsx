import React, { useEffect, useRef, useState } from 'react';
import { X, Send, Crown, Bot, Star } from 'lucide-react';
import { StatusBadge, INPUT_CLS, BTN_PRIMARY, BTN_SECONDARY, BTN_DANGER } from './ui.jsx';

export function UserDetailModal({
  open,
  t,
  detail,
  loading,
  canMessage = true,
  canManageVip = true,
  onClose,
  onSendMessage,
  onSetUserVip,
}) {
  const dialogRef = useRef(null);
  const [dmText, setDmText] = useState('');
  const [sending, setSending] = useState(false);
  const [vipDays, setVipDays] = useState(30);
  const [vipBusy, setVipBusy] = useState(false);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      setDmText('');
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  const user = detail?.user;
  const bots = detail?.bots || [];
  const payments = detail?.payments || [];
  const nowSec = detail?.nowSec || Math.floor(Date.now() / 1000);
  const isVip = Boolean(user?.vipUntil && Number(user.vipUntil) > nowSec);

  const handleSend = async (e) => {
    e.preventDefault();
    if (!dmText.trim() || sending || !user) return;
    setSending(true);
    try {
      await onSendMessage(user.chatId, dmText.trim());
      setDmText('');
    } finally {
      setSending(false);
    }
  };

  const handleVipAction = async (days) => {
    if (!user || vipBusy) return;
    setVipBusy(true);
    try {
      await onSetUserVip?.(user.chatId, days);
    } finally {
      setVipBusy(false);
    }
  };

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
                {user ? user.firstName || user.username || user.chatId : t.users.detailTitle}
              </h3>
              {user && (
                <div className="text-xs font-mono text-slate-300 mt-1 flex flex-wrap items-center gap-2">
                  <span>ID: {user.chatId}</span>
                  {user.username && <span>@{user.username}</span>}
                  {isVip && (
                    <StatusBadge tone="amber">
                      <Crown className="w-3 h-3" />
                      VIP ({new Date(user.vipUntil * 1000).toISOString().slice(0, 10)})
                    </StatusBadge>
                  )}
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

          {loading || !user ? (
            <div className="py-8 text-center text-sm text-slate-300">...</div>
          ) : (
            <>
              {/* Owned Bots */}
              <div className="space-y-2">
                <div className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                  <Bot className="w-4 h-4 text-sky-300" />
                  <span>{t.users.ownedBots} ({bots.length})</span>
                </div>
                {bots.length === 0 ? (
                  <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3 text-sm text-slate-400">
                    {t.bots.empty}
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {bots.map((b) => (
                      <div
                        key={b.botId}
                        className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] px-3 py-2 flex items-center justify-between gap-2 text-sm"
                      >
                        <span className="font-mono text-slate-100 truncate">@{b.username}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <StatusBadge tone="zinc">{b.role}</StatusBadge>
                          <StatusBadge tone={b.status === 'active' ? 'emerald' : 'amber'}>
                            {b.status}
                          </StatusBadge>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Stars Payments */}
              <div className="space-y-2">
                <div className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                  <Star className="w-4 h-4 text-amber-300" />
                  <span>{t.users.paymentsTitle} ({payments.length})</span>
                </div>
                {payments.length === 0 ? (
                  <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3 text-sm text-slate-400">
                    —
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {payments.map((p) => (
                      <div
                        key={p.id}
                        className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] px-3 py-2 flex items-center justify-between gap-2 text-xs font-mono"
                      >
                        <span className="text-slate-300 truncate">{p.payload || p.chargeId}</span>
                        <StatusBadge tone="amber">{p.amount} XTR</StatusBadge>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* VIP Management */}
              {canManageVip && onSetUserVip && (
                <div className="space-y-2.5 pt-2 border-t border-slate-200/[0.12]">
                  <div className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                    <Crown className="w-4 h-4 text-amber-300" />
                    <span>{t.users.vipManageTitle}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={vipBusy}
                      onClick={() => handleVipAction(30)}
                      className={BTN_SECONDARY}
                    >
                      {t.users.grantVip30}
                    </button>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        value={vipDays}
                        onChange={(e) => setVipDays(Math.max(1, Number(e.target.value) || 1))}
                        className={`${INPUT_CLS} !w-20 font-mono tabular-nums`}
                      />
                      <button
                        type="button"
                        disabled={vipBusy}
                        onClick={() => handleVipAction(vipDays)}
                        className={BTN_PRIMARY}
                      >
                        {t.users.grantVipCustom}
                      </button>
                    </div>
                    {isVip && (
                      <button
                        type="button"
                        disabled={vipBusy}
                        onClick={() => handleVipAction(0)}
                        className={BTN_DANGER}
                      >
                        {t.users.revokeVip}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Direct Message Box */}
              {canMessage && (
                <form onSubmit={handleSend} className="space-y-2.5 pt-2 border-t border-slate-200/[0.12]">
                  <label className="block text-sm font-semibold text-slate-200">
                    {t.users.dmTitle}
                  </label>
                  <textarea
                    rows="3"
                    className={INPUT_CLS}
                    placeholder={t.users.dmPlaceholder}
                    value={dmText}
                    onChange={(e) => setDmText(e.target.value)}
                    required
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={sending || !dmText.trim()}
                      className={BTN_PRIMARY}
                    >
                      <Send className="w-4 h-4" />
                      <span>{t.users.dmSend}</span>
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      )}
    </dialog>
  );
}
