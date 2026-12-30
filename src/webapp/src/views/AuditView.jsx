import React from 'react';
import { ClipboardList } from 'lucide-react';
import { StatusBadge, Pagination, EmptyState, INPUT_CLS } from '../components/ui.jsx';

const ACTION_OPTIONS = [
  '',
  'user.ban',
  'user.unban',
  'user.grant_slot',
  'user.direct_message',
  'bot.suspend',
  'bot.unsuspend',
  'bot.delete',
  'sponsor.delete',
  'broadcast.start',
  'broadcast.schedule',
  'broadcast.template_save',
  'broadcast.template_delete',
  'admin.upsert',
  'admin.remove',
  'settings.update',
  'config.export',
  'config.import',
];

function formatDateTime(val) {
  if (!val) return '—';
  const d = typeof val === 'number' ? new Date(val > 1e12 ? val : val * 1000) : new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

export function AuditView({
  t,
  isRtl,
  auditData,
  actionFilter,
  onActionFilterChange,
  onPageChange,
}) {
  const items = auditData?.items || [];
  const total = Number(auditData?.total || 0);
  const page = Number(auditData?.page || 0);
  const pageSize = Number(auditData?.pageSize || 20);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ClipboardList className="w-5 h-5 text-sky-300" />
          <h2 className="text-base font-semibold text-slate-50">{t.audit.title}</h2>
          <span className="px-2.5 py-0.5 rounded-md bg-slate-200/[0.12] text-slate-200 text-xs font-mono tabular-nums">
            {total}
          </span>
        </div>

        <select
          className={`${INPUT_CLS} sm:w-64`}
          value={actionFilter}
          onChange={(e) => onActionFilterChange(e.target.value)}
        >
          <option value="">{t.audit.allActions}</option>
          {ACTION_OPTIONS.filter(Boolean).map((act) => (
            <option key={act} value={act}>
              {act}
            </option>
          ))}
        </select>
      </div>

      {items.length === 0 ? (
        <EmptyState text={t.audit.empty} />
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block rounded-2xl bg-[#222834] border border-slate-200/[0.13] overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/[0.12] bg-[#1a1f29] text-slate-300">
                    <th className="py-3.5 px-4 font-semibold text-start">{t.audit.colTime}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.audit.colAdmin}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.audit.colAction}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.audit.colTarget}</th>
                    <th className="py-3.5 px-4 font-semibold text-start">{t.audit.colDetails}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/[0.1]">
                  {items.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-200/[0.05]">
                      <td className="py-3 px-4 font-mono text-xs text-slate-300 whitespace-nowrap tabular-nums">
                        {formatDateTime(row.createdAt)}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-200 tabular-nums">
                        {row.adminUserId}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge
                          tone={
                            row.action.includes('delete') || row.action.includes('ban')
                              ? 'red'
                              : row.action.includes('export') || row.action.includes('import')
                                ? 'amber'
                                : 'zinc'
                          }
                        >
                          {row.action}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-300">
                        {row.targetType ? `${row.targetType}:${row.targetId ?? '—'}` : '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-400 max-w-xs truncate">
                        {row.details ? JSON.stringify(row.details) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile List */}
          <div className="md:hidden space-y-2.5">
            {items.map((row) => (
              <div
                key={row.id}
                className="rounded-2xl bg-[#222834] border border-slate-200/[0.13] p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <StatusBadge tone="zinc">{row.action}</StatusBadge>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {formatDateTime(row.createdAt)}
                  </span>
                </div>
                <div className="text-sm font-mono text-slate-200">
                  Admin: {row.adminUserId} • {row.targetType || '—'}:{row.targetId ?? '—'}
                </div>
                {row.details && (
                  <div className="text-xs font-mono text-slate-400 break-all">
                    {JSON.stringify(row.details)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      <Pagination
        page={page}
        total={total}
        pageSize={pageSize}
        isRtl={isRtl}
        onChange={onPageChange}
      />
    </div>
  );
}
