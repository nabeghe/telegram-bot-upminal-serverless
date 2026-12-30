import React, { useRef, useState } from 'react';
import { Trash2, Pencil, Check, Plus, Save, X } from 'lucide-react';
import { Panel, StatusBadge, EmptyState, INPUT_CLS, BTN_PRIMARY } from '../components/ui.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';

const PERM_GROUPS = [
  { id: 'overview', perms: ['dashboard.view', 'monitor.view', 'monitor.actions', 'cache.clear'] },
  { id: 'sponsor', perms: ['sponsor.view', 'sponsor.manage'] },
  { id: 'bots', perms: ['bots.view', 'bots.suspend', 'bots.delete'] },
  { id: 'users', perms: ['users.view', 'users.slots', 'users.ban', 'users.message'] },
  { id: 'broadcast', perms: ['broadcast.view', 'broadcast.send'] },
  { id: 'system', perms: ['audit.view', 'admins.manage', 'settings.manage'] },
];

const PERM_IMPLIES = {
  'monitor.actions': ['monitor.view'],
  'sponsor.manage': ['sponsor.view', 'cache.clear'],
  'bots.suspend': ['bots.view'],
  'bots.delete': ['bots.view'],
  'users.slots': ['users.view'],
  'users.ban': ['users.view'],
  'users.message': ['users.view'],
  'broadcast.send': ['broadcast.view'],
};

const ALL_GROUPED_PERMS = PERM_GROUPS.flatMap((g) => g.perms);

