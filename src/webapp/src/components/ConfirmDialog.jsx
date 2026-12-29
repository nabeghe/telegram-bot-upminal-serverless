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
      className={`m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-[#111114] border ${borderCls} p-0 text-zinc-100 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-xs`}
    >
      {open && (
        <div className="p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${iconCls}`}
            >
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
              {description && (
                <p className="text-xs text-zinc-400 leading-relaxed">{description}</p>
              )}
            </div>
          </div>

          {details && (
            <div className="rounded-lg bg-[#0a0a0d] border border-white/[0.07] p-3 text-xs space-y-1">
              {details}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => !busy && onCancel?.()}
              className="flex-1 min-h-[40px] px-4 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] disabled:opacity-40 text-zinc-200 text-xs font-medium cursor-pointer"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirm}
              className={`flex-1 min-h-[40px] px-4 rounded-lg disabled:opacity-40 text-xs font-semibold cursor-pointer ${confirmBtnCls}`}
            >
              {busy ? busyLabel : confirmLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
