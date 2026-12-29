import React, { useEffect, useState, useCallback } from 'react';
import {
  LayoutDashboard,
  Megaphone,
  Bot,
  Users,
  Shield,
  Settings,
  Activity as ActivityIcon,
  RefreshCw,
  Plus,
  Trash2,
  Ban,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Globe,
  Eraser,
  Zap,
  Star,
  Send,
  Search,
  ChevronLeft,
  ChevronRight,
  XCircle,
  AlertTriangle,
} from 'lucide-react';
import { callAdminApi } from './api/client.js';

const LABELS = {
  fa: {
    brand: 'پنل مدیریت آپمینال',
    tabs: {
      dashboard: 'داشبورد',
      monitor: 'پس‌زمینه',
      broadcast: 'همگانی',
      sponsor: 'سراسری',
      bots: 'ربات‌ها',
      users: 'کاربران',
      admins: 'ادمین‌ها',
      settings: 'تنظیمات',
    },
    stats: {
      users: 'کل کاربران',
      activeUsers: 'در دسترس',
      blockedUsers: 'بلاک شده',
      bannedUsers: 'مسدود شده',
      bots: 'کل ربات‌ها',
      activeBots: 'ربات‌های فعال',
      files: 'کل فایل‌ها',
      downloads: 'کل دانلودها',
      sponsors: 'کانال‌های حمایتی',
      deletions: 'حذف‌های در صف',
      poller: 'وضعیت Poller',
    },
    monitor: {
      title: 'مانیتور زنده پس‌زمینه و کش‌ها',
      liveOn: 'رفرش زنده ۵ ثانیه‌ای: روشن',
      liveOff: 'رفرش زنده ۵ ثانیه‌ای: خاموش',
      poller: 'موتور Poller ربات‌ها',
      watchdog: 'Watchdog کرون (۱ دقیقه)',
      deletions: 'ورکر حذف خودکار',
      stars: 'درآمد استارز',
      pending: 'در صف حذف',
      done: 'حذف‌شده',
      failed: 'خطادار',
      globalCache: 'کش جوین سراسری',
      botCache: 'کش جوین ربات‌ها',
      runCleanup: 'اجرای فوری پاکسازی',
      wakePoller: 'بیدار کردن Poller',
      purgeDone: 'پاک کردن تاریخچه حذف‌شده',
      clearGlobalCache: 'پاکسازی کش سراسری',
      clearBotCache: 'پاکسازی کش ربات‌ها',
      clearAllCache: 'پاکسازی همه کش‌ها',
      recentQueue: 'آخرین صف‌های حذف خودکار',
      ago: 'ثانیه پیش',
      never: 'ثبت نشده',
    },
    sponsor: {
      title: 'جوین اجباری سراسری (بررسی واقعی با ربات اصلی)',
      subtitle: 'در حالت real_check (پیش‌فرض)، ربات اصلی را در کانال ادمین کنید و آیدی عددی (-100...) را وارد نمایید تا عضویت واقعی با کش هوشمند بررسی شود.',
      namePh: 'عنوان دکمه (مثلاً کانال رسمی)',
      linkPh: 'لینک دعوت (https://t.me/...)',
      chatIdPh: 'آیدی عددی کانال (-100...) برای بررسی واقعی',
      modeReal: 'بررسی واقعی با ربات اصلی (پیشنهادی)',
      modeSoftOnce: 'نمایش یک‌باره (لینک خارجی)',
      modeSoftCooldown: 'نمایش دوره‌ای (ساعتی)',
      applyBoth: 'آپلودر + واسط (هر دو)',
      applyUploader: 'فقط ربات آپلودر',
      applyRelay: 'فقط ربات واسط',
      impressionsPh: 'سقف نمایش (0 = نامحدود)',
      save: 'ذخیره کانال',
      impressions: 'نمایش',
      clicks: 'تأیید',
    },
    bots: {
      title: 'مدیریت ربات‌های ساخته‌شده',
      searchPh: 'جستجو با یوزرنیم، آیدی ربات یا مالک...',
      owner: 'مالک',
      users: 'کاربر',
      files: 'فایل',
      downloads: 'دانلود',
      suspend: 'تعلیق',
      unsuspend: 'رفع تعلیق',
      delete: 'حذف',
    },
    users: {
      title: 'کاربران ربات مدیریت',
      searchPh: 'جستجو با آیدی، نام یا یوزرنیم...',
      ban: 'مسدود',
      unban: 'رفع مسدودیت',
      slots: 'ظرفیت اضافه',
    },
    broadcast: {
      title: 'ارسال پیام همگانی (مخصوص ادمین پلتفرم)',
      subtitle: 'ارسال در پس‌زمینه با رعایت محدودیت تلگرام (429) و ثبت خودکار کاربران بلاک‌شده (403).',
      targetManager: 'ربات اصلی مدیریت',
      targetAllBots: 'همه ربات‌های آپلودر فعال',
      targetSingleBot: 'یک ربات مشخص',
      selectBot: 'انتخاب ربات مقصد...',
      textPh: 'متن پیام همگانی (پشتیبانی از تگ‌های HTML مانند <b>بولد</b> و <a href="...">لینک</a>)...',
      send: 'شروع ارسال همگانی',
      history: 'تاریخچه و وضعیت زنده ارسال‌ها',
      cancel: 'لغو ارسال',
      reachable: 'کاربر در دسترس',
    },
    admins: {
      title: 'ادمین‌های پلتفرم (RBAC)',
      rootAdmins: 'ادمین‌های اصلی (.env)',
      addAdmin: 'افزودن ادمین',
      userIdPh: 'آیدی عددی کاربر',
      labelPh: 'برچسب (مثلاً پشتیبان)',
    },
    settings: {
      title: 'تنظیمات کلی پلتفرم و استارز',
      maintenance: 'حالت نگهداری (Maintenance Mode)',
      allowNewBots: 'اجازه ساخت ربات جدید',
      sponsorEnabled: 'فعال‌سازی جوین اجباری سراسری',
      freeBots: 'حداکثر ربات رایگان هر کاربر',
      starPrice: 'قیمت هر ربات اضافه (استارز XTR)',
      maxTotalBots: 'سقف کل ربات هر کاربر (0 = نامحدود)',
      maxVaults: 'سقف مخزن برای هر ربات',
      autoDelete: 'حذف خودکار پیش‌فرض (ثانیه)',
      globalCacheTtl: 'مدت کش جوین سراسری (ثانیه)',
      rateLimit: 'ضداسپم (درخواست در دقیقه)',
      pollInterval: 'بازه Polling فعال (ثانیه)',
      idleInterval: 'بازه Polling غیرفعال (ثانیه)',
      sponsorMsgFa: 'متن سفارشی جوین سراسری (فارسی)',
      sponsorMsgEn: 'متن سفارشی جوین سراسری (انگلیسی)',
      save: 'ذخیره تنظیمات',
      saved: 'تنظیمات ذخیره شد',
      dangerZone: 'منطقه خطر — ریست بزرگ پلتفرم (Factory Reset)',
      dangerDesc: 'این عملیات غیرقابل بازگشت است و کل دیتابیس (تمامی ربات‌ها، فایل‌ها، پکیج‌ها، مخازن، کاربران، جوین‌های اجباری، پرداخت‌ها، ادمین‌ها و تنظیمات) را پاک کرده و پلتفرم را از صفر شروع می‌کند.',
      startReset: 'شروع ریست بزرگ (Factory Reset)',
      step1Warn: 'تأیید مرحله ۱ از ۳: آیا مطمئن هستید که می‌خواهید کل داده‌های پلتفرم را برای همیشه پاک کنید؟',
      continueBtn: 'بله، ادامه به مرحله بعد',
      phrasePh: 'عبارت RESET را دقیقاً تایپ کنید',
      passPh: 'رمز عبور ریست بزرگ (تنظیم‌شده در .env)',
      step2Btn: 'تأیید مرحله ۲ و رفتن به تأیید نهایی',
      step3Warn: 'تأیید نهایی (مرحله ۳ از ۳): پس از زدن دکمه قرمز زیر، هیچ راه بازگشتی وجود ندارد!',
      executeReset: 'اجرای قطعی ریست بزرگ از صفر',
      cancelBtn: 'انصراف',
      resetDone: 'ریست بزرگ با موفقیت انجام شد. پلتفرم از صفر آماده است.',
    },
  },
  en: {
    brand: 'Upminal Admin Panel',
    tabs: {
      dashboard: 'Home',
      monitor: 'Jobs',
      broadcast: 'Broadcast',
      sponsor: 'Sponsor',
      bots: 'Bots',
      users: 'Users',
      admins: 'Admins',
      settings: 'Settings',
    },
    stats: {
      users: 'Total Users',
      activeUsers: 'Reachable',
      blockedUsers: 'Blocked Bot',
      bannedUsers: 'Banned',
      bots: 'Managed Bots',
      activeBots: 'Active Bots',
      files: 'Total Files',
      downloads: 'Downloads',
      sponsors: 'Active Sponsors',
      deletions: 'Pending Deletes',
      poller: 'Poller Heartbeat',
    },
    monitor: {
      title: 'Live Background Workers & Cache Monitor',
      liveOn: 'Live 5s Refresh: ON',
      liveOff: 'Live 5s Refresh: OFF',
      poller: 'Managed Bot Poller',
      watchdog: 'Cron Watchdog (1m)',
      deletions: 'Auto-Delete Worker',
      stars: 'Stars Revenue',
      pending: 'Pending',
      done: 'Deleted',
      failed: 'Failed',
      globalCache: 'Global FJ Cache',
      botCache: 'Bot FJ Cache',
      runCleanup: 'Run Cleanup Now',
      wakePoller: 'Wake Poller Now',
      purgeDone: 'Purge Done History',
      clearGlobalCache: 'Clear Global FJ Cache',
      clearBotCache: 'Clear Bot FJ Cache',
      clearAllCache: 'Clear All FJ Caches',
      recentQueue: 'Recent Scheduled Deletions',
      ago: 's ago',
      never: 'Never',
    },
    sponsor: {
      title: 'Global Sponsor Force-Join (Real Check via Manager Bot)',
      subtitle: 'In real_check (default), add your Manager Bot as admin in the channel and enter its numeric Chat ID (-100...) for real cached membership verification.',
      namePh: 'Button title (e.g. Official Channel)',
      linkPh: 'Invite URL (https://t.me/...)',
      chatIdPh: 'Numeric Chat ID (-100...) for real_check',
      modeReal: 'Real Check via Manager Bot (Recommended)',
      modeSoftOnce: 'One-Time Soft Prompt (External Link)',
      modeSoftCooldown: 'Cooldown Soft Prompt',
      applyBoth: 'Uploader + Relay (Both)',
      applyUploader: 'Uploader Bot Only',
      applyRelay: 'Relay Bot Only',
      impressionsPh: 'Impression cap (0 = unlimited)',
      save: 'Save Channel',
      impressions: 'Views',
      clicks: 'Verified',
    },
    bots: {
      title: 'Managed Uploader Bots',
      searchPh: 'Search by username, bot ID, or owner...',
      owner: 'Owner',
      users: 'Users',
      files: 'Files',
      downloads: 'Downloads',
      suspend: 'Suspend',
      unsuspend: 'Unsuspend',
      delete: 'Delete',
    },
    users: {
      title: 'Platform Users',
      searchPh: 'Search by ID, name, or username...',
      ban: 'Ban',
      unban: 'Unban',
      slots: 'Extra Slots',
    },
    broadcast: {
      title: 'Admin-Only Background Broadcast',
      subtitle: 'Runs asynchronously in batches with 429 retry_after handling and automatic 403 blocked marking.',
      targetManager: 'Manager Bot Users',
      targetAllBots: 'All Active Managed Bots',
      targetSingleBot: 'Specific Managed Bot',
      selectBot: 'Select target bot...',
      textPh: 'Broadcast message (HTML supported: <b>bold</b>, <a href="...">link</a>)...',
      send: 'Start Broadcast',
      history: 'Broadcast Jobs & Live Progress',
      cancel: 'Cancel',
      reachable: 'reachable users',
    },
    admins: {
      title: 'Platform Admins (RBAC)',
      rootAdmins: 'Root Admins (.env)',
      addAdmin: 'Add Admin',
      userIdPh: 'Telegram User ID',
      labelPh: 'Label (e.g. Moderator)',
    },
    settings: {
      title: 'Platform & Telegram Stars Settings',
      maintenance: 'Maintenance Mode',
      allowNewBots: 'Allow New Bot Creation',
      sponsorEnabled: 'Enable Global Sponsor Force-Join',
      freeBots: 'Free Bots per User',
      starPrice: 'Extra Bot Slot Price (Stars XTR)',
      maxTotalBots: 'Max Total Bots per User (0 = unlimited)',
      maxVaults: 'Max Vaults per Bot',
      autoDelete: 'Default Auto-Delete (seconds)',
      globalCacheTtl: 'Global FJ Cache TTL (seconds)',
      rateLimit: 'Anti-Spam Rate Limit (/min)',
      pollInterval: 'Active Poll Interval (seconds)',
      idleInterval: 'Idle Poll Interval (seconds)',
      sponsorMsgFa: 'Custom Sponsor Prompt (FA)',
      sponsorMsgEn: 'Custom Sponsor Prompt (EN)',
      save: 'Save Settings',
      saved: 'Settings saved',
      dangerZone: 'Danger Zone — Factory Reset (Big Reset)',
      dangerDesc: 'Irreversible action: permanently wipes all database tables (all bots, files, batches, vaults, users, force-joins, payments, sub-admins, and settings) and resets the platform to zero.',
      startReset: 'Start Factory Reset',
      step1Warn: 'Confirmation 1 of 3: Are you sure you want to permanently wipe ALL platform data?',
      continueBtn: 'Yes, Continue',
      phrasePh: 'Type RESET exactly',
      passPh: 'Factory Reset Password (from .env)',
      step2Btn: 'Continue to Final Confirmation',
      step3Warn: 'Final Confirmation (3 of 3): Pressing the red button below immediately erases everything!',
      executeReset: 'Execute Factory Reset Now',
      cancelBtn: 'Cancel',
      resetDone: 'Factory Reset complete. Platform is now clean from zero.',
    },
  },
};

