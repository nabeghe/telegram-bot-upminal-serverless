import React, { useMemo, useState } from 'react';
import {
  Send,
  Copy,
  FileText,
  Plus,
  Trash2,
  Pause,
  Play,
  Square,
  Eye,
  AlertTriangle,
  Link2,
  Bookmark,
  Clock,
} from 'lucide-react';
import {
  Panel,
  StatusBadge,
  EmptyState,
  ToggleSwitch,
  INPUT_CLS,
  BTN_PRIMARY,
  BTN_SECONDARY,
} from '../components/ui.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';

const CHAT_TYPES = [
  { id: 'private', labelKey: 'chatPrivate' },
  { id: 'group', labelKey: 'chatGroup' },
  { id: 'supergroup', labelKey: 'chatSupergroup' },
  { id: 'channel', labelKey: 'chatChannel' },
];

function parseTgMessageLink(link) {
  const s = String(link || '').trim();
  // Private supergroup/channel link: https://t.me/c/<internalId>/<msgId>
  const priv = s.match(/t\.me\/c\/(\d+)\/(\d+)/i);
  if (priv) {
    return {
      sourceChatId: `-100${priv[1]}`,
      sourceMessageId: priv[2],
    };
  }
  return null;
}

function countExcludedIds(raw) {
  if (!raw) return 0;
  const set = new Set();
  for (const tok of String(raw).split(/[\s,;]+/)) {
    if (/^-?\d+$/.test(tok.trim()) && tok.trim() !== '0') {
      set.add(tok.trim());
    }
  }
  return set.size;
}

