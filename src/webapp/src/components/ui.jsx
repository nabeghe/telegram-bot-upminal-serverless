import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export const INPUT_CLS =
  'w-full min-h-[44px] rounded-xl bg-[#1a1f29] border border-slate-200/[0.16] hover:border-slate-200/[0.26] focus:border-sky-300 focus:outline-none px-3.5 py-2.5 text-[15px] text-slate-50 placeholder:text-slate-400 transition-colors';

export const BTN_PRIMARY =
  'min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-white active:bg-slate-200 disabled:opacity-40 text-slate-950 text-[15px] font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed';

export const BTN_SECONDARY =
  'min-h-[42px] px-4 py-2 rounded-xl bg-[#2a3140] hover:bg-[#323b4d] border border-slate-200/[0.15] text-slate-100 text-sm font-medium transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40';

export const BTN_DANGER =
  'min-h-[42px] px-4 py-2 rounded-xl bg-red-500/18 hover:bg-red-500/28 border border-red-400/35 text-red-200 text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40';

export function Panel({ title, subtitle, action, children, className = '' }) {
  return (
    <section
      className={`rounded-2xl bg-[#222834] border border-slate-200/[0.13] shadow-sm overflow-hidden ${className}`}
    >
      {(title || action) && (
        <div className="px-4 sm:px-5 py-4 border-b border-slate-200/[0.1] flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            {title && (
              <h2 className="text-base font-semibold text-slate-50 truncate">{title}</h2>
            )}
            {subtitle && (
              <p className="text-sm text-slate-300 mt-1 leading-relaxed">{subtitle}</p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export function KpiCard({ label, value, sub, statusTone }) {
  const dotClass =
    statusTone === 'emerald'
      ? 'bg-emerald-400'
      : statusTone === 'amber'
        ? 'bg-amber-400'
        : statusTone === 'red'
          ? 'bg-red-400'
          : null;

  return (
    <div className="rounded-2xl bg-[#222834] border border-slate-200/[0.13] px-4 py-4 flex flex-col justify-between shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-slate-300 truncate">{label}</span>
        {dotClass && <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotClass}`} />}
      </div>
      <div className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50 tabular-nums mt-2">
        {value}
      </div>
      {sub && <div className="text-xs sm:text-[13px] text-slate-300 mt-1.5 truncate tabular-nums">{sub}</div>}
    </div>
  );
}

export function StatusBadge({ tone = 'zinc', children, dot = false }) {
  const tones = {
    emerald: 'bg-emerald-500/18 text-emerald-200 border-emerald-400/35',
    amber: 'bg-amber-500/18 text-amber-200 border-amber-400/35',
    red: 'bg-red-500/18 text-red-200 border-red-400/35',
    zinc: 'bg-slate-200/[0.1] text-slate-200 border-slate-200/[0.16]',
  };
  const dotTones = {
    emerald: 'bg-emerald-400',
    amber: 'bg-amber-400',
    red: 'bg-red-400',
    zinc: 'bg-slate-300',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-xs font-medium whitespace-nowrap ${
        tones[tone] || tones.zinc
      }`}
    >
      {dot && <span className={`w-1.5 h-1.5 rounded-full ${dotTones[tone] || dotTones.zinc}`} />}
      {children}
    </span>
  );
}

export function ToggleSwitch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full min-h-[46px] flex items-center justify-between gap-3 py-2.5 text-[15px] text-start cursor-pointer group"
    >
      <span className="text-slate-100 group-hover:text-white transition-colors">{label}</span>
      <span
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? 'bg-emerald-500 border-emerald-400/60'
            : 'bg-slate-700 border-slate-400/30'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
            checked
              ? 'ltr:translate-x-[22px] rtl:-translate-x-[22px]'
              : 'ltr:translate-x-[3px] rtl:-translate-x-[3px]'
          }`}
        />
      </span>
    </button>
  );
}

export function Pagination({ page, total, pageSize = 15, isRtl, onChange }) {
  if (total <= pageSize) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const PrevIcon = isRtl ? ChevronRight : ChevronLeft;
  const NextIcon = isRtl ? ChevronLeft : ChevronRight;

  return (
    <div className="flex items-center justify-center gap-2.5 pt-2">
      <button
        type="button"
        disabled={page === 0}
        onClick={() => onChange(Math.max(0, page - 1))}
        className="w-10 h-10 rounded-xl bg-[#222834] hover:bg-[#2a3140] border border-slate-200/[0.15] disabled:opacity-35 text-slate-100 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
      >
        <PrevIcon className="w-4 h-4" />
      </button>
      <span className="text-sm text-slate-300 font-mono tabular-nums px-2">
        {page + 1} / {totalPages}
      </span>
      <button
        type="button"
        disabled={(page + 1) * pageSize >= total}
        onClick={() => onChange(page + 1)}
        className="w-10 h-10 rounded-xl bg-[#222834] hover:bg-[#2a3140] border border-slate-200/[0.15] disabled:opacity-35 text-slate-100 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
      >
        <NextIcon className="w-4 h-4" />
      </button>
    </div>
  );
}

export function EmptyState({ text }) {
  return (
    <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] px-4 py-9 text-center text-sm text-slate-300">
      {text}
    </div>
  );
}
