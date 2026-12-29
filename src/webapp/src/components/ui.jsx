import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export const INPUT_CLS =
  'w-full min-h-[42px] rounded-lg bg-[#0a0a0d] border border-white/[0.1] hover:border-white/[0.16] focus:border-zinc-400 focus:outline-none px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 transition-colors';

export const BTN_PRIMARY =
  'min-h-[42px] px-4 rounded-lg bg-zinc-100 hover:bg-white active:bg-zinc-200 disabled:opacity-40 text-zinc-950 text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed';

export const BTN_SECONDARY =
  'min-h-[40px] px-3.5 rounded-lg bg-[#16161b] hover:bg-[#1e1e24] border border-white/[0.09] text-zinc-200 text-xs font-medium transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40';

export const BTN_DANGER =
  'min-h-[40px] px-3.5 rounded-lg bg-red-500/12 hover:bg-red-500/20 border border-red-500/25 text-red-300 text-xs font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40';

export function Panel({ title, subtitle, action, children, className = '' }) {
  return (
    <section
      className={`rounded-xl bg-[#111114] border border-white/[0.08] overflow-hidden ${className}`}
    >
      {(title || action) && (
        <div className="px-4 py-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-zinc-100 truncate">{title}</h2>}
            {subtitle && <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className="p-4">{children}</div>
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
    <div className="rounded-xl bg-[#111114] border border-white/[0.08] px-4 py-3.5 flex flex-col justify-between">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-zinc-400 truncate">{label}</span>
        {dotClass && <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />}
      </div>
      <div className="text-2xl font-semibold tracking-tight text-zinc-100 tabular-nums mt-2">
        {value}
      </div>
      {sub && <div className="text-xs text-zinc-500 mt-1 truncate tabular-nums">{sub}</div>}
    </div>
  );
}

export function StatusBadge({ tone = 'zinc', children, dot = false }) {
  const tones = {
    emerald: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/25',
    amber: 'bg-amber-500/12 text-amber-300 border-amber-500/25',
    red: 'bg-red-500/12 text-red-300 border-red-500/25',
    zinc: 'bg-white/[0.05] text-zinc-300 border-white/[0.09]',
  };
  const dotTones = {
    emerald: 'bg-emerald-400',
    amber: 'bg-amber-400',
    red: 'bg-red-400',
    zinc: 'bg-zinc-400',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${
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
      className="w-full min-h-[44px] flex items-center justify-between gap-3 py-2 text-sm text-start cursor-pointer group"
    >
      <span className="text-zinc-200 group-hover:text-white transition-colors">{label}</span>
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? 'bg-emerald-500/90 border-emerald-400/50'
            : 'bg-zinc-800 border-white/[0.1]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
            checked
              ? 'ltr:translate-x-[18px] rtl:-translate-x-[18px]'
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
    <div className="flex items-center justify-center gap-2 pt-2">
      <button
        type="button"
        disabled={page === 0}
        onClick={() => onChange(Math.max(0, page - 1))}
        className="w-9 h-9 rounded-lg bg-[#111114] hover:bg-[#1a1a20] border border-white/[0.08] disabled:opacity-35 text-zinc-200 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
      >
        <PrevIcon className="w-4 h-4" />
      </button>
      <span className="text-xs text-zinc-400 font-mono tabular-nums px-2">
        {page + 1} / {totalPages}
      </span>
      <button
        type="button"
        disabled={(page + 1) * pageSize >= total}
        onClick={() => onChange(page + 1)}
        className="w-9 h-9 rounded-lg bg-[#111114] hover:bg-[#1a1a20] border border-white/[0.08] disabled:opacity-35 text-zinc-200 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
      >
        <NextIcon className="w-4 h-4" />
      </button>
    </div>
  );
}

export function EmptyState({ text }) {
  return (
    <div className="rounded-xl bg-[#111114] border border-white/[0.07] px-4 py-8 text-center text-xs text-zinc-500">
      {text}
    </div>
  );
}
