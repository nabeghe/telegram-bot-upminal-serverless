import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  LayoutDashboard,
  Megaphone,
  Bot,
  Users,
  Shield,
  Settings,
  Activity as ActivityIcon,
  Send,
  AlertTriangle,
  TrendingUp,
  ClipboardList,
} from 'lucide-react';
import { callAdminApi } from './api/client.js';
import { LABELS } from './i18n/labels.js';
import { useTelegramViewport } from './hooks/useTelegramViewport.js';
import { LayoutShell } from './components/LayoutShell.jsx';
import { BTN_PRIMARY } from './components/ui.jsx';
import { DashboardView } from './views/DashboardView.jsx';
import { MonitorView } from './views/MonitorView.jsx';
import { BroadcastView } from './views/BroadcastView.jsx';
import { SponsorView } from './views/SponsorView.jsx';
import { BotsView } from './views/BotsView.jsx';
import { UsersView } from './views/UsersView.jsx';
import { AdminsView } from './views/AdminsView.jsx';
import { SettingsView } from './views/SettingsView.jsx';
import { AnalyticsView } from './views/AnalyticsView.jsx';
import { AuditView } from './views/AuditView.jsx';
import { downloadCsv, downloadJson } from './utils/exportFile.js';

function toDatetimeLocalValue(unixSec) {
  if (!unixSec || Number(unixSec) <= 0) return '';
  const d = new Date(Number(unixSec) * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseDatetimeLocalSec(str) {
  if (!str) return null;
  const ms = new Date(str).getTime();
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : null;
}

export default function App() {
  const [lang, setLang] = useState('fa');
  const [tab, setTab] = useState('dashboard');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [liveRefresh, setLiveRefresh] = useState(true);

  const [admin, setAdmin] = useState(null);
  const [stats, setStats] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [analyticsDays, setAnalyticsDays] = useState(7);
  const [auditData, setAuditData] = useState({ items: [], total: 0, page: 0, pageSize: 20 });
  const [auditMeta, setAuditMeta] = useState({ page: 0, actionFilter: '' });
  const [broadcastTemplates, setBroadcastTemplates] = useState([]);
  const [monitor, setMonitor] = useState(null);
  const [settings, setSettings] = useState({});
  const [sponsors, setSponsors] = useState([]);
  const [bots, setBots] = useState([]);
  const [botsMeta, setBotsMeta] = useState({ total: 0, page: 0, q: '' });
  const [users, setUsers] = useState([]);
  const [usersMeta, setUsersMeta] = useState({ total: 0, page: 0, q: '' });
  const [broadcastData, setBroadcastData] = useState({
    managerReachable: 0,
    managerByType: null,
    allBotsReachableTotal: 0,
    bots: [],
    jobs: [],
    nowSec: 0,
  });
  const [broadcastLiveRefresh, setBroadcastLiveRefresh] = useState(true);
  const [estimatedRecipients, setEstimatedRecipients] = useState(0);
  const [estimatingBroadcast, setEstimatingBroadcast] = useState(false);
  const [broadcastForm, setBroadcastForm] = useState({
    targetType: 'manager',
    targetBotId: '',
    mode: 'text',
    text: '',
    sourceChatId: '',
    sourceMessageId: '',
    captionOverride: '',
    chatTypes: ['private'],
    language: 'all',
    excludeChatIdsText: '',
    buttons: [],
    disablePreview: true,
    disableNotification: false,
    protectContent: false,
    scheduledAtInput: '',
  });
  const [resetStep, setResetStep] = useState(0);
  const [resetForm, setResetForm] = useState({ confirmPhrase: '', password: '' });
  const [adminsData, setAdminsData] = useState({
    rootAdmins: [],
    items: [],
    allPermissions: [],
  });

  const EMPTY_SPONSOR_FORM = {
    id: null,
    title: '',
    inviteLink: '',
    chatId: '',
    checkMode: 'real_check',
    applyOn: 'all',
    cooldownHours: 24,
    targetScope: 'all',
    targetImpressions: 0,
    startsAtInput: '',
    endsAtInput: '',
    isActive: true,
  };

  const [sponsorForm, setSponsorForm] = useState(EMPTY_SPONSOR_FORM);

  const EMPTY_ADMIN_FORM = {
    editingUserId: null,
    userId: '',
    label: '',
    permissions: ['dashboard.view', 'sponsor.view', 'sponsor.manage', 'cache.clear'],
  };

  const [adminForm, setAdminForm] = useState(EMPTY_ADMIN_FORM);

  const t = LABELS[lang];
  const isRtl = lang === 'fa';
  const toastTimerRef = useRef(null);
  const requestSeqRef = useRef(0);
  const skipInitialDashboardRef = useRef(true);

  const notify = useCallback((msg) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast('');
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  const defaultTabRef = useRef('dashboard');
  const goHome = useCallback(() => setTab(defaultTabRef.current || 'dashboard'), []);

  const { isFullscreen, canFullscreen, toggleFullscreen } = useTelegramViewport({
    tab,
    onBackHome: goHome,
  });

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
  }, [lang, isRtl]);

  const toggleLanguage = useCallback(() => {
    const next = lang === 'fa' ? 'en' : 'fa';
    setLang(next);
    callAdminApi('setLanguage', { lang: next }).catch(() => {});
  }, [lang]);

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await callAdminApi('bootstrap');
      setAdmin(data.admin);
      if (data.lang === 'fa' || data.lang === 'en') {
        setLang(data.lang);
      }
      setStats(data.stats);
      setSettings(data.settings || {});
      skipInitialDashboardRef.current = Boolean(data.stats);
      // If this sub-admin lacks dashboard.view, route to their first permitted tab automatically
      const isSuper = Boolean(data.admin?.isSuperAdmin || data.admin?.isRootSuperAdmin);
      const perms = Array.isArray(data.admin?.effectivePermissions)
        ? data.admin.effectivePermissions
        : Array.isArray(data.admin?.permissions)
          ? data.admin.permissions
          : [];
      const can = (p) => !p || isSuper || perms.includes('*') || perms.includes(p);
      if (!can('dashboard.view')) {
        const order = [
          ['monitor', 'monitor.view'],
          ['broadcast', 'broadcast.view'],
          ['sponsor', 'sponsor.view'],
          ['bots', 'bots.view'],
          ['users', 'users.view'],
          ['audit', 'audit.view'],
          ['admins', 'admins.manage'],
          ['settings', 'settings.manage'],
        ];
        const firstAllowed = order.find(([, perm]) => can(perm));
        if (firstAllowed) {
          defaultTabRef.current = firstAllowed[0];
          setTab(firstAllowed[0]);
        }
      } else {
        defaultTabRef.current = 'dashboard';
      }
    } catch (e) {
      setError(e.message || 'Failed to load admin panel');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTabData = useCallback(
    async (activeTab, showSpin = false) => {
      const reqId = ++requestSeqRef.current;
      if (showSpin) setRefreshing(true);
      try {
        if (activeTab === 'dashboard') {
          const d = await callAdminApi('getDashboard');
          if (reqId !== requestSeqRef.current) return;
          setStats(d.stats);
        } else if (activeTab === 'analytics') {
          const d = await callAdminApi('getAnalytics', { days: analyticsDays });
          if (reqId !== requestSeqRef.current) return;
          setAnalytics(d);
        } else if (activeTab === 'audit') {
          const d = await callAdminApi('listAuditLogs', {
            page: auditMeta.page,
            pageSize: 20,
            actionFilter: auditMeta.actionFilter,
          });
          if (reqId !== requestSeqRef.current) return;
          setAuditData(d);
        } else if (activeTab === 'monitor') {
          const d = await callAdminApi('getBackgroundMonitor');
          if (reqId !== requestSeqRef.current) return;
          setMonitor(d);
        } else if (activeTab === 'broadcast') {
          const [d, tplRes] = await Promise.all([
            callAdminApi('listBroadcastTargets'),
            callAdminApi('listBroadcastTemplates').catch(() => ({ items: [] })),
          ]);
          if (reqId !== requestSeqRef.current) return;
          setBroadcastData(d);
          setBroadcastTemplates(tplRes.items || []);
        } else if (activeTab === 'sponsor') {
          const d = await callAdminApi('listSponsorChannels');
          if (reqId !== requestSeqRef.current) return;
          setSponsors(d.items || []);
        } else if (activeTab === 'bots') {
          const d = await callAdminApi('listManagedBots', {
            q: botsMeta.q,
            page: botsMeta.page,
            pageSize: 15,
          });
          if (reqId !== requestSeqRef.current) return;
          setBots(d.items || []);
          setBotsMeta((prev) => ({ ...prev, total: d.total ?? (d.items || []).length }));
        } else if (activeTab === 'users') {
          const d = await callAdminApi('listUsers', {
            q: usersMeta.q,
            page: usersMeta.page,
            pageSize: 15,
          });
          if (reqId !== requestSeqRef.current) return;
          setUsers(d.items || []);
          setUsersMeta((prev) => ({ ...prev, total: d.total ?? (d.items || []).length }));
        } else if (activeTab === 'admins') {
          const d = await callAdminApi('listAdmins');
          if (reqId !== requestSeqRef.current) return;
          setAdminsData(d);
        } else if (activeTab === 'settings') {
          const d = await callAdminApi('getSettings');
          if (reqId !== requestSeqRef.current) return;
          setSettings(d.settings || {});
        }
      } catch (err) {
        if (reqId === requestSeqRef.current) notify(err.message);
      } finally {
        if (reqId === requestSeqRef.current) setRefreshing(false);
      }
    },
    [botsMeta.q, botsMeta.page, usersMeta.q, usersMeta.page, analyticsDays, auditMeta.page, auditMeta.actionFilter, notify],
  );

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (loading || !admin) return undefined;
    if (tab === 'dashboard' && skipInitialDashboardRef.current) {
      skipInitialDashboardRef.current = false;
      return undefined;
    }
    const isSearchTab = tab === 'bots' || tab === 'users';
    const timer = setTimeout(() => {
      loadTabData(tab);
    }, isSearchTab ? 220 : 0);
    return () => clearTimeout(timer);
  }, [tab, loading, admin, loadTabData]);

  useEffect(() => {
    if (tab !== 'monitor' || !liveRefresh || loading || !admin) return undefined;
    const timer = setInterval(() => loadTabData('monitor'), 5000);
    return () => clearInterval(timer);
  }, [tab, liveRefresh, loading, admin, loadTabData]);

  const hasActiveBroadcast = useMemo(
    () => (broadcastData.jobs || []).some((j) => j.status === 'queued' || j.status === 'running'),
    [broadcastData.jobs],
  );

  // Live 3s auto-refresh on Broadcast tab while any job is queued/running
  useEffect(() => {
    if (tab !== 'broadcast' || !broadcastLiveRefresh || !hasActiveBroadcast || loading || !admin) {
      return undefined;
    }
    const timer = setInterval(() => loadTabData('broadcast'), 3000);
    return () => clearInterval(timer);
  }, [tab, broadcastLiveRefresh, hasActiveBroadcast, loading, admin, loadTabData]);

  // Debounced live recipient estimator for Broadcast Studio (with cancellation guard)
  useEffect(() => {
    if (tab !== 'broadcast' || loading || !admin) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setEstimatingBroadcast(true);
      try {
        const res = await callAdminApi('estimateBroadcast', {
          targetType: broadcastForm.targetType,
          targetBotId: broadcastForm.targetBotId,
          filters: {
            chatTypes: broadcastForm.chatTypes,
            language: broadcastForm.language,
            excludeChatIds: broadcastForm.excludeChatIdsText,
          },
        });
        if (!cancelled) setEstimatedRecipients(res.totalRecipients ?? 0);
      } catch {
        // ignore transient estimate errors
      } finally {
        if (!cancelled) setEstimatingBroadcast(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    tab,
    loading,
    admin,
    broadcastForm.targetType,
    broadcastForm.targetBotId,
    broadcastForm.chatTypes,
    broadcastForm.language,
    broadcastForm.excludeChatIdsText,
  ]);

  const handleAddSponsor = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...sponsorForm,
        startsAt: parseDatetimeLocalSec(sponsorForm.startsAtInput),
        endsAt: parseDatetimeLocalSec(sponsorForm.endsAtInput),
      };
      delete payload.startsAtInput;
      delete payload.endsAtInput;
      if (!payload.id) delete payload.id;
      const res = await callAdminApi('upsertSponsorChannel', payload);
      setSponsors(res.items || []);
      setSponsorForm(EMPTY_SPONSOR_FORM);
      notify('✅');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleEditSponsor = (ch) => {
    setSponsorForm({
      id: ch.id,
      title: ch.title || '',
      inviteLink: ch.inviteLink || '',
      chatId: ch.chatId !== null && ch.chatId !== undefined ? String(ch.chatId) : '',
      checkMode: ch.checkMode || 'real_check',
      applyOn: ch.applyOn || 'all',
      cooldownHours: ch.cooldownHours ?? 24,
      targetScope: ch.targetScope || 'all',
      targetBotIds: Array.isArray(ch.targetBotIds) ? ch.targetBotIds : [],
      targetImpressions: ch.targetImpressions || 0,
      startsAtInput: toDatetimeLocalValue(ch.startsAt),
      endsAtInput: toDatetimeLocalValue(ch.endsAt),
      isActive: ch.isActive !== false,
      sortOrder: ch.sortOrder,
    });
  };

  const handleCancelEditSponsor = () => {
    setSponsorForm(EMPTY_SPONSOR_FORM);
  };

  const handleReorderSponsor = async (id, direction) => {
    try {
      const res = await callAdminApi('reorderSponsorChannel', { id, direction });
      setSponsors(res.items || []);
    } catch (err) {
      notify(err.message);
    }
  };

  const handleToggleSponsor = async (ch) => {
    try {
      const res = await callAdminApi('upsertSponsorChannel', { ...ch, isActive: !ch.isActive });
      setSponsors(res.items || []);
    } catch (err) {
      notify(err.message);
    }
  };

  const handleDeleteSponsor = async (id) => {
    try {
      await callAdminApi('deleteSponsorChannel', { id });
      setSponsors((prev) => prev.filter((x) => x.id !== id));
      if (sponsorForm.id === id) setSponsorForm(EMPTY_SPONSOR_FORM);
    } catch (err) {
      notify(err.message);
    }
  };

  const handleClearCache = async (scope) => {
    try {
      await callAdminApi('clearForceJoinCache', { scope });
      notify('✅ Cache cleared');
      if (tab === 'monitor') loadTabData('monitor');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleMonitorAction = async (action) => {
    try {
      await callAdminApi(action);
      notify('✅');
      loadTabData('monitor');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleToggleBotSuspend = async (botId) => {
    try {
      const res = await callAdminApi('toggleBotSuspend', { botId });
      setBots((prev) => prev.map((b) => (b.botId === botId ? { ...b, status: res.status } : b)));
    } catch (err) {
      notify(err.message);
    }
  };

  const handleDeleteBot = async (botId) => {
    try {
      const res = await callAdminApi('deleteManagedBot', { botId });
      setBots((prev) => prev.filter((b) => b.botId !== botId));
      setBotsMeta((prev) => ({
        ...prev,
        total: Math.max(0, (prev.total || 0) - 1),
        page: bots.length <= 1 && prev.page > 0 ? prev.page - 1 : prev.page,
      }));
      notify(res?.queued ? '⏳' : '✅');
      loadTabData('bots');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleToggleUserBan = async (chatId) => {
    try {
      const res = await callAdminApi('toggleUserBan', { chatId });
      setUsers((prev) =>
        prev.map((u) => (u.chatId === chatId ? { ...u, isBanned: res.isBanned } : u)),
      );
    } catch (err) {
      notify(err.message);
    }
  };

  const handleGrantSlot = async (chatId) => {
    try {
      const res = await callAdminApi('grantExtraBotSlots', { chatId, delta: 1 });
      setUsers((prev) =>
        prev.map((u) => (u.chatId === chatId ? { ...u, extraBotSlots: res.extraBotSlots } : u)),
      );
      notify('✅ +1 slot');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleAddAdmin = async (e) => {
    e.preventDefault();
    try {
      const res = await callAdminApi('upsertAdmin', {
        userId: adminForm.userId,
        label: adminForm.label,
        permissions: adminForm.permissions,
      });
      setAdminsData((prev) => ({ ...prev, items: res.items || [] }));
      setAdminForm(EMPTY_ADMIN_FORM);
      notify('✅');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleEditAdmin = (a) => {
    const legacyMap = {
      'bots.manage': ['bots.view', 'bots.suspend', 'bots.delete'],
      'users.manage': ['users.view', 'users.slots'],
    };
    const expanded = new Set();
    for (const p of Array.isArray(a.permissions) ? a.permissions : []) {
      if (legacyMap[p]) {
        legacyMap[p].forEach((x) => expanded.add(x));
      } else {
        expanded.add(p);
      }
    }
    setAdminForm({
      editingUserId: a.userId,
      userId: String(a.userId),
      label: a.label || '',
      permissions: Array.from(expanded),
    });
  };

  const handleCancelEditAdmin = () => {
    setAdminForm(EMPTY_ADMIN_FORM);
  };

  const handleRemoveAdmin = async (userId) => {
    try {
      await callAdminApi('removeAdmin', { userId });
      setAdminsData((prev) => ({ ...prev, items: prev.items.filter((a) => a.userId !== userId) }));
      if (Number(adminForm.editingUserId) === Number(userId)) setAdminForm(EMPTY_ADMIN_FORM);
    } catch (err) {
      notify(err.message);
    }
  };

  const buildBroadcastPayload = () => ({
    targetType: broadcastForm.targetType,
    targetBotId: broadcastForm.targetBotId,
    mode: broadcastForm.mode,
    text: broadcastForm.text,
    sourceChatId: broadcastForm.sourceChatId,
    sourceMessageId: broadcastForm.sourceMessageId,
    filters: {
      chatTypes: broadcastForm.chatTypes,
      language: broadcastForm.language,
      excludeChatIds: broadcastForm.excludeChatIdsText,
    },
    options: {
      buttons: broadcastForm.buttons,
      disablePreview: broadcastForm.disablePreview,
      disableNotification: broadcastForm.disableNotification,
      protectContent: broadcastForm.protectContent,
      captionOverride: broadcastForm.captionOverride,
    },
    scheduledAt: parseDatetimeLocalSec(broadcastForm.scheduledAtInput),
  });

  const handleSaveTemplate = async (name) => {
    try {
      const res = await callAdminApi('saveBroadcastTemplate', {
        name,
        mode: broadcastForm.mode,
        text: broadcastForm.text,
        sourceChatId: broadcastForm.sourceChatId,
        sourceMessageId: broadcastForm.sourceMessageId,
        options: {
          buttons: broadcastForm.buttons,
          disablePreview: broadcastForm.disablePreview,
          disableNotification: broadcastForm.disableNotification,
          protectContent: broadcastForm.protectContent,
          captionOverride: broadcastForm.captionOverride,
        },
      });
      setBroadcastTemplates(res.items || []);
      notify('✅');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleDeleteTemplate = async (id) => {
    try {
      await callAdminApi('deleteBroadcastTemplate', { id });
      setBroadcastTemplates((prev) => prev.filter((x) => x.id !== id));
      notify('✅');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleInspectUser = async (chatId) => {
    try {
      return await callAdminApi('getUserDetails', { chatId });
    } catch (err) {
      notify(err.message);
      return null;
    }
  };

  const handleSendDirectMessage = async (chatId, text) => {
    try {
      await callAdminApi('sendDirectMessage', { chatId, text });
      notify('✅');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleSetUserVip = async (chatId, days) => {
    try {
      await callAdminApi('setUserVip', { chatId, days });
      notify(t.users?.vipUpdated || '✅');
      await fetchUsers(usersMeta.page, usersMeta.q);
    } catch (err) {
      notify(err.message);
    }
  };

  const handleInspectBot = async (botId) => {
    try {
      return await callAdminApi('getBotDetails', { botId });
    } catch (err) {
      notify(err.message);
      return null;
    }
  };

  const handleExportReport = async (type, format = 'csv') => {
    try {
      const res = await callAdminApi('exportReport', { type });
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === 'json') {
        downloadJson(res.rows || [], `upminal-${type}-${stamp}.json`);
      } else {
        downloadCsv(res.rows || [], `upminal-${type}-${stamp}.csv`);
      }
      notify('✅');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleExportConfig = async () => {
    try {
      const cfg = await callAdminApi('exportConfig');
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJson(cfg, `upminal-config-${stamp}.json`);
      notify('✅');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleImportConfig = async (configObj) => {
    try {
      const res = await callAdminApi('importConfig', { config: configObj });
      if (res.settings) setSettings(res.settings);
      notify('✅');
    } catch (err) {
      notify(err.message);
    }
  };

  const handlePreviewBroadcast = async () => {
    try {
      await callAdminApi('previewBroadcast', buildBroadcastPayload());
      notify(t.broadcast.previewSent);
    } catch (err) {
      notify(err.message);
    }
  };

  const handleStartBroadcast = async (e) => {
    e.preventDefault();
    try {
      await callAdminApi('startBroadcast', buildBroadcastPayload());
      setBroadcastForm((prev) => ({
        ...prev,
        text: '',
        sourceMessageId: '',
        captionOverride: '',
        scheduledAtInput: '',
      }));
      notify('🚀 Broadcast queued');
      loadTabData('broadcast');
    } catch (err) {
      notify(err.message);
    }
  };

  const handlePauseBroadcast = async (jobId) => {
    try {
      await callAdminApi('pauseBroadcast', { jobId });
      loadTabData('broadcast');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleResumeBroadcast = async (jobId) => {
    try {
      await callAdminApi('resumeBroadcast', { jobId });
      loadTabData('broadcast');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleCancelBroadcast = async (jobId) => {
    try {
      await callAdminApi('cancelBroadcast', { jobId });
      loadTabData('broadcast');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleDeleteBroadcast = async (jobId) => {
    try {
      await callAdminApi('deleteBroadcast', { jobId });
      setBroadcastData((prev) => ({
        ...prev,
        jobs: (prev.jobs || []).filter((j) => j.id !== jobId),
      }));
    } catch (err) {
      notify(err.message);
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    try {
      const res = await callAdminApi('updateSettings', settings);
      setSettings(res.settings || settings);
      notify(t.settings.saved);
    } catch (err) {
      notify(err.message);
    }
  };

  const handleFactoryReset = async () => {
    try {
      await callAdminApi('factoryReset', resetForm);
      setResetStep(0);
      setResetForm({ confirmPhrase: '', password: '' });
      setMonitor(null);
      setSponsors([]);
      setBots([]);
      setBotsMeta({ q: '', page: 0, total: 0 });
      setUsers([]);
      setUsersMeta({ q: '', page: 0, total: 0 });
      setAdminsData({ rootAdmins: [], items: [], allPermissions: [] });
      setBroadcastData({
        managerReachable: 0,
        managerByType: { private: 0, group: 0, supergroup: 0, channel: 0 },
        allBotsReachableTotal: 0,
        bots: [],
        jobs: [],
        nowSec: 0,
      });
      notify(t.settings.resetDone);
      await loadBootstrap();
      setTab('dashboard');
    } catch (err) {
      notify(err.message);
    }
  };

  const formatAgo = useCallback(
    (tsSec, nowSec) => {
      if (!tsSec) return t.monitor.never;
      const diff = Math.max(0, (nowSec || Math.floor(Date.now() / 1000)) - Number(tsSec));
      if (diff < 60) return `${diff} ${t.monitor.ago}`;
      if (diff < 3600) return `${Math.floor(diff / 60)}m`;
      if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
      return `${Math.floor(diff / 86400)}d`;
    },
    [t.monitor.ago, t.monitor.never],
  );

  const hasAdminPerm = useCallback(
    (perm) => {
      if (!perm) return true;
      if (!admin) return false;
      if (admin.isSuperAdmin || admin.isRootSuperAdmin) return true;
      const perms = Array.isArray(admin.effectivePermissions)
        ? admin.effectivePermissions
        : Array.isArray(admin.permissions)
          ? admin.permissions
          : [];
      return perms.includes('*') || perms.includes(perm);
    },
    [admin],
  );

  const menuSections = useMemo(
    () =>
      [
        {
          id: 'dashboard',
          group: 'overview',
          perm: 'dashboard.view',
          label: t.tabs.dashboard,
          icon: LayoutDashboard,
          inHub: false,
        },
        {
          id: 'analytics',
          group: 'overview',
          perm: 'dashboard.view',
          label: t.tabs.analytics,
          desc: t.cards.analyticsDesc,
          icon: TrendingUp,
          inHub: true,
        },
        {
          id: 'monitor',
          group: 'overview',
          perm: 'monitor.view',
          label: t.tabs.monitor,
          desc: t.cards.monitorDesc,
          icon: ActivityIcon,
          badge: stats?.pendingDeletions > 0 ? String(stats.pendingDeletions) : null,
          inHub: true,
        },
        {
          id: 'bots',
          group: 'operations',
          perm: 'bots.view',
          label: t.tabs.bots,
          desc: t.cards.botsDesc,
          icon: Bot,
          badge: stats ? `${stats.activeBots}/${stats.totalBots}` : null,
          inHub: true,
        },
        {
          id: 'users',
          group: 'operations',
          perm: 'users.view',
          label: t.tabs.users,
          desc: t.cards.usersDesc,
          icon: Users,
          badge: stats ? String(stats.totalUsers) : null,
          inHub: true,
        },
        {
          id: 'broadcast',
          group: 'operations',
          perm: 'broadcast.view',
          label: t.tabs.broadcast,
          desc: t.cards.broadcastDesc,
          icon: Send,
          inHub: true,
        },
        {
          id: 'sponsor',
          group: 'operations',
          perm: 'sponsor.view',
          label: t.tabs.sponsor,
          desc: t.cards.sponsorDesc,
          icon: Megaphone,
          badge: stats ? String(stats.activeSponsors) : null,
          inHub: true,
        },
        {
          id: 'audit',
          group: 'system',
          perm: 'audit.view',
          label: t.tabs.audit,
          desc: t.cards.auditDesc,
          icon: ClipboardList,
          inHub: true,
        },
        {
          id: 'admins',
          group: 'system',
          perm: 'admins.manage',
          label: t.tabs.admins,
          desc: t.cards.adminsDesc,
          icon: Shield,
          inHub: true,
        },
        {
          id: 'settings',
          group: 'system',
          perm: 'settings.manage',
          label: t.tabs.settings,
          desc: t.cards.settingsDesc,
          icon: Settings,
          inHub: true,
        },
      ].filter((item) => hasAdminPerm(item.perm)),
    [t, stats, hasAdminPerm],
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-[#181c24] flex flex-col items-center justify-center gap-3.5 p-6 text-slate-300">
        <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-950 flex items-center justify-center animate-pulse">
          <Shield className="w-5 h-5" />
        </div>
        <div className="text-sm font-medium tracking-wide">
          {lang === 'fa' ? 'در حال بارگذاری پنل مدیریت...' : 'Loading Upminal Admin...'}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-[#181c24] flex flex-col items-center justify-center p-6 text-center gap-4">
        <div className="w-12 h-12 rounded-xl bg-red-500/18 border border-red-400/35 flex items-center justify-center text-red-300">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="text-red-200 font-medium text-base max-w-sm leading-relaxed">{error}</div>
        <button type="button" onClick={loadBootstrap} className={BTN_PRIMARY}>
          {lang === 'fa' ? 'تلاش مجدد' : 'Retry'}
        </button>
      </div>
    );
  }

  return (
    <LayoutShell
      t={t}
      lang={lang}
      isRtl={isRtl}
      tab={tab}
      admin={admin}
      stats={stats}
      menuSections={menuSections}
      refreshing={refreshing}
      toast={toast}
      isFullscreen={isFullscreen}
      canFullscreen={canFullscreen}
      onToggleFullscreen={toggleFullscreen}
      onNavigate={setTab}
      onToggleLanguage={toggleLanguage}
      onRefresh={() => loadTabData(tab, true)}
    >
      {tab === 'dashboard' && (
        <DashboardView
          t={t}
          isRtl={isRtl}
          stats={stats}
          menuSections={menuSections}
          onNavigate={setTab}
        />
      )}

      {tab === 'analytics' && (
        <AnalyticsView
          t={t}
          analytics={analytics}
          days={analyticsDays}
          onChangeDays={(d) => setAnalyticsDays(d)}
          onExportReport={handleExportReport}
        />
      )}

      {tab === 'audit' && (
        <AuditView
          t={t}
          isRtl={isRtl}
          auditData={auditData}
          actionFilter={auditMeta.actionFilter}
          onActionFilterChange={(actionFilter) => setAuditMeta({ page: 0, actionFilter })}
          onPageChange={(page) => setAuditMeta((prev) => ({ ...prev, page }))}
        />
      )}

      {tab === 'monitor' && (
        <MonitorView
          t={t}
          monitor={monitor}
          liveRefresh={liveRefresh}
          hasAdminPerm={hasAdminPerm}
          onToggleLive={() => setLiveRefresh((v) => !v)}
          onMonitorAction={handleMonitorAction}
          onClearCache={handleClearCache}
          formatAgo={formatAgo}
        />
      )}

      {tab === 'broadcast' && (
        <BroadcastView
          t={t}
          canSend={hasAdminPerm('broadcast.send')}
          broadcastData={broadcastData}
          broadcastForm={broadcastForm}
          setBroadcastForm={setBroadcastForm}
          templates={broadcastTemplates}
          onSaveTemplate={handleSaveTemplate}
          onDeleteTemplate={handleDeleteTemplate}
          estimatedRecipients={estimatedRecipients}
          estimating={estimatingBroadcast}
          liveRefresh={broadcastLiveRefresh}
          onToggleLive={() => setBroadcastLiveRefresh((v) => !v)}
          onPreviewBroadcast={handlePreviewBroadcast}
          onStartBroadcast={handleStartBroadcast}
          onPauseBroadcast={handlePauseBroadcast}
          onResumeBroadcast={handleResumeBroadcast}
          onCancelBroadcast={handleCancelBroadcast}
          onDeleteBroadcast={handleDeleteBroadcast}
        />
      )}

      {tab === 'sponsor' && (
        <SponsorView
          t={t}
          sponsors={sponsors}
          sponsorForm={sponsorForm}
          setSponsorForm={setSponsorForm}
          canManage={hasAdminPerm('sponsor.manage')}
          canClearCache={hasAdminPerm('cache.clear')}
          onAddSponsor={handleAddSponsor}
          onEditSponsor={handleEditSponsor}
          onCancelEditSponsor={handleCancelEditSponsor}
          onReorderSponsor={handleReorderSponsor}
          onToggleSponsor={handleToggleSponsor}
          onDeleteSponsor={handleDeleteSponsor}
          onClearGlobalCache={() => handleClearCache('global')}
        />
      )}

      {tab === 'bots' && (
        <BotsView
          t={t}
          isRtl={isRtl}
          bots={bots}
          botsMeta={botsMeta}
          canSuspend={hasAdminPerm('bots.suspend')}
          canDelete={hasAdminPerm('bots.delete')}
          onSearchChange={(q) => setBotsMeta((prev) => ({ ...prev, q, page: 0 }))}
          onPageChange={(page) => setBotsMeta((prev) => ({ ...prev, page }))}
          onToggleSuspend={handleToggleBotSuspend}
          onDelete={handleDeleteBot}
          onInspectBot={handleInspectBot}
          onExportBots={() => handleExportReport('bots', 'csv')}
        />
      )}

      {tab === 'users' && (
        <UsersView
          t={t}
          isRtl={isRtl}
          users={users}
          usersMeta={usersMeta}
          canGrantSlots={hasAdminPerm('users.slots')}
          canBan={hasAdminPerm('users.ban')}
          canMessage={hasAdminPerm('users.message') || hasAdminPerm('broadcast.send')}
          onSearchChange={(q) => setUsersMeta((prev) => ({ ...prev, q, page: 0 }))}
          onPageChange={(page) => setUsersMeta((prev) => ({ ...prev, page }))}
          onGrantSlot={handleGrantSlot}
          onToggleBan={handleToggleUserBan}
          onInspectUser={handleInspectUser}
          onSendDirectMessage={handleSendDirectMessage}
          onSetUserVip={handleSetUserVip}
          onExportUsers={() => handleExportReport('users', 'csv')}
        />
      )}

      {tab === 'admins' && (
        <AdminsView
          t={t}
          admin={admin}
          adminsData={adminsData}
          adminForm={adminForm}
          setAdminForm={setAdminForm}
          onAddAdmin={handleAddAdmin}
          onEditAdmin={handleEditAdmin}
          onCancelEditAdmin={handleCancelEditAdmin}
          onRemoveAdmin={handleRemoveAdmin}
        />
      )}

      {tab === 'settings' && (
        <SettingsView
          t={t}
          admin={admin}
          settings={settings}
          setSettings={setSettings}
          onSaveSettings={handleSaveSettings}
          onExportConfig={handleExportConfig}
          onImportConfig={handleImportConfig}
          resetStep={resetStep}
          setResetStep={setResetStep}
          resetForm={resetForm}
          setResetForm={setResetForm}
          onFactoryReset={handleFactoryReset}
        />
      )}
    </LayoutShell>
  );
}
