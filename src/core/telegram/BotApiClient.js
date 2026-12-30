import { fetch } from 'sdk';

export function redactBotToken(str) {
  return String(str ?? '').replace(/bot\d+:[A-Za-z0-9_-]+/gi, 'bot<REDACTED>');
}

export class ManagedBotApiError extends Error {
  constructor(method, code, description, parameters = {}) {
    const safeDesc = redactBotToken(description);
    super(`Telegram API ${method} failed (${code}): ${safeDesc}`);
    this.name = 'ManagedBotApiError';
    this.method = method;
    this.code = code;
    this.description = safeDesc;
    this.parameters = parameters || {};
  }
}

/**
 * Lightweight Telegram Bot API HTTP client for Managed Child Bots.
 * Uses tgcloud's native `fetch` against https://api.telegram.org/bot<TOKEN>/<method>.
 */
export class BotApiClient {
  constructor(token) {
    this.token = token;
    this.baseUrl = `https://api.telegram.org/bot${token}`;
  }

  async call(method, params = {}) {
    const url = `${this.baseUrl}/${method}`;
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
    } catch (err) {
      throw new ManagedBotApiError(method, 0, redactBotToken(err?.message || 'Network error'));
    }

    let json = null;
    try {
      json = await res.json();
    } catch {
      throw new ManagedBotApiError(method, res.status || 500, `Invalid JSON response (${res.status})`);
    }

    if (!json || !json.ok) {
      throw new ManagedBotApiError(
        method,
        json?.error_code || res.status || 500,
        json?.description || res.statusText || 'Unknown Telegram error',
        json?.parameters || {},
      );
    }

    return json.result;
  }

  getMe() {
    return this.call('getMe');
  }

  getUpdates(params = {}) {
    return this.call('getUpdates', params);
  }

  deleteWebhook(params = {}) {
    return this.call('deleteWebhook', params);
  }

  setMyCommands(params) {
    return this.call('setMyCommands', params);
  }

  setMyDescription(params) {
    return this.call('setMyDescription', params);
  }

  setMyShortDescription(params) {
    return this.call('setMyShortDescription', params);
  }

  async sendMessage(params) {
    try {
      return await this.call('sendMessage', params);
    } catch (err) {
      if (
        params?.parse_mode &&
        err?.code === 400 &&
        /can't parse entities/i.test(String(err?.description || ''))
      ) {
        const { parse_mode: _ignored, ...plainParams } = params;
        return this.call('sendMessage', plainParams);
      }
      throw err;
    }
  }

  async editMessageText(params) {
    try {
      return await this.call('editMessageText', params);
    } catch (err) {
      if (
        params?.parse_mode &&
        err?.code === 400 &&
        /can't parse entities/i.test(String(err?.description || ''))
      ) {
        const { parse_mode: _ignored, ...plainParams } = params;
        return this.call('editMessageText', plainParams);
      }
      throw err;
    }
  }

  deleteMessage(params) {
    return this.call('deleteMessage', params);
  }

  forwardMessage(params) {
    return this.call('forwardMessage', params);
  }

  copyMessage(params) {
    return this.call('copyMessage', params);
  }

  getChat(params) {
    return this.call('getChat', params);
  }

  getChatMember(params) {
    return this.call('getChatMember', params);
  }

  answerCallbackQuery(params) {
    return this.call('answerCallbackQuery', params);
  }

  sendInvoice(params) {
    return this.call('sendInvoice', params);
  }

  answerPreCheckoutQuery(params) {
    return this.call('answerPreCheckoutQuery', params);
  }
}
