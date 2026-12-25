import crypto from 'node:crypto';

/**
 * Direction-aware Telegram prefix used to filter/triage alerts on the phone.
 * Train alerts follow the travel direction; route-news is bidirectional so it
 * keeps the DHN-GMO corridor marker.
 */
export function getTelegramMarker(legId) {
  if (legId === 'afternoon') return '🚆 GMO-DHN';
  return '🚆 DHN-GMO';
}

function normalizeHttpUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString();
  } catch {
    // Ignore malformed URLs instead of making Telegram reject the whole message.
  }
  return null;
}

function getPublicAppUrl() {
  return normalizeHttpUrl(
    process.env.PUBLIC_BASE_URL ||
      process.env.APP_BASE_URL ||
      process.env.RENDER_EXTERNAL_URL ||
      ''
  );
}

/**
 * Build a single-row Telegram inline keyboard from valid http(s) URL buttons.
 */
export function buildTelegramInlineKeyboard(buttons = []) {
  const row = [];
  for (const button of buttons) {
    const text = String(button?.text || '').trim();
    const url = normalizeHttpUrl(button?.url);
    if (!text || !url) continue;
    row.push({ text, url });
  }
  if (row.length === 0) return null;
  return { inline_keyboard: [row] };
}

function getActiveRecipients(waConfig) {
  const list = Array.isArray(waConfig?.recipients) ? waConfig.recipients : [];
  const enabled = list.filter((r) => r && r.enabled !== false && String(r.phone || '').trim());
  if (enabled.length > 0) return enabled;

  // Backward compatibility with legacy single-number fields
  const fallbackPhone = waConfig?.callmebot?.phone || waConfig?.meta?.to || '';
  if (fallbackPhone) {
    return [
      {
        id: 'primary',
        label: 'Me',
        phone: fallbackPhone,
        callmebotApiKey: waConfig?.callmebot?.apiKey || '',
        enabled: true,
      },
    ];
  }
  return [];
}

/**
 * Coordinates delivery across Browser (SSE -> native Notification API + SW)
 * and multi-recipient WhatsApp delivery (single continuous chat per recipient).
 */
export class NotificationDispatcher {
  constructor({ store, fetchImpl = globalThis.fetch } = {}) {
    this.store = store;
    this.fetchImpl = fetchImpl;
    this.sseClients = new Set();
  }

  addSseClient(res) {
    this.sseClients.add(res);
    res.on('close', () => {
      this.sseClients.delete(res);
    });
  }

  getClientCount() {
    return this.sseClients.size;
  }