export function AdminsView({
  t,
  admin,
  adminsData,
  adminForm,
  setAdminForm,
  onAddAdmin,
  onEditAdmin,
  onCancelEditAdmin,
  onRemoveAdmin,
}) {
  const [confirmAdmin, setConfirmAdmin] = useState(null);
  const formPanelRef = useRef(null);
  const items = adminsData.items || [];
  const availableSet = new Set(
    Array.isArray(adminsData.allPermissions) && adminsData.allPermissions.length > 0
      ? adminsData.allPermissions
      : ALL_GROUPED_PERMS,
  );
  const isEditing = Boolean(adminForm.editingUserId);

  const handleTogglePerm = (perm) => {
    const active = adminForm.permissions.includes(perm);
    if (active) {
      // Also uncheck any permission that requires this one
      const next = adminForm.permissions.filter((p) => {
        if (p === perm) return false;
        const implied = PERM_IMPLIES[p];
        if (Array.isArray(implied) && implied.includes(perm)) return false;
        return true;
      });
      setAdminForm({ ...adminForm, permissions: next });
    } else {
      const next = new Set(adminForm.permissions);
      next.add(perm);
      const implied = PERM_IMPLIES[perm];
      if (Array.isArray(implied)) {
        for (const imp of implied) next.add(imp);
      }
      setAdminForm({ ...adminForm, permissions: Array.from(next) });
    }
  };

  const handleStartEdit = (a) => {
    onEditAdmin(a);
    formPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const getPermInfo = (perm) =>
    t.admins.perms?.[perm] || {
      title: perm,
      short: perm,
      desc: '',
    };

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
          <div className="lg:col-span-6" ref={formPanelRef}>
            <Panel title={isEditing ? t.admins.editAdmin : t.admins.addAdmin}>
              <form onSubmit={onAddAdmin} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    dir="ltr"
                    className={`${INPUT_CLS} ${isEditing ? 'opacity-65 cursor-not-allowed' : ''}`}
                    placeholder={t.admins.userIdPh}
                    value={adminForm.userId}
                    onChange={(e) => setAdminForm({ ...adminForm, userId: e.target.value })}
                    readOnly={isEditing}
                    required
                  />
                  <input
                    className={INPUT_CLS}
                    placeholder={t.admins.labelPh}
                    value={adminForm.label}
                    onChange={(e) => setAdminForm({ ...adminForm, label: e.target.value })}
                  />
                </div>

                {/* Grouped Granular Permissions */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-100">
                      {t.admins.permissionsTitle}{' '}
                      <span className="text-slate-400 font-mono text-xs">
                        ({adminForm.permissions.length} {t.admins.selectedCount})
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setAdminForm({
                            ...adminForm,
                            permissions: ALL_GROUPED_PERMS.filter((p) => availableSet.has(p)),
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-200/[0.1] hover:bg-slate-200/[0.18] border border-slate-200/[0.15] text-slate-100 cursor-pointer"
                      >
                        {t.admins.selectAll}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAdminForm({ ...adminForm, permissions: [] })}
                        className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-200/[0.06] hover:bg-slate-200/[0.14] border border-slate-200/[0.14] text-slate-300 cursor-pointer"
                      >
                        {t.admins.clearAll}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3 max-h-[540px] overflow-y-auto pe-1">
                    {PERM_GROUPS.map((group) => {
                      const groupPerms = group.perms.filter((p) => availableSet.has(p));
                      if (groupPerms.length === 0) return null;
                      return (
                        <div
                          key={group.id}
                          className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.12] p-3 space-y-1.5"
                        >
                          <div className="text-xs font-semibold text-slate-300 px-1 pb-1.5 border-b border-slate-200/[0.1]">
                            {t.admins.permGroups?.[group.id] || group.id}
                          </div>
                          <div className="space-y-1">
                            {groupPerms.map((perm) => {
                              const active = adminForm.permissions.includes(perm);
                              const info = getPermInfo(perm);
                              return (
                                <button
                                  type="button"
                                  key={perm}
                                  onClick={() => handleTogglePerm(perm)}
                                  className={`w-full text-start p-2.5 rounded-lg border transition-colors flex items-start gap-2.5 cursor-pointer ${
                                    active
                                      ? 'bg-emerald-500/[0.14] border-emerald-400/40 text-slate-50'
                                      : 'bg-transparent border-transparent hover:bg-slate-200/[0.06] text-slate-300'
                                  }`}
                                >
                                  <span
                                    className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                      active
                                        ? 'bg-emerald-500 border-emerald-400 text-slate-950'
                                        : 'border-slate-400/40 bg-slate-200/[0.05]'
                                    }`}
                                  >
                                    {active && <Check className="w-3 h-3 stroke-[3]" />}
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block text-sm font-medium text-slate-100 leading-snug">
                                      {info.title}
                                    </span>
                                    {info.desc && (
                                      <span className="block text-xs text-slate-300 leading-relaxed mt-0.5">
                                        {info.desc}
                                      </span>
                                    )}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button type="submit" className={`flex-1 ${BTN_PRIMARY}`}>
                    {isEditing ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                    <span>{isEditing ? t.admins.saveEdit : t.admins.saveAdd}</span>
                  </button>
                  {isEditing && (
                    <button
                      type="button"
                      onClick={onCancelEditAdmin}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-200/[0.1] hover:bg-slate-200/[0.18] border border-slate-200/[0.16] text-slate-100 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                      <span>{t.admins.cancelEdit}</span>
                    </button>
                  )}
                </div>
              </form>
            </Panel>
          </div>
        )}

        <div className={admin?.isRootSuperAdmin ? 'lg:col-span-6' : 'lg:col-span-12'}>
          <Panel title={`${t.admins.listTitle} (${items.length})`}>
            {items.length === 0 ? (
              <EmptyState text={t.admins.empty} />
            ) : (
              <div className="space-y-2.5">
                {items.map((a) => {
                  const isSelected = Number(adminForm.editingUserId) === Number(a.userId);
                  const perms = Array.isArray(a.permissions) ? a.permissions : [];
                  return (
                    <div
                      key={a.userId}
                      className={`rounded-xl border p-4 flex items-start justify-between gap-3 transition-colors ${
                        isSelected
                          ? 'bg-sky-500/[0.12] border-sky-400/50'
                          : 'bg-[#1a1f29] border-slate-200/[0.12]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-[15px] text-slate-50">
                            {a.label || a.userId}
                          </span>
                          <span className="text-xs font-mono text-slate-400 tabular-nums">
                            ID: {a.userId}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 mt-2.5">
                          {perms.length === 0 ? (
                            <span className="text-xs text-slate-400">{t.admins.noPermissions}</span>
                          ) : (
                            perms.map((p) => (
                              <span
                                key={p}
                                className="px-2.5 py-0.5 rounded-md bg-slate-200/[0.1] border border-slate-200/[0.15] text-xs text-slate-200"
                              >
                                {getPermInfo(p).short}
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                      {admin?.isRootSuperAdmin && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            title={t.admins.edit}
                            aria-label={t.admins.edit}
                            onClick={() => handleStartEdit(a)}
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
                            aria-label={t.bots.delete}
                            onClick={() => setConfirmAdmin(a)}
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
      </div>

      <ConfirmDialog
        open={Boolean(confirmAdmin)}
        title={t.admins.confirmRemoveTitle}
        description={t.admins.confirmRemoveDesc}
        details={
          confirmAdmin && (
            <>
              <div className="font-semibold text-slate-50">
                {confirmAdmin.label || confirmAdmin.userId}
              </div>
              <div className="font-mono text-slate-300 text-xs">ID: {confirmAdmin.userId}</div>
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