export function BroadcastView({
  t,
  canSend = true,
  broadcastData,
  broadcastForm,
  setBroadcastForm,
  templates = [],
  onSaveTemplate,
  onDeleteTemplate,
  estimatedRecipients,
  estimating,
  liveRefresh,
  onToggleLive,
  onPreviewBroadcast,
  onStartBroadcast,
  onPauseBroadcast,
  onResumeBroadcast,
  onCancelBroadcast,
  onDeleteBroadcast,
}) {
  const [linkInput, setLinkInput] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'cancel'|'delete', job }
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleLoadTemplate = (tpl) => {
    const opts = tpl.options || {};
    setBroadcastForm((prev) => ({
      ...prev,
      mode: tpl.mode === 'copy' ? 'copy' : 'text',
      text: tpl.text || '',
      sourceChatId: tpl.sourceChatId ? String(tpl.sourceChatId) : '',
      sourceMessageId: tpl.sourceMessageId ? String(tpl.sourceMessageId) : '',
      captionOverride: opts.captionOverride || '',
      buttons: Array.isArray(opts.buttons) ? opts.buttons : [],
      disablePreview: opts.disablePreview !== false,
      disableNotification: Boolean(opts.disableNotification),
      protectContent: Boolean(opts.protectContent),
    }));
  };

  const handleSaveTemplateClick = async () => {
    if (!templateName.trim() || !onSaveTemplate) return;
    await onSaveTemplate(templateName.trim());
    setTemplateName('');
  };

  const jobs = broadcastData.jobs || [];
  const nowSec = broadcastData.nowSec || Math.floor(Date.now() / 1000);
  const hasActiveJobs = jobs.some((j) => j.status === 'queued' || j.status === 'running');
  const excludedCount = useMemo(
    () => countExcludedIds(broadcastForm.excludeChatIdsText),
    [broadcastForm.excludeChatIdsText],
  );

  const toggleChatType = (typeId) => {
    setBroadcastForm((prev) => {
      const current = prev.chatTypes || ['private'];
      const exists = current.includes(typeId);
      const next = exists ? current.filter((x) => x !== typeId) : [...current, typeId];
      return { ...prev, chatTypes: next.length > 0 ? next : ['private'] };
    });
  };

  // Inline keyboard row/button builders (Telegram max 8 rows x 4 buttons)
  const addButtonRow = () => {
    setBroadcastForm((prev) => {
      const current = prev.buttons || [];
      if (current.length >= 8) return prev;
      return {
        ...prev,
        buttons: [...current, [{ text: '', type: 'url', value: '', style: '' }]],
      };
    });
  };

  const addButtonToRow = (rowIdx) => {
    setBroadcastForm((prev) => {
      const rows = [...(prev.buttons || [])];
      if (!rows[rowIdx] || rows[rowIdx].length >= 4) return prev;
      rows[rowIdx] = [...rows[rowIdx], { text: '', type: 'url', value: '', style: '' }];
      return { ...prev, buttons: rows };
    });
  };

  const updateButton = (rowIdx, btnIdx, patch) => {
    setBroadcastForm((prev) => {
      const rows = [...(prev.buttons || [])];
      const row = [...(rows[rowIdx] || [])];
      row[btnIdx] = { ...row[btnIdx], ...patch };
      rows[rowIdx] = row;
      return { ...prev, buttons: rows };
    });
  };

  const removeButton = (rowIdx, btnIdx) => {
    setBroadcastForm((prev) => {
      const rows = [...(prev.buttons || [])];
      const row = (rows[rowIdx] || []).filter((_, i) => i !== btnIdx);
      if (row.length === 0) rows.splice(rowIdx, 1);
      else rows[rowIdx] = row;
      return { ...prev, buttons: rows };
    });
  };

  const handleLinkPaste = (val) => {
    setLinkInput(val);
    const parsed = parseTgMessageLink(val);
    if (parsed) {
      setBroadcastForm((prev) => ({
        ...prev,
        sourceChatId: parsed.sourceChatId,
        sourceMessageId: parsed.sourceMessageId,
      }));
    }
  };

  const handlePreviewClick = async () => {
    setPreviewing(true);
    try {
      await onPreviewBroadcast();
    } finally {
      setPreviewing(false);
    }
  };

  const isCopyMode = broadcastForm.mode === 'copy';
  const buttons = broadcastForm.buttons || [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Broadcast Composer */}
      {canSend && (
      <div className="lg:col-span-6">
        <Panel title={t.broadcast.title} subtitle={t.broadcast.subtitle}>
          <form onSubmit={onStartBroadcast} className="space-y-4">
            {/* Target & Audience */}
            <div className="space-y-3.5 rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-100">
                  {t.broadcast.targetSection}
                </span>
                <span className="text-xs font-mono tabular-nums px-2.5 py-0.5 rounded-md bg-slate-200/[0.12] text-slate-100">
                  {t.broadcast.estimated}: {estimating ? '...' : estimatedRecipients}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  className={INPUT_CLS}
                  value={broadcastForm.targetType}
                  onChange={(e) =>
                    setBroadcastForm({ ...broadcastForm, targetType: e.target.value })
                  }
                >
                  <option value="manager">
                    {t.broadcast.targetManager} ({broadcastData.managerReachable})
                  </option>
                  <option value="all_bots">
                    {t.broadcast.targetAllBots} ({broadcastData.allBotsReachableTotal})
                  </option>
                  <option value="single_bot">{t.broadcast.targetSingleBot}</option>
                </select>

                <select
                  className={INPUT_CLS}
                  value={broadcastForm.language}
                  onChange={(e) =>
                    setBroadcastForm({ ...broadcastForm, language: e.target.value })
                  }
                >
                  <option value="all">{t.broadcast.langAll}</option>
                  <option value="fa">{t.broadcast.langFa}</option>
                  <option value="en">{t.broadcast.langEn}</option>
                </select>
              </div>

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
                    <option key={b.botId} value={b.botId} disabled={b.status !== 'active'}>
                      @{b.username} — {b.reachableUsers} {t.broadcast.reachable} ({b.status})
                    </option>
                  ))}
                </select>
              )}

              {/* Chat Type Multi-Select */}
              <div className="space-y-2">
                <label className="block text-sm text-slate-200">
                  {t.broadcast.chatTypesLabel}
                </label>
                <div className="flex flex-wrap gap-2">
                  {CHAT_TYPES.map((ct) => {
                    const active = (broadcastForm.chatTypes || ['private']).includes(ct.id);
                    const countHint =
                      broadcastForm.targetType === 'manager' && broadcastData.managerByType
                        ? broadcastData.managerByType[ct.id]
                        : null;
                    return (
                      <button
                        key={ct.id}
                        type="button"
                        onClick={() => toggleChatType(ct.id)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg text-sm border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                          active
                            ? 'bg-slate-100 border-slate-100 text-slate-950 font-semibold'
                            : 'bg-[#222834] border-slate-200/[0.15] text-slate-200 hover:text-white'
                        }`}
                      >
                        <span>{t.broadcast[ct.labelKey]}</span>
                        {countHint !== null && countHint !== undefined && (
                          <span
                            className={`text-xs font-mono tabular-nums ${
                              active ? 'text-slate-700' : 'text-slate-400'
                            }`}
                          >
                            {countHint}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Excluded / Ignored Chat IDs */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-sm text-slate-200">{t.broadcast.excludeLabel}</label>
                  {excludedCount > 0 && (
                    <span className="text-xs font-mono text-amber-200 tabular-nums">
                      {excludedCount} {t.broadcast.excludeCount}
                    </span>
                  )}
                </div>
                <textarea
                  rows="2"
                  className={`${INPUT_CLS} font-mono text-sm`}
                  placeholder={t.broadcast.excludePh}
                  value={broadcastForm.excludeChatIdsText}
                  onChange={(e) =>
                    setBroadcastForm({ ...broadcastForm, excludeChatIdsText: e.target.value })
                  }
                />
              </div>
            </div>

            {/* Content Mode Tabs */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#1a1f29] border border-slate-200/[0.12]">
              <button
                type="button"
                onClick={() => setBroadcastForm({ ...broadcastForm, mode: 'text' })}
                className={`min-h-[42px] rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  !isCopyMode
                    ? 'bg-slate-100 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <FileText className="w-4 h-4" />
                <span>{t.broadcast.modeText}</span>
              </button>
              <button
                type="button"
                onClick={() => setBroadcastForm({ ...broadcastForm, mode: 'copy' })}
                className={`min-h-[42px] rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  isCopyMode
                    ? 'bg-slate-100 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Copy className="w-4 h-4" />
                <span>{t.broadcast.modeCopy}</span>
              </button>
            </div>

            {/* Mode Content Inputs */}
            {!isCopyMode ? (
              <textarea
                rows="4"
                className={INPUT_CLS}
                placeholder={t.broadcast.textPh}
                value={broadcastForm.text}
                onChange={(e) => setBroadcastForm({ ...broadcastForm, text: e.target.value })}
                required
              />
            ) : (
              <div className="space-y-3 rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-4">
                <p className="text-sm text-slate-300 leading-relaxed">{t.broadcast.copyHint}</p>
                <div className="flex items-center gap-2 rounded-xl bg-[#222834] border border-slate-200/[0.16] px-3.5">
                  <Link2 className="w-4 h-4 text-slate-400 shrink-0" />
                  <input
                    className="w-full min-h-[42px] bg-transparent text-sm text-slate-50 placeholder:text-slate-400 outline-none font-mono"
                    placeholder={t.broadcast.copyLinkPh}
                    value={linkInput}
                    onChange={(e) => handleLinkPaste(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    dir="ltr"
                    className={`${INPUT_CLS} font-mono`}
                    placeholder={t.broadcast.sourceChatIdPh}
                    value={broadcastForm.sourceChatId}
                    onChange={(e) =>
                      setBroadcastForm({ ...broadcastForm, sourceChatId: e.target.value })
                    }
                    required
                  />
                  <input
                    dir="ltr"
                    type="number"
                    min="1"
                    className={`${INPUT_CLS} font-mono`}
                    placeholder={t.broadcast.sourceMessageIdPh}
                    value={broadcastForm.sourceMessageId}
                    onChange={(e) =>
                      setBroadcastForm({ ...broadcastForm, sourceMessageId: e.target.value })
                    }
                    required
                  />
                </div>
                <textarea
                  rows="2"
                  maxLength={1024}
                  className={INPUT_CLS}
                  placeholder={t.broadcast.captionOverridePh}
                  value={broadcastForm.captionOverride}
                  onChange={(e) =>
                    setBroadcastForm({ ...broadcastForm, captionOverride: e.target.value })
                  }
                />
              </div>
            )}

            {/* Inline Keyboard Builder (All Modes) */}
            <div className="space-y-3 rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-100">
                  {t.broadcast.buttonsTitle}
                </span>
                <button
                  type="button"
                  disabled={buttons.length >= 8}
                  onClick={addButtonRow}
                  className="min-h-[34px] px-3 py-1 rounded-lg bg-slate-200/[0.1] hover:bg-slate-200/[0.18] disabled:opacity-40 text-slate-100 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t.broadcast.addRow}</span>
                </button>
              </div>

              {buttons.length > 0 && (
                <div className="space-y-2.5">
                  {buttons.map((row, rowIdx) => (
                    <div
                      key={rowIdx}
                      className="rounded-xl bg-[#222834] border border-slate-200/[0.12] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs text-slate-300">
                        <span className="font-mono">Row {rowIdx + 1}</span>
                        {row.length < 4 && (
                          <button
                            type="button"
                            onClick={() => addButtonToRow(rowIdx)}
                            className="text-slate-200 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{t.broadcast.addButton}</span>
                          </button>
                        )}
                      </div>

                      {row.map((btn, btnIdx) => (
                        <div
                          key={btnIdx}
                          className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                        >
                          <input
                            className={`${INPUT_CLS} sm:col-span-3 !min-h-[38px] text-sm`}
                            placeholder={t.broadcast.btnTextPh}
                            value={btn.text}
                            onChange={(e) =>
                              updateButton(rowIdx, btnIdx, { text: e.target.value })
                            }
                          />
                          <select
                            className={`${INPUT_CLS} sm:col-span-2 !min-h-[38px] text-sm !px-2`}
                            value={btn.type}
                            onChange={(e) =>
                              updateButton(rowIdx, btnIdx, { type: e.target.value })
                            }
                          >
                            <option value="url">{t.broadcast.btnTypeUrl}</option>
                            <option value="copy_text">{t.broadcast.btnTypeCopy}</option>
                          </select>
                          <input
                            dir="ltr"
                            className={`${INPUT_CLS} sm:col-span-4 !min-h-[38px] text-sm font-mono`}
                            placeholder={
                              btn.type === 'copy_text'
                                ? t.broadcast.btnCopyPh
                                : t.broadcast.btnUrlPh
                            }
                            value={btn.value}
                            onChange={(e) =>
                              updateButton(rowIdx, btnIdx, { value: e.target.value })
                            }
                          />
                          <select
                            className={`${INPUT_CLS} sm:col-span-2 !min-h-[38px] text-sm !px-2`}
                            value={btn.style || ''}
                            onChange={(e) =>
                              updateButton(rowIdx, btnIdx, { style: e.target.value })
                            }
                          >
                            <option value="">{t.broadcast.styleDefault}</option>
                            <option value="primary">{t.broadcast.stylePrimary}</option>
                            <option value="success">{t.broadcast.styleSuccess}</option>
                            <option value="danger">{t.broadcast.styleDanger}</option>
                          </select>
                          <button
                            type="button"
                            aria-label={t.bots.delete}
                            onClick={() => removeButton(rowIdx, btnIdx)}
                            className="sm:col-span-1 h-10 rounded-xl bg-red-500/18 hover:bg-red-500/28 border border-red-400/35 text-red-200 flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Saved Templates Bar */}
            <div className="space-y-2.5 rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3.5">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
                <Bookmark className="w-4 h-4 text-sky-300" />
                <span>{t.broadcast.templatesTitle} ({templates.length})</span>
              </div>
              {templates.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {templates.map((tpl) => (
                    <div
                      key={tpl.id}
                      className="inline-flex items-center rounded-lg bg-[#222834] border border-slate-200/[0.14] overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => handleLoadTemplate(tpl)}
                        className="px-2.5 py-1.5 text-xs text-slate-100 hover:bg-slate-200/[0.1] cursor-pointer"
                      >
                        {tpl.name}
                      </button>
                      {onDeleteTemplate && (
                        <button
                          type="button"
                          onClick={() => onDeleteTemplate(tpl.id)}
                          className="px-1.5 py-1.5 text-red-300 hover:bg-red-500/20 border-s border-slate-200/[0.12] cursor-pointer"
                          title={t.broadcast.delete}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  className={`${INPUT_CLS} !min-h-[38px] text-sm`}
                  placeholder={t.broadcast.templateNamePh}
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                />
                <button
                  type="button"
                  disabled={!templateName.trim()}
                  onClick={handleSaveTemplateClick}
                  className="min-h-[38px] px-3 rounded-xl bg-slate-200/[0.12] hover:bg-slate-200/[0.2] disabled:opacity-40 text-slate-100 text-xs font-semibold shrink-0 cursor-pointer"
                >
                  {t.broadcast.saveTemplateBtn}
                </button>
              </div>
            </div>

            {/* Schedule Date/Time (Optional) */}
            <div className="space-y-1.5 rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3.5">
              <label className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
                <Clock className="w-4 h-4 text-amber-300" />
                <span>{t.broadcast.scheduleLabel}</span>
              </label>
              <input
                type="datetime-local"
                dir="ltr"
                className={`${INPUT_CLS} font-mono text-sm`}
                value={broadcastForm.scheduledAtInput || ''}
                onChange={(e) =>
                  setBroadcastForm({ ...broadcastForm, scheduledAtInput: e.target.value })
                }
              />
            </div>

            {/* Delivery Options */}
            <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] px-4 divide-y divide-slate-200/[0.1]">
              {!isCopyMode && (
                <ToggleSwitch
                  label={t.broadcast.optDisablePreview}
                  checked={Boolean(broadcastForm.disablePreview)}
                  onChange={(v) => setBroadcastForm({ ...broadcastForm, disablePreview: v })}
                />
              )}
              <ToggleSwitch
                label={t.broadcast.optSilent}
                checked={Boolean(broadcastForm.disableNotification)}
                onChange={(v) => setBroadcastForm({ ...broadcastForm, disableNotification: v })}
              />
              <ToggleSwitch
                label={t.broadcast.optProtect}
                checked={Boolean(broadcastForm.protectContent)}
                onChange={(v) => setBroadcastForm({ ...broadcastForm, protectContent: v })}
              />
            </div>

            {/* Submit & Preview Actions */}
            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                disabled={previewing || submitting}
                onClick={handlePreviewClick}
                className={`sm:w-auto ${BTN_SECONDARY} disabled:opacity-50`}
              >
                <Eye className="w-4 h-4" />
                <span>{t.broadcast.previewBtn}</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={async (e) => {
                  if (submitting) return;
                  setSubmitting(true);
                  try {
                    await onStartBroadcast(e);
                    setLinkInput('');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className={`flex-1 ${BTN_PRIMARY} disabled:opacity-50`}
              >
                <Send className="w-4 h-4" />
                <span>{t.broadcast.send}</span>
              </button>
            </div>
          </form>
        </Panel>
      </div>
      )}

      {/* Live Queue & Job Controls */}
      <div className={canSend ? 'lg:col-span-6' : 'lg:col-span-12'}>
        <Panel
          title={t.broadcast.history}
          action={
            <button
              type="button"
              onClick={onToggleLive}
              className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-medium border inline-flex items-center gap-1.5 cursor-pointer ${
                liveRefresh
                  ? 'bg-emerald-500/18 border-emerald-400/35 text-emerald-200'
                  : 'bg-[#1a1f29] border-slate-200/[0.15] text-slate-300'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  liveRefresh && hasActiveJobs
                    ? 'bg-emerald-400 animate-pulse'
                    : liveRefresh
                      ? 'bg-emerald-400'
                      : 'bg-slate-400'
                }`}
              />
              <span>{liveRefresh ? t.broadcast.liveOn : t.broadcast.liveOff}</span>
            </button>
          }
        >
          {jobs.length === 0 ? (
            <EmptyState text={t.broadcast.empty} />
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => {
                const sent = Number(job.sentCount || 0);
                const skipped = Number(job.skippedCount || 0);
                const blocked = Number(job.blockedCount || 0);
                const failed = Number(job.failedCount || 0);
                const processed = sent + skipped + blocked + failed;
                const total = Math.max(1, Number(job.totalRecipients || 0));
                const pct =
                  job.status === 'done'
                    ? 100
                    : Math.min(100, Math.round((processed / total) * 100));

                const tone =
                  job.status === 'done'
                    ? 'emerald'
                    : job.status === 'cancelled' || job.status === 'failed'
                      ? 'red'
                      : job.status === 'paused'
                        ? 'zinc'
                        : 'amber';

                const isRunning =
                  job.status === 'queued' || job.status === 'running' || job.status === 'scheduled';
                const isPaused = job.status === 'paused';

                const elapsed =
                  job.startedAt && (job.finishedAt || isRunning)
                    ? Math.max(1, (job.finishedAt || nowSec) - Number(job.startedAt))
                    : 0;
                const rate = elapsed > 0 && processed > 0 ? (processed / elapsed).toFixed(1) : null;

                const jobFilters = job.filters || {};
                const jobOptions = job.options || {};
                const btnCount = (jobOptions.buttons || []).reduce((acc, r) => acc + r.length, 0);

                return (
                  <div
                    key={job.id}
                    className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-4 space-y-3"
                  >
                    {/* Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-slate-50 font-mono tabular-nums">
                          #{job.id}
                        </span>
                        <StatusBadge tone="zinc">
                          {job.mode === 'copy' ? 'COPY' : 'TEXT'}
                        </StatusBadge>
                        <span className="text-slate-300 truncate">
                          {job.targetType}
                          {job.targetBotId ? ` (${job.targetBotId})` : ''}
                        </span>
                      </div>
                      <StatusBadge tone={tone} dot>
                        {job.status}
                      </StatusBadge>
                    </div>

                    {/* Preview Line */}
                    {job.status === 'scheduled' && job.scheduledAt && (
                      <div className="text-xs font-mono text-amber-200 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        <span>
                          {t.broadcast.scheduledFor}:{' '}
                          {new Date(Number(job.scheduledAt) * 1000).toLocaleString()}
                        </span>
                      </div>
                    )}
                    <div className="text-sm text-slate-300 line-clamp-2 leading-relaxed">
                      {job.mode === 'copy'
                        ? `copyMessage: chat ${job.sourceChatId} / msg #${job.sourceMessageId}${
                            job.text ? ` — ${job.text}` : ''
                          }`
                        : job.text}
                    </div>

                    {/* Filter & Option Tags */}
                    <div className="flex flex-wrap gap-1.5 text-xs font-mono text-slate-300">
                      {(jobFilters.chatTypes || ['private']).map((ct) => (
                        <span
                          key={ct}
                          className="px-2 py-0.5 rounded-md bg-slate-200/[0.08] border border-slate-200/[0.12]"
                        >
                          {ct}
                        </span>
                      ))}
                      {jobFilters.language && jobFilters.language !== 'all' && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-200/[0.08] border border-slate-200/[0.12]">
                          lang:{jobFilters.language}
                        </span>
                      )}
                      {(jobFilters.excludeChatIds || []).length > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-200 border border-amber-400/30">
                          ignore:{jobFilters.excludeChatIds.length}
                        </span>
                      )}
                      {btnCount > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-200/[0.08] border border-slate-200/[0.12]">
                          buttons:{btnCount}
                        </span>
                      )}
                    </div>

                    {/* Progress Bar */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-300">
                        <span>
                          {processed} / {job.totalRecipients || 0} ({pct}%)
                        </span>
                        {rate && (
                          <span className="text-slate-400">
                            {rate} {t.broadcast.speed}
                          </span>
                        )}
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-200/[0.1] overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            job.status === 'done'
                              ? 'bg-emerald-400'
                              : job.status === 'cancelled' || job.status === 'failed'
                                ? 'bg-red-400'
                                : 'bg-sky-300'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    {/* Counters */}
                    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs font-mono tabular-nums">
                      <span className="text-emerald-300">
                        {t.broadcast.sent}: {sent}
                      </span>
                      <span className="text-slate-300">
                        {t.broadcast.skipped}: {skipped}
                      </span>
                      <span className="text-amber-200">
                        {t.broadcast.blocked}: {blocked}
                      </span>
                      <span className="text-red-300">
                        {t.broadcast.failed}: {failed}
                      </span>
                    </div>

                    {/* Last Error Callout */}
                    {job.lastError && (
                      <div className="rounded-lg bg-red-500/15 border border-red-400/30 px-3 py-2 text-xs text-red-200 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span className="break-all">{job.lastError}</span>
                      </div>
                    )}

                    {/* Lifecycle Action Buttons */}
                    {canSend && (
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200/[0.1]">
                      {isRunning && (
                        <button
                          type="button"
                          onClick={() => onPauseBroadcast(job.id)}
                          className="min-h-[36px] px-3 py-1 rounded-xl bg-amber-500/18 hover:bg-amber-500/28 border border-amber-400/35 text-amber-200 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          <span>{t.broadcast.pause}</span>
                        </button>
                      )}
                      {isPaused && (
                        <button
                          type="button"
                          onClick={() => onResumeBroadcast(job.id)}
                          className="min-h-[36px] px-3 py-1 rounded-xl bg-emerald-500/18 hover:bg-emerald-500/28 border border-emerald-400/35 text-emerald-200 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>{t.broadcast.resume}</span>
                        </button>
                      )}
                      {(isRunning || isPaused) && (
                        <button
                          type="button"
                          onClick={() => setConfirmAction({ type: 'cancel', job })}
                          className="min-h-[36px] px-3 py-1 rounded-xl bg-slate-200/[0.1] hover:bg-slate-200/[0.18] border border-slate-200/[0.15] text-slate-100 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Square className="w-3.5 h-3.5" />
                          <span>{t.broadcast.cancel}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ type: 'delete', job })}
                        className="min-h-[36px] px-3 py-1 rounded-xl bg-red-500/18 hover:bg-red-500/28 border border-red-400/35 text-red-200 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t.broadcast.delete}</span>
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
        open={Boolean(confirmAction)}
        tone={confirmAction?.type === 'cancel' ? 'warning' : 'danger'}
        title={
          confirmAction?.type === 'cancel'
            ? t.broadcast.confirmCancelTitle
            : t.broadcast.confirmDeleteTitle
        }
        description={
          confirmAction?.type === 'cancel'
            ? t.broadcast.confirmCancelDesc
            : t.broadcast.confirmDeleteDesc
        }
        details={
          confirmAction?.job && (
            <div className="font-mono text-zinc-300 tabular-nums">
              Job #{confirmAction.job.id} • {confirmAction.job.status} •{' '}
              {confirmAction.job.sentCount ?? 0}/{confirmAction.job.totalRecipients ?? 0}
            </div>
          )
        }
        confirmLabel={
          confirmAction?.type === 'cancel'
            ? t.broadcast.confirmCancelBtn
            : t.bots.confirmDeleteBtn
        }
        cancelLabel={t.bots.cancelDelete}
        busyLabel={
          confirmAction?.type === 'cancel'
            ? t.broadcast.confirmCancelBtn
            : t.bots.deleting
        }
        onCancel={() => setConfirmAction(null)}
        onConfirm={() =>
          confirmAction.type === 'cancel'
            ? onCancelBroadcast(confirmAction.job.id)
            : onDeleteBroadcast(confirmAction.job.id)
        }
      />
    </div>
  );
}
