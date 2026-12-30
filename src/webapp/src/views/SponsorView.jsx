import React, { useRef, useState } from 'react';
import {
  Plus,
  Save,
  X,
  Pencil,
  ArrowUp,
  ArrowDown,
  Eraser,
  CheckCircle2,
  PauseCircle,
  Trash2,
} from 'lucide-react';
import { Panel, StatusBadge, EmptyState, INPUT_CLS, BTN_PRIMARY } from '../components/ui.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';

export function SponsorView({
  t,
  sponsors,
  sponsorForm,
  setSponsorForm,
  canManage = true,
  canClearCache = true,
  onAddSponsor,
  onEditSponsor,
  onCancelEditSponsor,
  onReorderSponsor,
  onToggleSponsor,
  onDeleteSponsor,
  onClearGlobalCache,
}) {
  const [confirmChannel, setConfirmChannel] = useState(null);
  const [reordering, setReordering] = useState(false);
  const formPanelRef = useRef(null);
  const isEditing = Boolean(sponsorForm.id);

  const handleStartEdit = (ch) => {
    onEditSponsor(ch);
    formPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleMove = async (id, direction) => {
    if (reordering) return;
    setReordering(true);
    try {
      await onReorderSponsor(id, direction);
    } finally {
      setReordering(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Add / Edit Sponsor Form */}
      {canManage && (
      <div className="lg:col-span-5" ref={formPanelRef}>
        <Panel
          title={isEditing ? t.sponsor.editTitle : t.sponsor.title}
          subtitle={t.sponsor.subtitle}
          action={
            canClearCache ? (
              <button
                type="button"
                onClick={onClearGlobalCache}
                className="min-h-[36px] px-3 py-1 rounded-xl bg-amber-500/18 hover:bg-amber-500/28 border border-amber-400/35 text-amber-200 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>{t.monitor.clearGlobalCache}</span>
              </button>
            ) : null
          }
        >
          <form onSubmit={onAddSponsor} className="space-y-3">
            <input
              className={INPUT_CLS}
              placeholder={t.sponsor.namePh}
              value={sponsorForm.title}
              onChange={(e) => setSponsorForm({ ...sponsorForm, title: e.target.value })}
              required
            />
            <input
              dir="ltr"
              className={INPUT_CLS}
              placeholder={t.sponsor.linkPh}
              value={sponsorForm.inviteLink}
              onChange={(e) => setSponsorForm({ ...sponsorForm, inviteLink: e.target.value })}
              required
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                className={INPUT_CLS}
                value={sponsorForm.checkMode}
                onChange={(e) => setSponsorForm({ ...sponsorForm, checkMode: e.target.value })}
              >
                <option value="real_check">{t.sponsor.modeReal}</option>
                <option value="soft_once">{t.sponsor.modeSoftOnce}</option>
                <option value="soft_cooldown">{t.sponsor.modeSoftCooldown}</option>
              </select>
              <select
                className={INPUT_CLS}
                value={sponsorForm.applyOn}
                onChange={(e) => setSponsorForm({ ...sponsorForm, applyOn: e.target.value })}
              >
                <option value="all">{t.sponsor.applyAll}</option>
                <option value="manager">{t.sponsor.applyManager}</option>
                <option value="both">{t.sponsor.applyBoth}</option>
                <option value="uploader">{t.sponsor.applyUploader}</option>
                <option value="relay">{t.sponsor.applyRelay}</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                dir="ltr"
                className={INPUT_CLS}
                placeholder={t.sponsor.chatIdPh}
                value={sponsorForm.chatId}
                onChange={(e) => setSponsorForm({ ...sponsorForm, chatId: e.target.value })}
                required={sponsorForm.checkMode === 'real_check'}
              />
              <input
                type="number"
                min="0"
                className={INPUT_CLS}
                placeholder={t.sponsor.impressionsPh}
                value={sponsorForm.targetImpressions === 0 ? '' : sponsorForm.targetImpressions}
                onChange={(e) =>
                  setSponsorForm({
                    ...sponsorForm,
                    targetImpressions: e.target.value === '' ? 0 : Number(e.target.value),
                  })
                }
              />
            </div>
            {sponsorForm.checkMode === 'soft_cooldown' && (
              <input
                type="number"
                min="1"
                className={INPUT_CLS}
                placeholder={t.sponsor.cooldownPh}
                value={sponsorForm.cooldownHours ?? 24}
                onChange={(e) =>
                  setSponsorForm({ ...sponsorForm, cooldownHours: Math.max(1, Number(e.target.value) || 1) })
                }
              />
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs text-slate-300 mb-1">{t.sponsor.startsAtLabel}</label>
                <input
                  type="datetime-local"
                  dir="ltr"
                  className={`${INPUT_CLS} font-mono text-xs`}
                  value={sponsorForm.startsAtInput || ''}
                  onChange={(e) =>
                    setSponsorForm({ ...sponsorForm, startsAtInput: e.target.value })
                  }
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">{t.sponsor.endsAtLabel}</label>
                <input
                  type="datetime-local"
                  dir="ltr"
                  className={`${INPUT_CLS} font-mono text-xs`}
                  value={sponsorForm.endsAtInput || ''}
                  onChange={(e) =>
                    setSponsorForm({ ...sponsorForm, endsAtInput: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button type="submit" className={`flex-1 ${BTN_PRIMARY}`}>
                {isEditing ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                <span>{isEditing ? t.sponsor.saveEdit : t.sponsor.save}</span>
              </button>
              {isEditing && (
                <button
                  type="button"
                  onClick={onCancelEditSponsor}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-200/[0.1] hover:bg-slate-200/[0.18] border border-slate-200/[0.16] text-slate-100 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                  <span>{t.sponsor.cancelEdit}</span>
                </button>
              )}
            </div>
          </form>
        </Panel>
      </div>
      )}

      {/* Configured Channels List */}
      <div className={canManage ? 'lg:col-span-7' : 'lg:col-span-12'}>
        <Panel title={`${t.sponsor.listTitle} (${sponsors.length})`}>
          {sponsors.length === 0 ? (
            <EmptyState text={t.sponsor.empty} />
          ) : (
            <div className="space-y-2.5">
              {sponsors.map((ch, idx) => {
                const isSelected = sponsorForm.id === ch.id;
                return (
                  <div
                    key={ch.id}
                    className={`rounded-xl border p-4 flex items-center justify-between gap-3 transition-colors ${
                      isSelected
                        ? 'bg-sky-500/[0.12] border-sky-400/50'
                        : 'bg-[#1a1f29] border-slate-200/[0.12]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-mono text-slate-400 shrink-0">
                          #{idx + 1}
                        </span>
                        <span className="font-semibold text-[15px] text-slate-50 truncate">
                          {ch.title}
                        </span>
                        <StatusBadge tone={ch.isActive ? 'emerald' : 'zinc'} dot>
                          {ch.checkMode}
                        </StatusBadge>
                      </div>
                      <div className="text-sm text-slate-300 truncate mt-1">{ch.inviteLink}</div>
                      <div className="text-xs text-slate-300 mt-2.5 flex flex-wrap items-center gap-2 tabular-nums">
                        <StatusBadge tone="zinc">
                          {ch.applyOn === 'all'
                            ? t.sponsor.applyAll
                            : ch.applyOn === 'manager'
                              ? t.sponsor.applyManager
                              : ch.applyOn === 'uploader'
                                ? t.sponsor.applyUploader
                                : ch.applyOn === 'relay'
                                  ? t.sponsor.applyRelay
                                  : t.sponsor.applyBoth}
                        </StatusBadge>
                        {ch.chatId && <span className="font-mono text-slate-300">ID: {ch.chatId}</span>}
                        <span>
                          {t.sponsor.impressions}: {ch.currentImpressions || 0}
                        </span>
                        {(ch.startsAt || ch.endsAt) && (
                          <StatusBadge tone="amber">
                            {ch.startsAt ? new Date(ch.startsAt * 1000).toISOString().slice(0, 10) : '…'}
                            {' → '}
                            {ch.endsAt ? new Date(ch.endsAt * 1000).toISOString().slice(0, 10) : '∞'}
                          </StatusBadge>
                        )}
                        <span>
                          {t.sponsor.clicks}: {ch.currentClicks || 0}
                        </span>
                      </div>
                    </div>

                    {canManage && (
                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                      {sponsors.length > 1 && (
                        <>
                          <button
                            type="button"
                            title={t.sponsor.moveUp}
                            aria-label={t.sponsor.moveUp}
                            disabled={idx === 0 || reordering}
                            onClick={() => handleMove(ch.id, 'up')}
                            className="w-9 h-9 rounded-xl bg-slate-200/[0.08] hover:bg-slate-200/[0.16] border border-slate-200/[0.14] text-slate-200 flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            title={t.sponsor.moveDown}
                            aria-label={t.sponsor.moveDown}
                            disabled={idx === sponsors.length - 1 || reordering}
                            onClick={() => handleMove(ch.id, 'down')}
                            className="w-9 h-9 rounded-xl bg-slate-200/[0.08] hover:bg-slate-200/[0.16] border border-slate-200/[0.14] text-slate-200 flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        title={t.sponsor.edit}
                        aria-label={t.sponsor.edit}
                        onClick={() => handleStartEdit(ch)}
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer ${
                          isSelected
                            ? 'bg-sky-500/25 border-sky-400/55 text-sky-200'
                            : 'bg-slate-200/[0.08] hover:bg-slate-200/[0.16] border-slate-200/[0.14] text-slate-200'
                        }`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={ch.isActive ? t.bots.suspend : t.bots.unsuspend}
                        onClick={() => onToggleSponsor(ch)}
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer ${
                          ch.isActive
                            ? 'bg-emerald-500/18 border-emerald-400/35 text-emerald-300'
                            : 'bg-slate-200/[0.08] border-slate-200/[0.14] text-slate-300'
                        }`}
                      >
                        {ch.isActive ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : (
                          <PauseCircle className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={t.bots.delete}
                        onClick={() => setConfirmChannel(ch)}
                        className="w-9 h-9 rounded-xl bg-red-500/18 hover:bg-red-500/28 border border-red-400/35 text-red-200 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      <ConfirmDialog
        open={Boolean(confirmChannel)}
        title={t.sponsor.confirmDeleteTitle}
        description={t.sponsor.confirmDeleteDesc}
        details={
          confirmChannel && (
            <>
              <div className="font-semibold text-slate-50">{confirmChannel.title}</div>
              <div className="text-slate-300 truncate">{confirmChannel.inviteLink}</div>
            </>
          )
        }
        confirmLabel={t.bots.confirmDeleteBtn}
        cancelLabel={t.bots.cancelDelete}
        busyLabel={t.bots.deleting}
        onCancel={() => setConfirmChannel(null)}
        onConfirm={() => onDeleteSponsor(confirmChannel.id)}
      />
    </div>
  );
}
