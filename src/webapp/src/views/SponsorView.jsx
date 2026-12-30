import React, { useState } from 'react';
import { Plus, Eraser, CheckCircle2, PauseCircle, Trash2 } from 'lucide-react';
import { Panel, StatusBadge, EmptyState, INPUT_CLS, BTN_PRIMARY } from '../components/ui.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';

export function SponsorView({
  t,
  sponsors,
  sponsorForm,
  setSponsorForm,
  onAddSponsor,
  onToggleSponsor,
  onDeleteSponsor,
  onClearGlobalCache,
}) {
  const [confirmChannel, setConfirmChannel] = useState(null);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Add Sponsor Form */}
      <div className="lg:col-span-5">
        <Panel
          title={t.sponsor.title}
          subtitle={t.sponsor.subtitle}
          action={
            <button
              type="button"
              onClick={onClearGlobalCache}
              className="h-8 px-2.5 rounded-lg bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/25 text-amber-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>{t.monitor.clearGlobalCache}</span>
            </button>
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
            <button type="submit" className={`w-full ${BTN_PRIMARY}`}>
              <Plus className="w-4 h-4" />
              <span>{t.sponsor.save}</span>
            </button>
          </form>
        </Panel>
      </div>

      {/* Configured Channels List */}
      <div className="lg:col-span-7">
        <Panel title={`${t.sponsor.listTitle} (${sponsors.length})`}>
          {sponsors.length === 0 ? (
            <EmptyState text={t.sponsor.empty} />
          ) : (
            <div className="space-y-2.5">
              {sponsors.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-lg bg-[#0a0a0d] border border-white/[0.07] p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-zinc-100 truncate">
                        {ch.title}
                      </span>
                      <StatusBadge tone={ch.isActive ? 'emerald' : 'zinc'} dot>
                        {ch.checkMode}
                      </StatusBadge>
                    </div>
                    <div className="text-xs text-zinc-500 truncate mt-0.5">{ch.inviteLink}</div>
                    <div className="text-[11px] text-zinc-400 mt-2 flex flex-wrap items-center gap-2 tabular-nums">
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
                      {ch.chatId && <span className="font-mono text-zinc-400">ID: {ch.chatId}</span>}
                      <span>
                        {t.sponsor.impressions}: {ch.currentImpressions || 0}
                      </span>
                      <span>
                        {t.sponsor.clicks}: {ch.currentClicks || 0}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      aria-label={ch.isActive ? t.bots.suspend : t.bots.unsuspend}
                      onClick={() => onToggleSponsor(ch)}
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center cursor-pointer ${
                        ch.isActive
                          ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-400'
                          : 'bg-white/[0.04] border-white/[0.08] text-zinc-400'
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
                      className="w-9 h-9 rounded-lg bg-red-500/12 hover:bg-red-500/20 border border-red-500/25 text-red-400 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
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
              <div className="font-semibold text-zinc-100">{confirmChannel.title}</div>
              <div className="text-zinc-400 truncate">{confirmChannel.inviteLink}</div>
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
