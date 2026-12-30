import { db } from 'sdk';
import { eq } from 'sdk/db';
import { platformSettings } from '../../../tgcloud/schema.js';

export const DEFAULT_PLATFORM_SETTINGS = {
  maintenanceMode: false,
  maintenanceMessageFa: '🛠 پلتفرم در حال بروزرسانی است. لطفاً کمی بعد مجدداً تلاش کنید.',
  maintenanceMessageEn: '🛠 Platform is under maintenance. Please try again shortly.',
  allowNewBots: true,
  freeBotsPerUser: Number(process.env.MAX_BOTS_PER_USER || 2),
  maxBotsPerUser: Number(process.env.MAX_BOTS_PER_USER || 2), // legacy alias
  extraBotStarPrice: 50, // Telegram Stars (XTR) per additional bot slot; 0 = disabled
  maxTotalBotsPerUser: 10, // hard cap (0 = unlimited with Stars)
  vipEnabled: false,
  vipStarPrice: 100, // Telegram Stars (XTR) per VIP period; 0 = disabled
  vipDurationDays: 30, // days per VIP purchase
  vipExtraBotSlots: 3, // bonus bot slots while VIP is active
  vipSkipSponsor: true, // active VIP users bypass Global Sponsor Force-Join
  vipRequireForPaidFiles: true, // require active VIP (or platform admin) to sell files/packs for Stars; false = free for all
  alertsEnabled: true,
  alertPollerStallMinutes: 3,
  alertDeletionFailThreshold: 10,
  alertBotRevoked: true,
  maxVaultsPerBot: 5,
  maxForceJoinPerBot: 5,
  maxBatchFiles: 20,
  defaultAutoDeleteSeconds: Number(process.env.DEFAULT_AUTO_DELETE_SECONDS || 30),
  defaultForceJoinCacheTtl: 180,
  globalForceJoinCacheTtl: 180,
  rateLimitPerMinute: 25,
  pollIntervalSeconds: Number(process.env.POLL_INTERVAL_SECONDS || 2),
  idlePollIntervalSeconds: 15,
  idleThresholdSeconds: 300,
  pollerBatchSize: 15,
  botHealthCheckEnabled: true,
  botHealthCheckIntervalHours: 24, // 24 = daily, 168 = weekly (1..720h)
  autoPurgeDeletedBots: true,
  sponsorForceJoinEnabled: true,
  sponsorMessageFa: '',
  sponsorMessageEn: '',
  supportEnabled: false,
  supportHandle: '',
  supportButtonTextFa: '',
  supportButtonTextEn: '',
  supportMessageFa: '',
  supportMessageEn: '',
  defaultLang: process.env.DEFAULT_LANG || 'fa',
  botNameFa: process.env.NAME_FA || process.env.NAME || 'آپمینال',
  botNameEn: process.env.NAME_EN || process.env.NAME || 'Upminal',
};

const clampInt = (min, max) => (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(min, Math.min(max, Math.floor(n)));
};
const asBool = (v) => Boolean(v);
const asStr = (maxLen = 1000) => (v) => String(v ?? '').slice(0, maxLen);

const SETTINGS_VALIDATORS = {
  maintenanceMode: asBool,
  maintenanceMessageFa: asStr(1000),
  maintenanceMessageEn: asStr(1000),
  allowNewBots: asBool,
  freeBotsPerUser: clampInt(0, 100),
  maxBotsPerUser: clampInt(0, 100),
  extraBotStarPrice: clampInt(0, 100000),
  maxTotalBotsPerUser: clampInt(0, 1000),
  vipEnabled: asBool,
  vipStarPrice: clampInt(0, 100000),
  vipDurationDays: clampInt(1, 365),
  vipExtraBotSlots: clampInt(0, 100),
  vipSkipSponsor: asBool,
  vipRequireForPaidFiles: asBool,
  alertsEnabled: asBool,
  alertPollerStallMinutes: clampInt(1, 1440),
  alertDeletionFailThreshold: clampInt(1, 10000),
  alertBotRevoked: asBool,
  maxVaultsPerBot: clampInt(1, 50),
  maxForceJoinPerBot: clampInt(1, 50),
  maxBatchFiles: clampInt(0, 100),
  defaultAutoDeleteSeconds: clampInt(0, 86400 * 7),
  defaultForceJoinCacheTtl: clampInt(10, 86400),
  globalForceJoinCacheTtl: clampInt(10, 86400),
  rateLimitPerMinute: clampInt(1, 1000),
  pollIntervalSeconds: clampInt(1, 60),
  idlePollIntervalSeconds: clampInt(5, 300),
  idleThresholdSeconds: clampInt(30, 86400),
  pollerBatchSize: clampInt(1, 50),
  botHealthCheckEnabled: asBool,
  botHealthCheckIntervalHours: clampInt(1, 720),
  autoPurgeDeletedBots: asBool,
  sponsorForceJoinEnabled: asBool,
  sponsorMessageFa: asStr(1000),
  sponsorMessageEn: asStr(1000),
  supportEnabled: asBool,
  supportHandle: asStr(120),
  supportButtonTextFa: asStr(64),
  supportButtonTextEn: asStr(64),
  supportMessageFa: asStr(1000),
  supportMessageEn: asStr(1000),
  defaultLang: (v) => (v === 'en' ? 'en' : 'fa'),
  botNameFa: asStr(120),
  botNameEn: asStr(120),
};

export class PlatformSettingsService {
  async getAll() {
    const rows = await db.select().from(platformSettings).all();
    const merged = { ...DEFAULT_PLATFORM_SETTINGS };
    for (const row of rows) {
      if (row.key in merged && row.value !== undefined) {
        merged[row.key] = row.value;
      }
    }
    return merged;
  }

  async get(key) {
    const row = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, key))
      .get();
    if (row && row.value !== undefined) return row.value;
    return DEFAULT_PLATFORM_SETTINGS[key];
  }

  async setMany(patch = {}) {
    const allowed = Object.keys(DEFAULT_PLATFORM_SETTINGS);
    for (const [key, rawValue] of Object.entries(patch)) {
      if (!allowed.includes(key)) continue;
      const validator = SETTINGS_VALIDATORS[key];
      const value = validator ? validator(rawValue) : rawValue;
      if (value === undefined) continue;
      await db
        .insert(platformSettings)
        .values({ key, value, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: platformSettings.key,
          set: { value, updatedAt: new Date() },
        })
        .run();
    }
    return this.getAll();
  }
}

export const platformSettingsService = new PlatformSettingsService();