export default function App() {
  const [lang, setLang] = useState('fa');
  const [tab, setTab] = useState('dashboard');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [liveRefresh, setLiveRefresh] = useState(true);

  const [admin, setAdmin] = useState(null);
  const [stats, setStats] = useState(null);
  const [monitor, setMonitor] = useState(null);
  const [settings, setSettings] = useState({});
  const [sponsors, setSponsors] = useState([]);
  const [bots, setBots] = useState([]);
  const [botsMeta, setBotsMeta] = useState({ total: 0, page: 0, q: '' });
  const [users, setUsers] = useState([]);
  const [usersMeta, setUsersMeta] = useState({ total: 0, page: 0, q: '' });
  const [broadcastData, setBroadcastData] = useState({ managerReachable: 0, allBotsReachableTotal: 0, bots: [], jobs: [] });
  const [broadcastForm, setBroadcastForm] = useState({ targetType: 'manager', targetBotId: '', text: '' });
  const [resetStep, setResetStep] = useState(0); // 0=idle, 1=warn, 2=credentials, 3=final confirm
  const [resetForm, setResetForm] = useState({ confirmPhrase: '', password: '' });
  const [adminsData, setAdminsData] = useState({ rootAdmins: [], items: [], allPermissions: [] });

  const [sponsorForm, setSponsorForm] = useState({
    title: '',
    inviteLink: '',
    chatId: '',
    checkMode: 'real_check',
    applyOn: 'both',
    cooldownHours: 24,
    targetScope: 'all',
    targetImpressions: 0,
  });

  const [adminForm, setAdminForm] = useState({
    userId: '',
    label: '',
    permissions: ['dashboard.view', 'sponsor.manage'],
  });

  const t = LABELS[lang];

  const notify = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2500);
  };

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    const wa = window?.Telegram?.WebApp;
    if (wa) {
      wa.ready();
      wa.expand();
      const userLang = wa.initDataUnsafe?.user?.language_code;
      if (userLang && userLang.startsWith('en')) setLang('en');
    }
  }, []);

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await callAdminApi('bootstrap');
      setAdmin(data.admin);
      setStats(data.stats);
      setSettings(data.settings || {});
    } catch (e) {
      setError(e.message || 'Failed to load admin panel');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTabData = useCallback(async (activeTab) => {
    try {
      if (activeTab === 'dashboard') {
        const d = await callAdminApi('getDashboard');
        setStats(d.stats);
      } else if (activeTab === 'monitor') {
        const d = await callAdminApi('getBackgroundMonitor');
        setMonitor(d);
      } else if (activeTab === 'broadcast') {
        const d = await callAdminApi('listBroadcastTargets');
        setBroadcastData(d);
      } else if (activeTab === 'sponsor') {
        const d = await callAdminApi('listSponsorChannels');
        setSponsors(d.items || []);
      } else if (activeTab === 'bots') {
        const d = await callAdminApi('listManagedBots', { q: botsMeta.q, page: botsMeta.page, pageSize: 15 });
        setBots(d.items || []);
        setBotsMeta((prev) => ({ ...prev, total: d.total ?? (d.items || []).length }));
      } else if (activeTab === 'users') {
        const d = await callAdminApi('listUsers', { q: usersMeta.q, page: usersMeta.page, pageSize: 15 });
        setUsers(d.items || []);
        setUsersMeta((prev) => ({ ...prev, total: d.total ?? (d.items || []).length }));
      } else if (activeTab === 'admins') {
        const d = await callAdminApi('listAdmins');
        setAdminsData(d);
      } else if (activeTab === 'settings') {
        const d = await callAdminApi('getSettings');
        setSettings(d.settings || {});
      }
    } catch (err) {
      notify(err.message);
    }
  }, [botsMeta.q, botsMeta.page, usersMeta.q, usersMeta.page]);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (!loading && admin) {
      loadTabData(tab);
    }
  }, [tab, loading, admin, loadTabData]);

  // Live 5-second auto-refresh when on the Live Background Monitor tab
  useEffect(() => {
    if (tab !== 'monitor' || !liveRefresh || loading || !admin) return undefined;
    const timer = setInterval(() => {
      loadTabData('monitor');
    }, 5000);
    return () => clearInterval(timer);
  }, [tab, liveRefresh, loading, admin, loadTabData]);

  const handleAddSponsor = async (e) => {
    e.preventDefault();
    try {
      const res = await callAdminApi('upsertSponsorChannel', sponsorForm);
      setSponsors(res.items || []);
      setSponsorForm({
        title: '',
        inviteLink: '',
        chatId: '',
        checkMode: 'real_check',
        applyOn: 'both',
        cooldownHours: 24,
        targetScope: 'all',
        targetImpressions: 0,
      });
      notify('✅');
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
      await callAdminApi('deleteManagedBot', { botId });
      setBots((prev) => prev.filter((b) => b.botId !== botId));
    } catch (err) {
      notify(err.message);
    }
  };

  const handleToggleUserBan = async (chatId) => {
    try {
      const res = await callAdminApi('toggleUserBan', { chatId });
      setUsers((prev) => prev.map((u) => (u.chatId === chatId ? { ...u, isBanned: res.isBanned } : u)));
    } catch (err) {
      notify(err.message);
    }
  };

  const handleGrantSlot = async (chatId) => {
    try {
      const res = await callAdminApi('grantExtraBotSlots', { chatId, delta: 1 });
      setUsers((prev) => prev.map((u) => (u.chatId === chatId ? { ...u, extraBotSlots: res.extraBotSlots } : u)));
      notify('✅ +1 slot');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleAddAdmin = async (e) => {
    e.preventDefault();
    try {
      const res = await callAdminApi('upsertAdmin', adminForm);
      setAdminsData((prev) => ({ ...prev, items: res.items || [] }));
      setAdminForm({ userId: '', label: '', permissions: ['dashboard.view', 'sponsor.manage'] });
      notify('✅');
    } catch (err) {
      notify(err.message);
    }
  };

  const handleRemoveAdmin = async (userId) => {
    try {
      await callAdminApi('removeAdmin', { userId });
      setAdminsData((prev) => ({ ...prev, items: prev.items.filter((a) => a.userId !== userId) }));
    } catch (err) {
      notify(err.message);
    }
  };

  const handleStartBroadcast = async (e) => {
    e.preventDefault();
    try {
      await callAdminApi('startBroadcast', broadcastForm);
      setBroadcastForm((prev) => ({ ...prev, text: '' }));
      notify('🚀 Broadcast queued');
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
      notify(t.settings.resetDone);
      await loadBootstrap();
      setTab('dashboard');
    } catch (err) {
      notify(err.message);
    }
  };

  const formatAgo = (tsSec, nowSec) => {
    if (!tsSec) return t.monitor.never;
    const diff = Math.max(0, (nowSec || Math.floor(Date.now() / 1000)) - Number(tsSec));
    return `${diff} ${t.monitor.ago}`;
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm opacity-75">
        Loading Upminal Admin...
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center gap-3">
        <div className="text-red-400 font-semibold">{error}</div>
        <button onClick={loadBootstrap} className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium">
          Retry
        </button>
      </div>
    );
  }

  const navItems = [
    { id: 'dashboard', label: t.tabs.dashboard, icon: LayoutDashboard },
    { id: 'monitor', label: t.tabs.monitor, icon: ActivityIcon },
    { id: 'broadcast', label: t.tabs.broadcast, icon: Send },
    { id: 'sponsor', label: t.tabs.sponsor, icon: Megaphone },
    { id: 'bots', label: t.tabs.bots, icon: Bot },
    { id: 'users', label: t.tabs.users, icon: Users },
    { id: 'admins', label: t.tabs.admins, icon: Shield },
    { id: 'settings', label: t.tabs.settings, icon: Settings },
  ];

  return (
    <div className="min-h-screen pb-20">
      <header className="sticky top-0 z-20 backdrop-blur-md bg-slate-950/85 border-b border-slate-800 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-blue-400" />
          <h1 className="font-bold text-base">{t.brand}</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setLang(lang === 'fa' ? 'en' : 'fa')}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1"
          >
            <Globe className="w-4 h-4" />
            <span>{lang === 'fa' ? 'EN' : 'FA'}</span>
          </button>
          <button onClick={() => loadTabData(tab)} className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 bg-blue-600 text-white text-xs px-4 py-2 rounded-full shadow-lg">
          {toast}
        </div>
      )}

      <main className="p-4 max-w-3xl mx-auto space-y-4">
        {/* Dashboard */}
        {tab === 'dashboard' && stats && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              [t.stats.users, stats.totalUsers],
              [t.stats.activeUsers, stats.activeUsers],
              [t.stats.blockedUsers, stats.blockedUsers],
              [t.stats.bannedUsers, stats.bannedUsers],
              [t.stats.bots, stats.totalBots],
              [t.stats.activeBots, stats.activeBots],
              [t.stats.files, stats.totalFiles],
              [t.stats.downloads, stats.totalDownloads],
              [t.stats.sponsors, stats.activeSponsors],
              [t.stats.deletions, stats.pendingDeletions],
              [
                t.stats.poller,
                stats.pollerHeartbeat?.at
                  ? new Date(stats.pollerHeartbeat.at * 1000).toLocaleTimeString()
                  : 'Idle',
              ],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
                <div className="text-xs text-slate-400">{label}</div>
                <div className="text-xl font-bold mt-1">{value}</div>
              </div>
            ))}
          </div>
        )}

        {/* Live Background & Cache Monitor */}
        {tab === 'monitor' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm">{t.monitor.title}</h2>
              <button
                onClick={() => setLiveRefresh((v) => !v)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium ${
                  liveRefresh ? 'bg-emerald-600/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {liveRefresh ? t.monitor.liveOn : t.monitor.liveOff}
              </button>
            </div>

            {monitor && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5">
                    <div className="text-xs text-slate-400">{t.monitor.poller}</div>
                    <div className="text-sm font-bold text-emerald-400 mt-1">
                      {formatAgo(monitor.pollerHeartbeat?.at, monitor.nowSec)}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Active bots: {monitor.pollerHeartbeat?.activeBots ?? 0}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5">
                    <div className="text-xs text-slate-400">{t.monitor.watchdog}</div>
                    <div className="text-sm font-bold text-blue-400 mt-1">
                      {formatAgo(monitor.watchdogHeartbeat?.at, monitor.nowSec)}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5">
                    <div className="text-xs text-slate-400">{t.monitor.deletions}</div>
                    <div className="text-sm font-bold text-amber-300 mt-1">
                      {formatAgo(monitor.deletionsHeartbeat?.at, monitor.nowSec)}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {t.monitor.pending}: {monitor.queue?.pending ?? 0} • {t.monitor.done}: {monitor.queue?.done ?? 0} • {t.monitor.failed}: {monitor.queue?.failed ?? 0}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5">
                    <div className="text-xs text-slate-400">{t.monitor.stars}</div>
                    <div className="text-sm font-bold text-yellow-300 mt-1">
                      ⭐️ {monitor.stars?.totalStars ?? 0} ({monitor.stars?.txCount ?? 0})
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {t.monitor.globalCache}: {monitor.caches?.globalForceJoin ?? 0} | {t.monitor.botCache}: {monitor.caches?.botForceJoin ?? 0}
                    </div>
                  </div>
                </div>

                {/* Live Control Buttons */}
                <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 grid grid-cols-2 gap-2">
                  <button
                    onClick={() => handleMonitorAction('runCleanupNow')}
                    className="py-2 px-3 rounded-xl bg-blue-600/20 text-blue-300 text-xs font-medium flex items-center justify-center gap-1.5"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    {t.monitor.runCleanup}
                  </button>
                  <button
                    onClick={() => handleMonitorAction('wakePollerNow')}
                    className="py-2 px-3 rounded-xl bg-emerald-600/20 text-emerald-300 text-xs font-medium flex items-center justify-center gap-1.5"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    {t.monitor.wakePoller}
                  </button>
                  <button
                    onClick={() => handleMonitorAction('purgeCompletedDeletions')}
                    className="py-2 px-3 rounded-xl bg-slate-800 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {t.monitor.purgeDone}
                  </button>
                  <button
                    onClick={() => handleClearCache('all')}
                    className="py-2 px-3 rounded-xl bg-amber-500/20 text-amber-300 text-xs font-medium flex items-center justify-center gap-1.5"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    {t.monitor.clearAllCache}
                  </button>
                  <button
                    onClick={() => handleClearCache('global')}
                    className="py-2 px-3 rounded-xl bg-slate-800 text-slate-300 text-xs font-medium"
                  >
                    {t.monitor.clearGlobalCache}
                  </button>
                  <button
                    onClick={() => handleClearCache('bot')}
                    className="py-2 px-3 rounded-xl bg-slate-800 text-slate-300 text-xs font-medium"
                  >
                    {t.monitor.clearBotCache}
                  </button>
                </div>

                {/* Recent Scheduled Deletions Queue */}
                <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-slate-300">{t.monitor.recentQueue}</div>
                  {(monitor.recentDeletions || []).length === 0 ? (
                    <div className="text-xs text-slate-500">—</div>
                  ) : (
                    <div className="space-y-1.5">
                      {(monitor.recentDeletions || []).map((row) => {
                        const remain = Math.max(0, Number(row.deleteAt || 0) - Number(monitor.nowSec || 0));
                        return (
                          <div key={row.id} className="text-xs bg-slate-950 rounded-xl p-2.5 flex items-center justify-between gap-2">
                            <div className="font-mono truncate">
                              #{row.id} bot:{row.botId} msg:{row.messageId}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {row.status === 'pending' && <span className="text-amber-300">{remain}s</span>}
                              <span
                                className={`px-2 py-0.5 rounded-md ${
                                  row.status === 'done'
                                    ? 'bg-emerald-600/20 text-emerald-300'
                                    : row.status === 'failed'
                                      ? 'bg-red-600/20 text-red-300'
                                      : 'bg-blue-600/20 text-blue-300'
                                }`}
                              >
                                {row.status}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* Admin-Only Broadcast */}
        {tab === 'broadcast' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
              <h2 className="font-bold text-sm">{t.broadcast.title}</h2>
              <p className="text-xs text-slate-400">{t.broadcast.subtitle}</p>
              <form onSubmit={handleStartBroadcast} className="space-y-2.5">
                <select
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                  value={broadcastForm.targetType}
                  onChange={(e) => setBroadcastForm({ ...broadcastForm, targetType: e.target.value })}
                >
                  <option value="manager">
                    {t.broadcast.targetManager} ({broadcastData.managerReachable} {t.broadcast.reachable})
                  </option>
                  <option value="all_bots">
                    {t.broadcast.targetAllBots} ({broadcastData.allBotsReachableTotal} {t.broadcast.reachable})
                  </option>
                  <option value="single_bot">{t.broadcast.targetSingleBot}</option>
                </select>

                {broadcastForm.targetType === 'single_bot' && (
                  <select
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                    value={broadcastForm.targetBotId}
                    onChange={(e) => setBroadcastForm({ ...broadcastForm, targetBotId: e.target.value })}
                    required
                  >
                    <option value="">{t.broadcast.selectBot}</option>
                    {(broadcastData.bots || []).map((b) => (
                      <option key={b.botId} value={b.botId}>
                        @{b.username} — {b.reachableUsers} {t.broadcast.reachable} ({b.status})
                      </option>
                    ))}
                  </select>
                )}

                <textarea
                  rows="4"
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                  placeholder={t.broadcast.textPh}
                  value={broadcastForm.text}
                  onChange={(e) => setBroadcastForm({ ...broadcastForm, text: e.target.value })}
                  required
                />

                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
                >
                  <Send className="w-4 h-4" />
                  {t.broadcast.send}
                </button>
              </form>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-300">{t.broadcast.history}</div>
              {(broadcastData.jobs || []).map((job) => (
                <div key={job.id} className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">
                      #{job.id} • {job.targetType}{job.targetBotId ? ` (${job.targetBotId})` : ''}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-blue-600/20 text-blue-300">{job.status}</span>
                  </div>
                  <div className="text-xs text-slate-400 truncate">{job.text}</div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      ✅ {job.sentCount}/{job.totalRecipients} • ⛔ {job.blockedCount} • ❌ {job.failedCount}
                    </span>
                    {(job.status === 'queued' || job.status === 'running') && (
                      <button
                        onClick={() => handleCancelBroadcast(job.id)}
                        className="text-red-400 flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        {t.broadcast.cancel}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Global Sponsor Force-Join */}
        {tab === 'sponsor' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-sm">{t.sponsor.title}</h2>
                <button
                  onClick={() => handleClearCache('global')}
                  className="px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-300 text-[11px] flex items-center gap-1"
                >
                  <Eraser className="w-3 h-3" />
                  {t.monitor.clearGlobalCache}
                </button>
              </div>
              <p className="text-xs text-slate-400">{t.sponsor.subtitle}</p>
              <form onSubmit={handleAddSponsor} className="space-y-2.5">
                <input
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                  placeholder={t.sponsor.namePh}
                  value={sponsorForm.title}
                  onChange={(e) => setSponsorForm({ ...sponsorForm, title: e.target.value })}
                  required
                />
                <input
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                  placeholder={t.sponsor.linkPh}
                  value={sponsorForm.inviteLink}
                  onChange={(e) => setSponsorForm({ ...sponsorForm, inviteLink: e.target.value })}
                  required
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                    value={sponsorForm.checkMode}
                    onChange={(e) => setSponsorForm({ ...sponsorForm, checkMode: e.target.value })}
                  >
                    <option value="real_check">{t.sponsor.modeReal}</option>
                    <option value="soft_once">{t.sponsor.modeSoftOnce}</option>
                    <option value="soft_cooldown">{t.sponsor.modeSoftCooldown}</option>
                  </select>
                  <select
                    className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                    value={sponsorForm.applyOn}
                    onChange={(e) => setSponsorForm({ ...sponsorForm, applyOn: e.target.value })}
                  >
                    <option value="both">{t.sponsor.applyBoth}</option>
                    <option value="uploader">{t.sponsor.applyUploader}</option>
                    <option value="relay">{t.sponsor.applyRelay}</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                    placeholder={t.sponsor.chatIdPh}
                    value={sponsorForm.chatId}
                    onChange={(e) => setSponsorForm({ ...sponsorForm, chatId: e.target.value })}
                  />
                  <input
                    type="number"
                    min="0"
                    className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                    placeholder={t.sponsor.impressionsPh}
                    value={sponsorForm.targetImpressions}
                    onChange={(e) => setSponsorForm({ ...sponsorForm, targetImpressions: Number(e.target.value) })}
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  {t.sponsor.save}
                </button>
              </form>
            </div>

            <div className="space-y-2">
              {sponsors.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm truncate">{ch.title}</div>
                    <div className="text-xs text-slate-400 truncate">{ch.inviteLink}</div>
                    <div className="text-[11px] text-slate-400 mt-1 flex flex-wrap gap-2">
                      <span>{ch.checkMode}</span>
                      <span>• {ch.applyOn || 'both'}</span>
                      {ch.chatId && <span>• ID: {ch.chatId}</span>}
                      <span>• {t.sponsor.impressions}: {ch.currentImpressions || 0}</span>
                      <span>• {t.sponsor.clicks}: {ch.currentClicks || 0}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => handleToggleSponsor(ch)}
                      className={`p-2 rounded-xl ${ch.isActive ? 'bg-emerald-600/20 text-emerald-400' : 'bg-slate-800 text-slate-400'}`}
                    >
                      {ch.isActive ? <CheckCircle2 className="w-4 h-4" /> : <PauseCircle className="w-4 h-4" />}
                    </button>
                    <button onClick={() => handleDeleteSponsor(ch.id)} className="p-2 rounded-xl bg-red-600/20 text-red-400">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Managed Bots */}
        {tab === 'bots' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm">{t.bots.title} ({botsMeta.total})</h2>
            </div>
            <div className="flex items-center gap-2 rounded-xl bg-slate-900 border border-slate-800 px-3 py-2">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                className="w-full bg-transparent text-sm outline-none"
                placeholder={t.bots.searchPh}
                value={botsMeta.q}
                onChange={(e) => setBotsMeta({ ...botsMeta, q: e.target.value, page: 0 })}
              />
            </div>
            {bots.map((b) => (
              <div key={b.botId} className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm">@{b.username} {b.role === 'relay' ? '🔀' : '📦'}</div>
                  <div className="text-xs text-slate-400">
                    {t.bots.owner}: {b.ownerUserId} • {t.bots.users}: {b.usersCount ?? 0} • {t.bots.files}: {b.filesCount} • {t.bots.downloads}: {b.downloadsCount}
                  </div>
                  <div className="text-[11px] mt-1 text-blue-400">{b.status}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => handleToggleBotSuspend(b.botId)}
                    className="p-2 rounded-xl bg-amber-500/20 text-amber-300"
                    title={b.status === 'suspended' ? t.bots.unsuspend : t.bots.suspend}
                  >
                    {b.status === 'suspended' ? <PlayCircle className="w-4 h-4" /> : <PauseCircle className="w-4 h-4" />}
                  </button>
                  <button onClick={() => handleDeleteBot(b.botId)} className="p-2 rounded-xl bg-red-600/20 text-red-400" title={t.bots.delete}>
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
            {botsMeta.total > 15 && (
              <div className="flex items-center justify-center gap-3 pt-1">
                <button
                  disabled={botsMeta.page === 0}
                  onClick={() => setBotsMeta((p) => ({ ...p, page: Math.max(0, p.page - 1) }))}
                  className="p-2 rounded-xl bg-slate-800 disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <span className="text-xs text-slate-400">{botsMeta.page + 1} / {Math.ceil(botsMeta.total / 15)}</span>
                <button
                  disabled={(botsMeta.page + 1) * 15 >= botsMeta.total}
                  onClick={() => setBotsMeta((p) => ({ ...p, page: p.page + 1 }))}
                  className="p-2 rounded-xl bg-slate-800 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Platform Users */}
        {tab === 'users' && (
          <div className="space-y-3">
            <h2 className="font-bold text-sm">{t.users.title} ({usersMeta.total})</h2>
            <div className="flex items-center gap-2 rounded-xl bg-slate-900 border border-slate-800 px-3 py-2">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                className="w-full bg-transparent text-sm outline-none"
                placeholder={t.users.searchPh}
                value={usersMeta.q}
                onChange={(e) => setUsersMeta({ ...usersMeta, q: e.target.value, page: 0 })}
              />
            </div>
            {users.map((u) => (
              <div key={u.chatId} className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm truncate">{u.firstName || u.username || u.chatId}</div>
                  <div className="text-xs text-slate-400">
                    ID: {u.chatId} • {u.status} • {t.users.slots}: {u.extraBotSlots || 0} {u.isBanned ? '• BANNED' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => handleGrantSlot(u.chatId)}
                    className="px-2.5 py-1.5 rounded-xl bg-yellow-500/20 text-yellow-300 text-xs font-medium flex items-center gap-1"
                  >
                    <Star className="w-3.5 h-3.5" />
                    +1
                  </button>
                  <button
                    onClick={() => handleToggleUserBan(u.chatId)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1 ${
                      u.isBanned ? 'bg-emerald-600/20 text-emerald-300' : 'bg-red-600/20 text-red-300'
                    }`}
                  >
                    <Ban className="w-3.5 h-3.5" />
                    {u.isBanned ? t.users.unban : t.users.ban}
                  </button>
                </div>
              </div>
            ))}
            {usersMeta.total > 15 && (
              <div className="flex items-center justify-center gap-3 pt-1">
                <button
                  disabled={usersMeta.page === 0}
                  onClick={() => setUsersMeta((p) => ({ ...p, page: Math.max(0, p.page - 1) }))}
                  className="p-2 rounded-xl bg-slate-800 disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <span className="text-xs text-slate-400">{usersMeta.page + 1} / {Math.ceil(usersMeta.total / 15)}</span>
                <button
                  disabled={(usersMeta.page + 1) * 15 >= usersMeta.total}
                  onClick={() => setUsersMeta((p) => ({ ...p, page: p.page + 1 }))}
                  className="p-2 rounded-xl bg-slate-800 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Admins & RBAC */}
        {tab === 'admins' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-2">
              <div className="text-xs text-slate-400">{t.admins.rootAdmins}</div>
              <div className="flex flex-wrap gap-2">
                {(adminsData.rootAdmins || []).map((id) => (
                  <span key={id} className="px-2.5 py-1 rounded-lg bg-blue-600/20 text-blue-300 text-xs font-mono">
                    {id}
                  </span>
                ))}
              </div>
            </div>

            {admin?.isSuperAdmin && (
              <form onSubmit={handleAddAdmin} className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-2.5">
                <h3 className="font-semibold text-sm">{t.admins.addAdmin}</h3>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                    placeholder={t.admins.userIdPh}
                    value={adminForm.userId}
                    onChange={(e) => setAdminForm({ ...adminForm, userId: e.target.value })}
                    required
                  />
                  <input
                    className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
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
                        className={`px-2.5 py-1 rounded-lg text-xs border ${
                          active
                            ? 'bg-blue-600/25 border-blue-500 text-blue-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400'
                        }`}
                      >
                        {perm}
                      </button>
                    );
                  })}
                </div>
                <button type="submit" className="w-full py-2 rounded-xl bg-blue-600 text-white text-sm font-semibold">
                  {t.admins.addAdmin}
                </button>
              </form>
            )}

            <div className="space-y-2">
              {(adminsData.items || []).map((a) => (
                <div key={a.userId} className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-sm">{a.label || a.userId}</div>
                    <div className="text-xs text-slate-400 font-mono">{a.userId} • {(a.permissions || []).join(', ')}</div>
                  </div>
                  {admin?.isSuperAdmin && (
                    <button onClick={() => handleRemoveAdmin(a.userId)} className="p-2 rounded-xl bg-red-600/20 text-red-400">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Settings */}
        {tab === 'settings' && (
          <div className="space-y-4">
          <form onSubmit={handleSaveSettings} className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
            <h2 className="font-bold text-sm">{t.settings.title}</h2>
            {[
              ['maintenanceMode', t.settings.maintenance],
              ['allowNewBots', t.settings.allowNewBots],
              ['sponsorForceJoinEnabled', t.settings.sponsorEnabled],
            ].map(([key, label]) => (
              <label key={key} className="flex items-center justify-between py-1 text-sm">
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings[key])}
                  onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })}
                  className="w-5 h-5 accent-blue-600"
                />
              </label>
            ))}

            <div className="grid grid-cols-2 gap-2.5">
              {[
                ['freeBotsPerUser', t.settings.freeBots],
                ['extraBotStarPrice', t.settings.starPrice],
                ['maxTotalBotsPerUser', t.settings.maxTotalBots],
                ['maxVaultsPerBot', t.settings.maxVaults],
                ['defaultAutoDeleteSeconds', t.settings.autoDelete],
                ['globalForceJoinCacheTtl', t.settings.globalCacheTtl],
                ['rateLimitPerMinute', t.settings.rateLimit],
                ['pollIntervalSeconds', t.settings.pollInterval],
                ['idlePollIntervalSeconds', t.settings.idleInterval],
              ].map(([key, label]) => (
                <div key={key}>
                  <div className="text-xs text-slate-400 mb-1">{label}</div>
                  <input
                    type="number"
                    min="0"
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                    value={settings[key] ?? 0}
                    onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })}
                  />
                </div>
              ))}
            </div>

            <div>
              <div className="text-xs text-slate-400 mb-1">{t.settings.sponsorMsgFa}</div>
              <textarea
                rows="2"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                value={settings.sponsorMessageFa || ''}
                onChange={(e) => setSettings({ ...settings, sponsorMessageFa: e.target.value })}
              />
            </div>
            <div>
              <div className="text-xs text-slate-400 mb-1">{t.settings.sponsorMsgEn}</div>
              <textarea
                rows="2"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                value={settings.sponsorMessageEn || ''}
                onChange={(e) => setSettings({ ...settings, sponsorMessageEn: e.target.value })}
              />
            </div>

            <button type="submit" className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold">
              {t.settings.save}
            </button>
          </form>

          {admin?.isSuperAdmin && (
            <div className="rounded-2xl bg-red-950/30 border border-red-900/60 p-4 space-y-3">
              <div className="flex items-center gap-2 text-red-400 font-bold text-sm">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{t.settings.dangerZone}</span>
              </div>
              <p className="text-xs text-red-200/80 leading-relaxed">{t.settings.dangerDesc}</p>

              {resetStep === 0 && (
                <button
                  type="button"
                  onClick={() => setResetStep(1)}
                  className="w-full py-2.5 rounded-xl bg-red-600/20 hover:bg-red-600/30 border border-red-700/60 text-red-300 text-sm font-semibold"
                >
                  {t.settings.startReset}
                </button>
              )}

              {resetStep === 1 && (
                <div className="space-y-2.5 rounded-xl bg-slate-950/70 p-3 border border-red-800/60">
                  <div className="text-xs text-red-300 font-medium">{t.settings.step1Warn}</div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setResetStep(2)}
                      className="flex-1 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold"
                    >
                      {t.settings.continueBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetStep(0)}
                      className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs"
                    >
                      {t.settings.cancelBtn}
                    </button>
                  </div>
                </div>
              )}

              {resetStep === 2 && (
                <div className="space-y-2.5 rounded-xl bg-slate-950/70 p-3 border border-red-800/60">
                  <input
                    className="w-full rounded-xl bg-slate-900 border border-red-800/60 px-3 py-2 text-sm font-mono"
                    placeholder={t.settings.phrasePh}
                    value={resetForm.confirmPhrase}
                    onChange={(e) => setResetForm({ ...resetForm, confirmPhrase: e.target.value })}
                  />
                  <input
                    type="password"
                    className="w-full rounded-xl bg-slate-900 border border-red-800/60 px-3 py-2 text-sm font-mono"
                    placeholder={t.settings.passPh}
                    value={resetForm.password}
                    onChange={(e) => setResetForm({ ...resetForm, password: e.target.value })}
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={resetForm.confirmPhrase.trim().toUpperCase() !== 'RESET' || !resetForm.password}
                      onClick={() => setResetStep(3)}
                      className="flex-1 py-2 rounded-xl bg-red-600 disabled:opacity-40 text-white text-xs font-semibold"
                    >
                      {t.settings.step2Btn}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResetStep(0);
                        setResetForm({ confirmPhrase: '', password: '' });
                      }}
                      className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs"
                    >
                      {t.settings.cancelBtn}
                    </button>
                  </div>
                </div>
              )}

              {resetStep === 3 && (
                <div className="space-y-2.5 rounded-xl bg-red-950/80 p-3 border border-red-600">
                  <div className="text-xs text-red-200 font-bold">{t.settings.step3Warn}</div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleFactoryReset}
                      className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold"
                    >
                      {t.settings.executeReset}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResetStep(0);
                        setResetForm({ confirmPhrase: '', password: '' });
                      }}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs"
                    >
                      {t.settings.cancelBtn}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          </div>
        )}
      </main>

      {/* Bottom Tab Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-20 bg-slate-950/95 backdrop-blur border-t border-slate-800 px-1 py-1.5">
        <div className="max-w-3xl mx-auto grid grid-cols-8 gap-0.5">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`flex flex-col items-center py-1.5 rounded-xl text-[10px] font-medium transition ${
                  active ? 'text-blue-400 bg-blue-500/10' : 'text-slate-400'
                }`}
              >
                <Icon className="w-4 h-4 mb-0.5" />
                <span className="truncate max-w-full">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
