import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Panel, StatusBadge, EmptyState, INPUT_CLS, BTN_PRIMARY } from '../components/ui.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';

export function AdminsView({
  t,
  admin,
  adminsData,
  adminForm,
  setAdminForm,
  onAddAdmin,
  onRemoveAdmin,
}) {
  const [confirmAdmin, setConfirmAdmin] = useState(null);
  const items = adminsData.items || [];

  return (
    <div className="space-y-5">
      {/* Root Admins Strip */}
      <Panel title={t.admins.rootAdmins}>
        <div className="flex flex-wrap gap-2">
          {(adminsData.rootAdmins || []).map((id) => (
            <StatusBadge key={id} tone="emerald" dot>
              <span className="font-mono tabular-nums">{id}</span>
            </StatusBadge>
          ))}
        </div>
      </Panel>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {admin?.isRootSuperAdmin && (
          <div className="lg:col-span-5">
            <Panel title={t.admins.addAdmin}>
              <form onSubmit={onAddAdmin} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    dir="ltr"
                    className={INPUT_CLS}
                    placeholder={t.admins.userIdPh}
                    value={adminForm.userId}
                    onChange={(e) => setAdminForm({ ...adminForm, userId: e.target.value })}
                    required
                  />
                  <input
                    className={INPUT_CLS}
                    placeholder={t.admins.labelPh}
                    value={adminForm.label}
                    onChange={(e) => setAdminForm({ ...adminForm, label: e.target.value })}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(adminsData.allPermissions || []).map((perm) => {
                    const active = adminForm.permissions.includes(perm);
                    return (
                      <button
                        type="button"
                        key={perm}
                        onClick={() =>
                          setAdminForm({
                            ...adminForm,
                            permissions: active
                              ? adminForm.permissions.filter((p) => p !== perm)
                              : [...adminForm.permissions, perm],
                          })
                        }
                        className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-mono border transition-colors cursor-pointer ${
                          active
                            ? 'bg-zinc-100 border-zinc-100 text-zinc-950 font-semibold'
                            : 'bg-[#0a0a0d] border-white/[0.09] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {perm}
                      </button>
                    );
                  })}
                </div>
                <button type="submit" className={`w-full ${BTN_PRIMARY}`}>
                  {t.admins.addAdmin}
                </button>
              </form>
            </Panel>
          </div>
        )}

        <div className={admin?.isRootSuperAdmin ? 'lg:col-span-7' : 'lg:col-span-12'}>
          <Panel title={`${t.admins.listTitle} (${items.length})`}>
            {items.length === 0 ? (
              <EmptyState text={t.admins.empty} />
            ) : (
              <div className="space-y-2.5">
                {items.map((a) => (
                  <div
                    key={a.userId}
                    className="rounded-lg bg-[#0a0a0d] border border-white/[0.07] p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-zinc-100">
                        {a.label || a.userId}
                      </div>
                      <div className="text-xs text-zinc-400 font-mono mt-1 truncate">
                        {a.userId} • {(a.permissions || []).join(', ')}
                      </div>
                    </div>
                    {admin?.isRootSuperAdmin && (
                      <button
                        type="button"
                        aria-label={t.bots.delete}
                        onClick={() => setConfirmAdmin(a)}
                        className="w-9 h-9 rounded-lg bg-red-500/12 hover:bg-red-500/20 border border-red-500/25 text-red-400 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmAdmin)}
        title={t.admins.confirmRemoveTitle}
        description={t.admins.confirmRemoveDesc}
        details={
          confirmAdmin && (
            <>
              <div className="font-semibold text-zinc-100">
                {confirmAdmin.label || confirmAdmin.userId}
              </div>
              <div className="font-mono text-zinc-400">ID: {confirmAdmin.userId}</div>
            </>
          )
        }
        confirmLabel={t.bots.confirmDeleteBtn}
        cancelLabel={t.bots.cancelDelete}
        busyLabel={t.bots.deleting}
        onCancel={() => setConfirmAdmin(null)}
        onConfirm={() => onRemoveAdmin(confirmAdmin.userId)}
      />
    </div>
  );
}
