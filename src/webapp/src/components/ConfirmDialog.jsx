import React, { useRef, useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * Reusable accessible confirmation modal built on native HTML `<dialog>`.
 * Supports ESC & backdrop dismissal, async confirmation with busy lock,
 * and danger / warning visual tones.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  details = null,
  confirmLabel,
  cancelLabel,
  busyLabel = '...',
  tone = 'danger',
  onCancel,
  onConfirm,
}) {
  const dialogRef = useRef(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm?.();
      onCancel?.();
    } finally {
      setBusy(false);
    }
  };

  const isWarning = tone === 'warning';
  const borderCls = isWarning ? 'border-amber-500/30' : 'border-red-500/30';
  const iconCls = isWarning
    ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
    : 'bg-red-500/15 border-red-500/30 text-red-400';
  const confirmBtnCls = isWarning
    ? 'bg-amber-600 hover:bg-amber-500 text-white'
    : 'bg-red-600 hover:bg-red-500 text-white';

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel?.();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !busy) {
          onCancel?.();
        }
      }}
      className={`m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-[#222834] border ${borderCls} p-0 text-slate-50 shadow-2xl backdrop:bg-slate-950/65 backdrop:backdrop-blur-xs`}
    >
      {open && (
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${iconCls}`}
            >
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1.5">
              <h3 className="text-base font-semibold text-slate-50">{title}</h3>
              {description && (
                <p className="text-sm text-slate-300 leading-relaxed">{description}</p>
              )}
            </div>
          </div>

          {details && (
            <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3.5 text-sm space-y-1">
              {details}
            </div>
          )}

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => !busy && onCancel?.()}
              className="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-slate-200/[0.1] hover:bg-slate-200/[0.18] disabled:opacity-40 text-slate-100 text-sm font-medium cursor-pointer"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirm}
              className={`flex-1 min-h-[42px] px-4 py-2 rounded-xl disabled:opacity-40 text-sm font-semibold cursor-pointer ${confirmBtnCls}`}
            >
              {busy ? busyLabel : confirmLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
