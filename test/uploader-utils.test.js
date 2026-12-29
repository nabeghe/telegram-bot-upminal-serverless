import { describe, it, expect } from 'vitest';
import { generateFileSecret } from '../src/uploader/SecretGenerator.js';
import { formatUploaderMessage } from '../src/uploader/MessageFormatter.js';
import { detectMedia } from '../src/uploader/UploadHandler.js';
import { buildDefaultManagedBotProfile, resolveManagedBotLang } from '../src/services/ManagedBotService.js';

describe('Uploader Utilities', () => {
  it('generates non-numeric f-<secret> tokens', () => {
    const seen = new Set();
    for (let i = 0; i < 50; i++) {
      const s = generateFileSecret(12);
      expect(s.startsWith('f-')).toBe(true);
      expect(s.length).toBe(14);
      expect(/^f-\d+$/.test(s)).toBe(false);
      seen.add(s);
    }
    expect(seen.size).toBe(50);
  });

  it('formats uploader templates with HTML escaping and custom overrides', () => {
    const html = formatUploaderMessage('welcome', { user_name: '<b>Hacker</b>' }, {}, 'en');
    expect(html).toContain('&lt;b&gt;Hacker&lt;/b&gt;');

    const custom = formatUploaderMessage(
      'welcome',
      { user_name: 'Sara' },
      { messages: { welcome: 'Custom Hi {user_name}' } },
      'en',
    );
    expect(custom).toBe('Custom Hi Sara');
  });

  it('detects all supported Telegram media types', () => {
    expect(detectMedia({ document: { file_name: 'a.pdf' } })).toEqual({ type: 'document', fileName: 'a.pdf' });
    expect(detectMedia({ video: { file_name: 'v.mp4' } })).toEqual({ type: 'video', fileName: 'v.mp4' });
    expect(detectMedia({ photo: [{ file_id: '1' }] })).toEqual({ type: 'photo', fileName: 'photo.jpg' });
    expect(detectMedia({ audio: { title: 'Song' } })).toEqual({ type: 'audio', fileName: 'Song' });
    expect(detectMedia({ voice: { file_id: '1' } })).toEqual({ type: 'voice', fileName: 'voice.ogg' });
    expect(detectMedia({ animation: {} })).toEqual({ type: 'animation', fileName: 'animation.gif' });
    expect(detectMedia({ video_note: {} })).toEqual({ type: 'video_note', fileName: 'video_note.mp4' });
    expect(detectMedia({ sticker: { emoji: '🔥' } })).toEqual({ type: 'sticker', fileName: 'sticker_🔥' });
    expect(detectMedia({ text: 'plain text' })).toBeNull();
  });

  it('builds Telegram-compliant default Description & About with manager @username for uploader and relay bots', () => {
    for (const lang of ['fa', 'en']) {
      for (const role of ['uploader', 'relay']) {
        const profile = buildDefaultManagedBotProfile({ role, lang, managerUsername: '@UpminalBot' });
        expect(profile.shortDescription).toContain('@UpminalBot');
        expect(profile.description).toContain('@UpminalBot');
        expect(profile.shortDescription.length).toBeLessThanOrEqual(120);
        expect(profile.description.length).toBeLessThanOrEqual(512);
      }
    }

    const plain = buildDefaultManagedBotProfile({ role: 'uploader', lang: 'en', managerUsername: '' });
    expect(plain.shortDescription).not.toContain('@');
    expect(plain.description).not.toContain('@');
  });

  it('resolves managed bot language: inherits owner Manager Bot lang on first entry and enforces forced languageMode', () => {
    const bot = { botId: 100, ownerUserId: 777 };

    // Owner with English Telegram UI ('en') but Persian Manager Bot ('fa') -> gets 'fa' on first entry!
    expect(
      resolveManagedBotLang({
        bot,
        botSettings: { language: 'fa', languageMode: 'both' },
        userRow: null,
        telegramUser: { id: 777, language_code: 'en' },
      }),
    ).toBe('fa');

    // Regular user in bilingual mode uses their Telegram language_code
    expect(
      resolveManagedBotLang({
        bot,
        botSettings: { language: 'fa', languageMode: 'both' },
        userRow: null,
        telegramUser: { id: 888, language_code: 'en' },
      }),
    ).toBe('en');

    // Forced Persian overrides saved 'en' and Telegram 'en'
    expect(
      resolveManagedBotLang({
        bot,
        botSettings: { language: 'fa', languageMode: 'fa' },
        userRow: { languageCode: 'en' },
        telegramUser: { id: 888, language_code: 'en' },
      }),
    ).toBe('fa');

    // Forced English overrides saved 'fa' and owner 'fa'
    expect(
      resolveManagedBotLang({
        bot,
        botSettings: { language: 'en', languageMode: 'en' },
        userRow: { languageCode: 'fa' },
        telegramUser: { id: 777, language_code: 'fa' },
      }),
    ).toBe('en');
  });
});