  broadcast(eventName, data) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.sseClients) {
      try {
        res.write(payload);
      } catch {
        this.sseClients.delete(res);
      }
    }
  }

  async sendWhatsAppToRecipient(text, recipient, waConfig) {
    const mode = waConfig?.mode || 'disabled';

    if (mode === 'greenapi') {
      const apiUrl = String(waConfig.greenapi?.apiUrl || '').trim().replace(/\/+$/, '');
      const idInstance = String(waConfig.greenapi?.idInstance || '').trim();
      const apiToken = String(waConfig.greenapi?.apiTokenInstance || '').trim();
      const rawChat = String(recipient.phone || '').trim();
      const chatId = rawChat.includes('@')
        ? rawChat
        : `${rawChat.replace(/[^\d]/g, '')}@c.us`;

      if (!apiUrl || !idInstance || !apiToken || !chatId.replace('@c.us', '')) {
        return {
          label: recipient.label || rawChat,
          phone: rawChat,
          sent: false,
          reason: 'Green API apiUrl, idInstance, token, or phone missing',
        };
      }

      const url = `${apiUrl}/waInstance${encodeURIComponent(idInstance)}/sendMessage/${encodeURIComponent(apiToken)}`;
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId, message: text }),
      });
      const body = await res.text().catch(() => '');
      if (!res.ok) {
        return {
          label: recipient.label || rawChat,
          phone: rawChat,
          sent: false,
          reason: `HTTP ${res.status}: ${body.slice(0, 140)}`,
        };
      }
      return {
        label: recipient.label || rawChat,
        phone: rawChat,
        sent: true,
        responsePreview: body.slice(0, 120),
      };
    }

    if (mode === 'callmebot') {
      const phone = String(recipient.phone || '').replace(/[^\d+]/g, '');
      const apiKey = String(recipient.callmebotApiKey || waConfig.callmebot?.apiKey || '').trim();
      if (!phone || !apiKey) {
        return {
          label: recipient.label || phone,
          phone,
          sent: false,
          reason: 'CallMeBot phone or API key missing',
        };
      }
      const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(phone)}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(apiKey)}`;
      const res = await this.fetchImpl(url, { method: 'GET' });
      const body = await res.text().catch(() => '');
      if (!res.ok) {
        return {
          label: recipient.label || phone,
          phone,
          sent: false,
          reason: `HTTP ${res.status}: ${body.slice(0, 120)}`,
        };
      }
      return {
        label: recipient.label || phone,
        phone,
        sent: true,
        responsePreview: body.slice(0, 120),
      };
    }

    if (mode === 'meta') {
      const token = String(waConfig.meta?.token || '').trim();
      const phoneNumberId = String(waConfig.meta?.phoneNumberId || '').trim();
      const to = String(recipient.phone || '').replace(/[^\d]/g, '');
      const templateName = String(waConfig.meta?.templateName || '').trim();
      const templateLang = String(waConfig.meta?.templateLang || 'hi').trim();
      if (!token || !phoneNumberId || !to) {
        return {
          label: recipient.label || to,
          phone: to,
          sent: false,
          reason: 'Meta WhatsApp token, phoneNumberId, or phone missing',
        };
      }

      const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;
      const payload = templateName
        ? {
            messaging_product: 'whatsapp',
            to,
            type: 'template',
            template: {
              name: templateName,
              language: { code: templateLang },
              components: [
                {
                  type: 'body',
                  parameters: [{ type: 'text', text: text.replace(/\n/g, ' | ') }],
                },
              ],
            },
          }
        : {
            messaging_product: 'whatsapp',
            to,
            type: 'text',
            text: { body: text },
          };

      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const body = await res.text().catch(() => '');
      if (!res.ok) {
        return {
          label: recipient.label || to,
          phone: to,
          sent: false,
          reason: `HTTP ${res.status}: ${body.slice(0, 180)}`,
        };
      }
      return {
        label: recipient.label || to,
        phone: to,
        sent: true,
        responsePreview: body.slice(0, 120),
      };
    }

    return { label: recipient.label || '', phone: recipient.phone || '', sent: false, reason: `Unknown mode: ${mode}` };
  }

  /**
   * Send a Telegram message to all configured chat IDs via a private bot.
   * No linked device and no access to personal chats.
   */
  async sendTelegram(text, tgConfig = {}, { replyMarkup = null } = {}) {
    const token = String(tgConfig.botToken || '').trim();
    const chatIds = (Array.isArray(tgConfig.chatIds) ? tgConfig.chatIds : String(tgConfig.chatIds || '').split(','))
      .map((id) => String(id).trim())
      .filter(Boolean);

    if (!tgConfig.enabled) {
      return { sent: false, mode: 'telegram', enabled: false, sentCount: 0, totalCount: 0, results: [], reason: 'Telegram is disabled' };
    }
    if (!token) {
      return { sent: false, mode: 'telegram', enabled: true, sentCount: 0, totalCount: chatIds.length, results: [], reason: 'Telegram bot token missing' };
    }
    if (chatIds.length === 0) {
      return { sent: false, mode: 'telegram', enabled: true, sentCount: 0, totalCount: 0, results: [], reason: 'No Telegram chat IDs configured' };
    }

    const results = [];
    for (const chatId of chatIds) {
      try {
        const payload = { chat_id: chatId, text, disable_web_page_preview: true };
        if (replyMarkup) payload.reply_markup = replyMarkup;
        const res = await this.fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const body = await res.text().catch(() => '');
        if (!res.ok) {
          results.push({ chatId, sent: false, reason: `HTTP ${res.status}: ${body.slice(0, 140)}` });
        } else {
          results.push({ chatId, sent: true, responsePreview: body.slice(0, 120) });
        }
      } catch (err) {
        results.push({ chatId, sent: false, reason: err.message });
      }
    }

    const sentCount = results.filter((r) => r.sent).length;
    const failedReasons = results.filter((r) => !r.sent).map((r) => `${r.chatId}: ${r.reason}`);
    return {
      sent: sentCount > 0,
      mode: 'telegram',
      enabled: true,
      partial: sentCount > 0 && sentCount < results.length,
      sentCount,
      totalCount: results.length,
      results,
      reason: failedReasons.length > 0 ? failedReasons.join('; ') : null,
    };
  }

  /**
   * Send a WhatsApp message to all enabled recipients (single chat thread per recipient).
   */
  async sendWhatsApp(text, waConfig) {
    const mode = waConfig?.mode || 'disabled';
    if (mode === 'disabled') {
      return { sent: false, mode: 'disabled', recipients: [], reason: 'WhatsApp is disabled' };
    }

    const recipients = getActiveRecipients(waConfig);
    if (recipients.length === 0) {
      return { sent: false, mode, recipients: [], reason: 'No enabled WhatsApp recipients configured' };
    }

    const results = [];
    for (const recipient of recipients) {
      try {
        results.push(await this.sendWhatsAppToRecipient(text, recipient, waConfig));
      } catch (err) {
        results.push({
          label: recipient.label || recipient.phone,
          phone: recipient.phone,
          sent: false,
          reason: err.message,
        });
      }
    }

    const sentCount = results.filter((r) => r.sent).length;
    const failedReasons = results.filter((r) => !r.sent).map((r) => `${r.label}: ${r.reason}`);
    return {
      sent: sentCount > 0,
      partial: sentCount > 0 && sentCount < results.length,
      sentCount,
      totalCount: results.length,
      mode,
      recipients: results,
      reason: failedReasons.length > 0 ? failedReasons.join('; ') : null,
    };
  }

  /**
   * Dispatch a notification (initial recommendation OR immediate live change alert)
   * across Browser SSE and enabled WhatsApp recipients.
   */
  async dispatch({
    recommendation,
    overrideNotification = null,
    overrideSeverity = null,
    changeType = null,
    trigger = 'manual',
    dedupeKey = null,
    channels = null,
  }) {
    const settings = this.store.getSettings();
    const useBrowser = channels ? channels.includes('browser') : settings.notifications.browserEnabled;
    const useWhatsApp = channels
      ? channels.includes('whatsapp')
      : settings.notifications.whatsapp?.mode !== 'disabled';
    const tgConfig = settings.notifications.telegram || {};
    const useTelegram = channels
      ? channels.includes('telegram')
      : Boolean(tgConfig.enabled && tgConfig.botToken && (tgConfig.chatIds || []).length);

    const title = overrideNotification?.title || recommendation.notification.title;
    const body = overrideNotification?.body || recommendation.notification.body;
    const whatsappText = `*${title}*\n${body}`;
    // Marker prefix makes it easy to filter these alerts in phone automation apps.
    const telegramText = `${getTelegramMarker(recommendation.legId)}\n${title}\n${body}`;
    const appUrl = getPublicAppUrl();
    const telegramReplyMarkup = buildTelegramInlineKeyboard(
      appUrl ? [{ text: 'ऐप खोलें', url: appUrl }] : []
    );
    const severity = overrideSeverity || recommendation.severity;

    const delivery = {
      browser: { sent: false, activeClients: this.getClientCount() },
      whatsapp: { sent: false, mode: settings.notifications.whatsapp?.mode || 'disabled', recipients: [] },
      telegram: { sent: false, mode: tgConfig.enabled ? 'telegram' : 'disabled', results: [] },
    };

    const entry = {
      id: crypto.randomUUID(),
      sentAt: new Date().toISOString(),
      trigger,
      changeType,
      language: 'hi',
      legId: recommendation.legId,
      severity,
      switchedFromUsual: recommendation.switchedFromUsual,
      title,
      body,
      whatsappText,
      telegramText,
      provider: recommendation.provider,
      scenarioId: recommendation.scenarioId,
      signature: recommendation.signature,
      dedupeKey,
      delivery,
    };

    if (useBrowser) {
      this.broadcast('notification', entry);
      delivery.browser = {
        sent: true,
        activeClients: this.getClientCount(),
      };
    }

    if (useWhatsApp) {
      delivery.whatsapp = await this.sendWhatsApp(whatsappText, settings.notifications.whatsapp);
    }

    if (useTelegram) {
      delivery.telegram = await this.sendTelegram(telegramText, tgConfig, {
        replyMarkup: telegramReplyMarkup,
      });
    }

    entry.delivery = delivery;
    this.store.recordNotification(entry);
    this.broadcast('history_updated', { latest: entry });
    return entry;
  }

  /**
   * Dispatch a critical DHN <-> GMO route-news alert through the same channels,
   * history, and Telegram marker pipeline used by train alerts.
   */
  async dispatchRouteNews(
    alert,
    { trigger = 'critical_route_news', dedupeKey = null, channels = null } = {}
  ) {
    const settings = this.store.getSettings();
    const useBrowser = channels
      ? channels.includes('browser')
      : settings.notifications.browserEnabled;
    const useWhatsApp = channels
      ? channels.includes('whatsapp')
      : settings.notifications.whatsapp?.mode !== 'disabled';
    const tgConfig = settings.notifications.telegram || {};
    const useTelegram = channels
      ? channels.includes('telegram')
      : Boolean(tgConfig.enabled && tgConfig.botToken && (tgConfig.chatIds || []).length);

    const title = alert.title;
    const body = alert.body;
    const whatsappText = `*${title}*\n${body}`;
    const telegramText = `${getTelegramMarker('route_news')}\n${title}\n${body}`;
    const appUrl = getPublicAppUrl();
    const telegramButtons = [];
    if (alert.url) telegramButtons.push({ text: 'पूरी खबर पढ़ें', url: alert.url });
    if (appUrl) telegramButtons.push({ text: 'ऐप खोलें', url: appUrl });
    const telegramReplyMarkup = buildTelegramInlineKeyboard(telegramButtons);
    const severity = alert.severity || 'warning';

    const delivery = {
      browser: { sent: false, activeClients: this.getClientCount() },
      whatsapp: {
        sent: false,
        mode: settings.notifications.whatsapp?.mode || 'disabled',
        recipients: [],
      },
      telegram: { sent: false, mode: tgConfig.enabled ? 'telegram' : 'disabled', results: [] },
    };

    const entry = {
      id: crypto.randomUUID(),
      sentAt: new Date().toISOString(),
      trigger,
      changeType: 'route_news',
      category: 'route_news',
      language: 'hi',
      legId: 'route_news',
      severity,
      title,
      body,
      whatsappText,
      telegramText,
      provider: alert.source || 'google_news_hi',
      signature: dedupeKey || alert.url || title,
      dedupeKey,
      source: alert.source || '',
      sourceUrl: alert.url || '',
      publishedAt: alert.publishedAt || null,
      categoryLabel: alert.categoryLabel || 'रूट अलर्ट',
      delivery,
    };

    if (useBrowser) {
      this.broadcast('notification', entry);
      delivery.browser = { sent: true, activeClients: this.getClientCount() };
    }

    if (useWhatsApp) {
      delivery.whatsapp = await this.sendWhatsApp(whatsappText, settings.notifications.whatsapp);
    }

    if (useTelegram) {
      delivery.telegram = await this.sendTelegram(telegramText, tgConfig, {
        replyMarkup: telegramReplyMarkup,
      });
    }

    entry.delivery = delivery;
    this.store.recordNotification(entry);
    this.broadcast('history_updated', { latest: entry });
    return entry;
  }
}
