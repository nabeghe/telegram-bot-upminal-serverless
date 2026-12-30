import React, { useRef, useState } from 'react';
import { AlertTriangle, Download, Upload } from 'lucide-react';
import { Panel, ToggleSwitch, INPUT_CLS, BTN_PRIMARY, BTN_SECONDARY, BTN_DANGER } from '../components/ui.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';

export function SettingsView({
  t,
  admin,
  settings,
  setSettings,
  onSaveSettings,
  onExportConfig,
  onImportConfig,
  resetStep,
  setResetStep,
  resetForm,
  setResetForm,
  onFactoryReset,
}) {
  const fileInputRef = useRef(null);
  const [pendingImport, setPendingImport] = useState(null);
  const [importError, setImportError] = useState('');

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setImportError('');
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') {
        setImportError(t.settings?.invalidJson || 'Invalid JSON config file.');
        return;
      }
      setPendingImport(parsed);
    } catch {
      setImportError(t.settings?.invalidJson || 'Invalid JSON config file.');
    }
  };
  const numericFields = [
    ['freeBotsPerUser', t.settings.freeBots, 0],
    ['extraBotStarPrice', t.settings.starPrice, 0],
    ['maxTotalBotsPerUser', t.settings.maxTotalBots, 0],
    ['maxVaultsPerBot', t.settings.maxVaults, 1],
    ['maxBatchFiles', t.settings.maxBatchFiles, 0],
    ['defaultAutoDeleteSeconds', t.settings.autoDelete, 0],
    ['globalForceJoinCacheTtl', t.settings.globalCacheTtl, 10],
    ['rateLimitPerMinute', t.settings.rateLimit, 1],
    ['pollIntervalSeconds', t.settings.pollInterval, 1],
    ['idlePollIntervalSeconds', t.settings.idleInterval, 5],
  ];

  return (
    <div className="space-y-6">
      <form onSubmit={onSaveSettings} className="space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left/Primary Column: Toggles + Custom Prompts */}
          <div className="lg:col-span-5 space-y-5">
            <Panel title={t.settings.switchesTitle}>
              <div className="divide-y divide-slate-200/[0.1]">
                <ToggleSwitch
                  label={t.settings.maintenance}
                  checked={Boolean(settings.maintenanceMode)}
                  onChange={(v) => setSettings({ ...settings, maintenanceMode: v })}
                />
                <ToggleSwitch
                  label={t.settings.allowNewBots}
                  checked={Boolean(settings.allowNewBots)}
                  onChange={(v) => setSettings({ ...settings, allowNewBots: v })}
                />
                <ToggleSwitch
                  label={t.settings.sponsorEnabled}
                  checked={Boolean(settings.sponsorForceJoinEnabled)}
                  onChange={(v) => setSettings({ ...settings, sponsorForceJoinEnabled: v })}
                />
              </div>
            </Panel>

            {/* VIP Subscription Settings */}
            <Panel title={t.settings.vipTitle} subtitle={t.settings.vipSubtitle}>
              <div className="space-y-3">
                <div className="divide-y divide-slate-200/[0.1]">
                  <ToggleSwitch
                    label={t.settings.vipEnabled}
                    checked={Boolean(settings.vipEnabled)}
                    onChange={(v) => setSettings({ ...settings, vipEnabled: v })}
                  />
                  <ToggleSwitch
                    label={t.settings.vipSkipSponsor}
                    checked={settings.vipSkipSponsor !== false}
                    onChange={(v) => setSettings({ ...settings, vipSkipSponsor: v })}
                  />
                  <ToggleSwitch
                    label={t.settings.vipRequireForPaidFiles}
                    checked={settings.vipRequireForPaidFiles !== false}
                    onChange={(v) => setSettings({ ...settings, vipRequireForPaidFiles: v })}
                  />
                </div>
                <div className="rounded-xl bg-[#1a1f29] border border-slate-200/[0.1] px-3 py-2 text-xs text-slate-300 leading-relaxed">
                  {settings.vipRequireForPaidFiles !== false
                    ? t.settings.vipPaidFilesGatedHint
                    : t.settings.vipFreeModeHint}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      {t.settings.vipStarPrice}
                    </label>
                    <input
                      type="number"
                      min={0}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                      value={settings.vipStarPrice ?? 100}
                      onChange={(e) =>
                        setSettings({ ...settings, vipStarPrice: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      {t.settings.vipDurationDays}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                      value={settings.vipDurationDays ?? 30}
                      onChange={(e) =>
                        setSettings({ ...settings, vipDurationDays: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      {t.settings.vipExtraBotSlots}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                      value={settings.vipExtraBotSlots ?? 3}
                      onChange={(e) =>
                        setSettings({ ...settings, vipExtraBotSlots: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>
              </div>
            </Panel>

            {/* Smart Admin Alerts */}
            <Panel title={t.settings.alertsTitle} subtitle={t.settings.alertsSubtitle}>
              <div className="space-y-3">
                <div className="divide-y divide-slate-200/[0.1]">
                  <ToggleSwitch
                    label={t.settings.alertsEnabled}
                    checked={settings.alertsEnabled !== false}
                    onChange={(v) => setSettings({ ...settings, alertsEnabled: v })}
                  />
                  <ToggleSwitch
                    label={t.settings.alertBotRevoked}
                    checked={settings.alertBotRevoked !== false}
                    onChange={(v) => setSettings({ ...settings, alertBotRevoked: v })}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      {t.settings.alertPollerStallMin}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                      value={settings.alertPollerStallMinutes ?? 3}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          alertPollerStallMinutes: Number(e.target.value),
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      {t.settings.alertDelFailThreshold}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                      value={settings.alertDeletionFailThreshold ?? 10}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          alertDeletionFailThreshold: Number(e.target.value),
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            </Panel>

            <Panel title={t.settings.healthCheckTitle} subtitle={t.settings.healthCheckSubtitle}>
              <div className="space-y-3.5">
                <div className="divide-y divide-slate-200/[0.1]">
                  <ToggleSwitch
                    label={t.settings.healthCheckEnabled}
                    checked={Boolean(settings.botHealthCheckEnabled)}
                    onChange={(v) => setSettings({ ...settings, botHealthCheckEnabled: v })}
                  />
                  <ToggleSwitch
                    label={t.settings.autoPurgeDeletedBots}
                    checked={Boolean(settings.autoPurgeDeletedBots)}
                    onChange={(v) => setSettings({ ...settings, autoPurgeDeletedBots: v })}
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-200 mb-1.5">
                    {t.settings.healthCheckIntervalHours}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    className={`${INPUT_CLS} font-mono tabular-nums`}
                    value={settings.botHealthCheckIntervalHours ?? 24}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        botHealthCheckIntervalHours: Number(e.target.value),
                      })
                    }
                  />
                  <div className="flex flex-wrap gap-2 mt-2.5">
                    {[
                      [24, t.settings.presetDaily],
                      [72, t.settings.preset3Days],
                      [168, t.settings.presetWeekly],
                      [720, t.settings.presetMonthly],
                    ].map(([hrs, label]) => (
                      <button
                        key={hrs}
                        type="button"
                        onClick={() =>
                          setSettings({ ...settings, botHealthCheckIntervalHours: hrs })
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          Number(settings.botHealthCheckIntervalHours) === hrs
                            ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                            : 'bg-slate-200/[0.08] border-slate-200/[0.14] text-slate-300 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </Panel>

            <Panel title={t.settings.supportTitle} subtitle={t.settings.supportSubtitle}>
              <div className="space-y-3.5">
                <ToggleSwitch
                  label={t.settings.supportEnabled}
                  checked={Boolean(settings.supportEnabled)}
                  onChange={(v) => setSettings({ ...settings, supportEnabled: v })}
                />
                <div>
                  <label className="block text-sm text-slate-200 mb-1.5">
                    {t.settings.supportHandle}
                  </label>
                  <input
                    dir="ltr"
                    className={`${INPUT_CLS} font-mono`}
                    placeholder={t.settings.supportHandlePh}
                    value={settings.supportHandle || ''}
                    onChange={(e) => setSettings({ ...settings, supportHandle: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm text-slate-200 mb-1.5">
                      {t.settings.supportBtnFa}
                    </label>
                    <input
                      className={INPUT_CLS}
                      placeholder={t.settings.supportBtnFaPh}
                      value={settings.supportButtonTextFa || ''}
                      onChange={(e) =>
                        setSettings({ ...settings, supportButtonTextFa: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="block text-sm text-slate-200 mb-1.5">
                      {t.settings.supportBtnEn}
                    </label>
                    <input
                      dir="ltr"
                      className={INPUT_CLS}
                      placeholder={t.settings.supportBtnEnPh}
                      value={settings.supportButtonTextEn || ''}
                      onChange={(e) =>
                        setSettings({ ...settings, supportButtonTextEn: e.target.value })
                      }
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-sm text-slate-200 mb-1.5">
                    {t.settings.supportMsgFa}
                  </label>
                  <textarea
                    rows="2"
                    className={INPUT_CLS}
                    value={settings.supportMessageFa || ''}
                    onChange={(e) => setSettings({ ...settings, supportMessageFa: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-200 mb-1.5">
                    {t.settings.supportMsgEn}
                  </label>
                  <textarea
                    dir="ltr"
                    rows="2"
                    className={INPUT_CLS}
                    value={settings.supportMessageEn || ''}
                    onChange={(e) => setSettings({ ...settings, supportMessageEn: e.target.value })}
                  />
                </div>
              </div>
            </Panel>

            <Panel title={t.settings.promptsTitle}>
              <div className="space-y-3.5">
                <div>
                  <label className="block text-sm text-slate-200 mb-1.5">
                    {t.settings.sponsorMsgFa}
                  </label>
                  <textarea
                    rows="2"
                    className={INPUT_CLS}
                    value={settings.sponsorMessageFa || ''}
                    onChange={(e) => setSettings({ ...settings, sponsorMessageFa: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-200 mb-1.5">
                    {t.settings.sponsorMsgEn}
                  </label>
                  <textarea
                    dir="ltr"
                    rows="2"
                    className={INPUT_CLS}
                    value={settings.sponsorMessageEn || ''}
                    onChange={(e) => setSettings({ ...settings, sponsorMessageEn: e.target.value })}
                  />
                </div>
              </div>
            </Panel>
          </div>

          {/* Right/Secondary Column: Numeric Limits & Stars */}
          <div className="lg:col-span-7">
            <Panel title={t.settings.limitsTitle}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {numericFields.map(([key, label, minVal]) => (
                  <div key={key}>
                    <label className="block text-sm text-slate-200 mb-1.5">{label}</label>
                    <input
                      type="number"
                      min={minVal}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                      value={settings[key] ?? minVal}
                      onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })}
                    />
                  </div>
                ))}
              </div>
              <div className="pt-4 mt-4 border-t border-slate-200/[0.12] flex justify-end">
                <button type="submit" className={`w-full sm:w-auto sm:min-w-[180px] ${BTN_PRIMARY}`}>
                  {t.settings.save}
                </button>
              </div>
            </Panel>
          </div>
        </div>
      </form>

      {/* Root-SuperAdmin-Only Config Backup & Restore */}
      {admin?.isRootSuperAdmin && (
        <Panel title={t.settings.backupTitle} subtitle={t.settings.backupSubtitle}>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={onExportConfig} className={BTN_SECONDARY}>
              <Download className="w-4 h-4" />
              <span>{t.settings.exportConfigBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={BTN_SECONDARY}
            >
              <Upload className="w-4 h-4" />
              <span>{t.settings.importConfigBtn}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleImportFile}
            />
          </div>
          {importError && (
            <div className="text-xs text-red-400 font-medium">{importError}</div>
          )}
          <ConfirmDialog
            open={Boolean(pendingImport)}
            tone="warning"
            title={t.settings.importConfirmTitle}
            description={t.settings.importConfirmDesc}
            confirmLabel={t.settings.importConfirmBtn}
            cancelLabel={t.settings.cancelBtn}
            onCancel={() => setPendingImport(null)}
            onConfirm={async () => {
              await onImportConfig?.(pendingImport);
              setPendingImport(null);
            }}
          />
        </Panel>
      )}

      {/* Root-SuperAdmin-Only 3-Step Factory Reset Danger Zone */}
      {admin?.isRootSuperAdmin && (
        <section className="rounded-2xl bg-red-950/35 border border-red-400/35 p-5 space-y-4">
          <div className="flex items-center gap-2 text-red-300 font-semibold text-base">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span>{t.settings.dangerZone}</span>
          </div>
          <p className="text-sm text-red-100/85 leading-relaxed max-w-3xl">
            {t.settings.dangerDesc}
          </p>

          {resetStep === 0 && (
            <button
              type="button"
              onClick={() => setResetStep(1)}
              className={`w-full sm:w-auto ${BTN_DANGER}`}
            >
              {t.settings.startReset}
            </button>
          )}

          {resetStep === 1 && (
            <div className="space-y-3 rounded-xl bg-[#1a1f29] p-4 border border-red-400/35 max-w-xl">
              <div className="text-sm text-red-200 font-medium leading-relaxed">
                {t.settings.step1Warn}
              </div>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setResetStep(2)}
                  className="flex-1 min-h-[42px] rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold cursor-pointer"
                >
                  {t.settings.continueBtn}
                </button>
                <button
                  type="button"
                  onClick={() => setResetStep(0)}
                  className="min-h-[42px] px-4 rounded-xl bg-slate-200/[0.1] hover:bg-slate-200/[0.18] text-slate-100 text-sm cursor-pointer"
                >
                  {t.settings.cancelBtn}
                </button>
              </div>
            </div>
          )}

          {resetStep === 2 && (
            <div className="space-y-3 rounded-xl bg-[#1a1f29] p-4 border border-red-400/35 max-w-xl">
              <input
                className={`${INPUT_CLS} font-mono border-red-400/35`}
                placeholder={t.settings.phrasePh}
                value={resetForm.confirmPhrase}
                onChange={(e) => setResetForm({ ...resetForm, confirmPhrase: e.target.value })}
              />
              <input
                type="password"
                className={`${INPUT_CLS} font-mono border-red-400/35`}
                placeholder={t.settings.passPh}
                value={resetForm.password}
                onChange={(e) => setResetForm({ ...resetForm, password: e.target.value })}
              />
              <div className="flex gap-2.5">
                <button
                  type="button"
                  disabled={
                    resetForm.confirmPhrase.trim().toUpperCase() !== 'RESET' || !resetForm.password
                  }
                  onClick={() => setResetStep(3)}
                  className="flex-1 min-h-[42px] rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-35 text-white text-sm font-semibold cursor-pointer disabled:cursor-not-allowed"
                >
                  {t.settings.step2Btn}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResetStep(0);
                    setResetForm({ confirmPhrase: '', password: '' });
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-slate-200/[0.1] hover:bg-slate-200/[0.18] text-slate-100 text-sm cursor-pointer"
                >
                  {t.settings.cancelBtn}
                </button>
              </div>
            </div>
          )}

          {resetStep === 3 && (
            <div className="space-y-3 rounded-xl bg-red-950/70 p-4 border border-red-400 max-w-xl">
              <div className="text-sm text-red-100 font-semibold leading-relaxed">
                {t.settings.step3Warn}
              </div>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={onFactoryReset}
                  className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold cursor-pointer"
                >
                  {t.settings.executeReset}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResetStep(0);
                    setResetForm({ confirmPhrase: '', password: '' });
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-slate-200/[0.12] hover:bg-slate-200/[0.2] text-slate-100 text-sm cursor-pointer"
                >
                  {t.settings.cancelBtn}
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
