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
  maxVaultsPerBot: 5,
  maxForceJoinPerBot: 5,
  maxBatchFiles: 20,
  defaultAutoDeleteSeconds: Number(process.env.DEFAULT_AUTO_DELETE_SECONDS || 60),
  defaultForceJoinCacheTtl: 180,
  globalForceJoinCacheTtl: 180,
  rateLimitPerMinute: 25,
  pollIntervalSeconds: Number(process.env.POLL_INTERVAL_SECONDS || 2),
  idlePollIntervalSeconds: 15,
  idleThresholdSeconds: 300,
  pollerBatchSize: 15,
  sponsorForceJoinEnabled: true,
  sponsorMessageFa: '',
  sponsorMessageEn: '',
  defaultLang: process.env.DEFAULT_LANG || 'fa',
  botNameFa: process.env.NAME_FA || process.env.NAME || 'آپمینال',
  botNameEn: process.env.NAME_EN || process.env.NAME || 'Upminal',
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
    for (const [key, value] of Object.entries(patch)) {
      if (!allowed.includes(key)) continue;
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
