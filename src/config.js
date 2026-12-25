import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloneDefaultTrains } from './trains.js';
import { getIstMonthKey } from './time.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Lightweight .env loader (zero dependencies). Never overrides explicit process.env.
 */
export function loadDotEnv(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function buildInitialRecipients() {
  const envList = process.env.WHATSAPP_TO || process.env.GREENAPI_TO || '';
  if (envList.trim()) {
    return envList
      .split(',')
      .map((entry, idx) => {
        const trimmed = entry.trim();
        if (!trimmed) return null;
        const colonIdx = trimmed.indexOf(':');
        const label = colonIdx > 0 ? trimmed.slice(0, colonIdx).trim() : idx === 0 ? 'Me' : `Recipient ${idx + 1}`;
        const phone = colonIdx > 0 ? trimmed.slice(colonIdx + 1).trim() : trimmed;
        if (!phone) return null;
        return {
          id: `env_${idx + 1}`,
          label,
          phone,
          callmebotApiKey: idx === 0 ? process.env.CALLMEBOT_API_KEY || '' : '',
          enabled: true,
        };
      })
      .filter(Boolean);
  }

  const envPhone = process.env.CALLMEBOT_PHONE || process.env.META_WA_TO || '';
  const envCmbKey = process.env.CALLMEBOT_API_KEY || '';
  if (!envPhone) return [];
  return [
    {
      id: 'primary',
      label: 'Me',
      phone: envPhone,
      callmebotApiKey: envCmbKey,
      enabled: true,
    },
  ];
}

function parseTelegramChatIds(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseBoolEnv(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  return !['0', 'false', 'no', 'off', 'disabled'].includes(String(raw).trim().toLowerCase());
}

function clampIntEnv(raw, fallback, min, max) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function createDefaultSettings() {
  const telegramChatIds = parseTelegramChatIds(
    process.env.TELEGRAM_CHAT_ID || process.env.TELEGRAM_CHAT_IDS
  );
  const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN || '';
  const telegramConfigured = Boolean(telegramBotToken && telegramChatIds.length);
  const newsEnabled = parseBoolEnv(process.env.NEWS_WATCH_ENABLED, telegramConfigured);

  return {
    // 'demo' | 'railcore' | 'railradar' | 'auto' (rotates/fails over between configured free keys)
    provider: process.env.RAIL_PROVIDER || 'demo',
    apiKeys: {
      railcore: process.env.RAILCORE_API_KEY || '',
      railradar: process.env.RAILRADAR_API_KEY || '',
    },
    legs: {
      morning: {
        usualTrainNumber: '63541',
        deadlineTime: '08:00',
        arrivalBufferMinutes: 5,
        walkBufferMinutes: 10,
        maxUsualDelayMinutes: 45,
        checkTime: '05:05',
        recheckTime: '06:00',
        watchStart: '04:45',
        watchEnd: '07:30',
        earliestUsefulDeparture: '03:00',
      },
      afternoon: {
        usualTrainNumber: '13504',
        earliestDepartureTime: '14:00',
        walkBufferMinutes: 5,
        maxUsualDelayMinutes: 60,
        checkTime: '13:50',
        recheckTime: '14:20',
        watchStart: '13:30',
        watchEnd: '16:45',
      },
    },
    realtimeWatch: {
      enabled: true,
      // 20 min keeps a single 500/mo free key (~15/day = ~450/mo) safe; drops to 10 min with 2 keys.
      watchIntervalMinutes: 20,
      delayAlertThresholdMinutes: 10,
    },
    notifications: {
      language: 'hi',
      browserEnabled: true,
      notifyOnChangeOnlyForRecheck: true,
      whatsapp: {
        mode: process.env.WHATSAPP_MODE || 'disabled', // 'disabled' | 'greenapi' | 'callmebot' | 'meta'
        // Multi-recipient list: every recipient always receives alerts in their own single chat thread.
        recipients: buildInitialRecipients(),
        greenapi: {
          apiUrl: process.env.GREENAPI_API_URL || '',
          idInstance: process.env.GREENAPI_ID_INSTANCE || '',
          apiTokenInstance: process.env.GREENAPI_API_TOKEN || '',
        },
        callmebot: {
          phone: process.env.CALLMEBOT_PHONE || '',
          apiKey: process.env.CALLMEBOT_API_KEY || '',
        },
        meta: {
          token: process.env.META_WA_TOKEN || '',
          phoneNumberId: process.env.META_WA_PHONE_NUMBER_ID || '',
          to: process.env.META_WA_TO || '',
          templateName: process.env.META_WA_TEMPLATE_NAME || '',
          templateLang: process.env.META_WA_TEMPLATE_LANG || 'hi',
        },
      },
      // Telegram bot: private separate chat, no linked device, no personal chat access.
      telegram: {
        enabled: Boolean(telegramBotToken && telegramChatIds.length),
        botToken: telegramBotToken,
        chatIds: telegramChatIds,
      },
    },
    trains: cloneDefaultTrains(),
    schedulerEnabled: true,
    newsWatch: {
      // Free Hindi Google News RSS critical route-news watcher.
      enabled: newsEnabled,
      pollIntervalMinutes: clampIntEnv(process.env.NEWS_POLL_MINUTES, 15, 5, 120),
      maxAgeHours: clampIntEnv(process.env.NEWS_MAX_AGE_HOURS, 24, 1, 72),
      maxAlertsPerPoll: clampIntEnv(process.env.NEWS_MAX_ALERTS_PER_POLL, 3, 1, 5),
    },
    stationCacheSeconds: 90,
  };
}

export function createDefaultNewsState() {
  return {
    initialized: false,
    seen: {},
    recentEvents: [],
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastAlertAt: null,
    lastError: null,
    lastWarnings: [],
    lastSources: null,
    pendingCount: 0,
    totalAlerts: 0,
    seededAt: null,
    seededCount: 0,
  };
}

export function createDefaultState() {
  return {
    apiUsage: {
      monthKey: getIstMonthKey(),
      count: 0,
      monthlyLimit: 500,
      byProvider: {
        railcore: 0,
        railradar: 0,
      },
    },
    lastSent: {},
    activeAlerts: {}, // { "YYYY-MM-DD:legId": trackedSnapshot }
    lastWatchPoll: {}, // { "morning": epochMs, "afternoon": epochMs }
    history: [],
    lastChecked: {},
    news: createDefaultNewsState(),
  };
}

function readJsonSafe(filePath, fallbackFactory) {
  try {
    if (!fs.existsSync(filePath)) return fallbackFactory();
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallbackFactory();
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function deepMerge(target, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return target;
  }
  const out = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      out[k] &&
      typeof out[k] === 'object' &&
      !Array.isArray(out[k])
    ) {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Migrate legacy single CallMeBot/Meta fields into recipients[] seamlessly.
 */
function ensureRecipientsList(settings) {
  const wa = settings.notifications?.whatsapp;
  if (!wa) return;
  if (!Array.isArray(wa.recipients)) {
    wa.recipients = [];
  }
  if (wa.recipients.length === 0) {
    const legacyPhone = wa.callmebot?.phone || wa.meta?.to || '';
    if (legacyPhone) {
      wa.recipients.push({
        id: 'primary',
        label: 'Me',
        phone: legacyPhone,
        callmebotApiKey: wa.callmebot?.apiKey || '',
        enabled: true,
      });
    }
  }
}

export function computeMonthlyLimit(settings) {
  const rc = Boolean(settings.apiKeys?.railcore);
  const rr = Boolean(settings.apiKeys?.railradar);
  if (settings.provider === 'auto' && rc && rr) return 1000;
  return 500;
}

export class AppStore {
  constructor(dataDir = path.join(ROOT_DIR, 'data')) {
    this.dataDir = dataDir;
    this.settingsPath = path.join(dataDir, 'settings.json');
    this.statePath = path.join(dataDir, 'state.json');
    this.settings = deepMerge(createDefaultSettings(), readJsonSafe(this.settingsPath, createDefaultSettings));
    ensureRecipientsList(this.settings);
    this.state = deepMerge(createDefaultState(), readJsonSafe(this.statePath, createDefaultState));
  }

  getSettings() {
    return this.settings;
  }

  /**
   * Return settings safe to expose to the browser (secret keys masked).
   */
  getPublicSettings() {
    const s = this.settings;
    const wa = s.notifications?.whatsapp || {};
    const recipients = (wa.recipients || []).map((r) => ({
      id: r.id,
      label: r.label || 'Recipient',
      phone: r.phone || '',
      enabled: Boolean(r.enabled),
      callmebotApiKeyConfigured: Boolean(r.callmebotApiKey),
    }));

    return {
      provider: s.provider,
      apiKeysConfigured: {
        railcore: Boolean(s.apiKeys?.railcore),
        railradar: Boolean(s.apiKeys?.railradar),
      },
      legs: s.legs,
      realtimeWatch: s.realtimeWatch,
      notifications: {
        language: 'hi',
        browserEnabled: Boolean(s.notifications?.browserEnabled),
        notifyOnChangeOnlyForRecheck: Boolean(s.notifications?.notifyOnChangeOnlyForRecheck),
        whatsapp: {
          mode: wa.mode || 'disabled',
          recipients,
          greenapi: {
            apiUrl: wa.greenapi?.apiUrl || '',
            idInstance: wa.greenapi?.idInstance || '',
            apiTokenConfigured: Boolean(wa.greenapi?.apiTokenInstance),
          },
          meta: {
            phoneNumberId: wa.meta?.phoneNumberId || '',
            templateName: wa.meta?.templateName || '',
            templateLang: wa.meta?.templateLang || 'hi',
            tokenConfigured: Boolean(wa.meta?.token),
          },
        },
        telegram: {
          enabled: Boolean(s.notifications?.telegram?.enabled),
          botTokenConfigured: Boolean(s.notifications?.telegram?.botToken),
          chatIds: Array.isArray(s.notifications?.telegram?.chatIds)
            ? s.notifications.telegram.chatIds
            : [],
        },
      },
      trains: s.trains,
      schedulerEnabled: Boolean(s.schedulerEnabled),
      newsWatch: {
        enabled: s.newsWatch?.enabled !== false,
        pollIntervalMinutes: Number(s.newsWatch?.pollIntervalMinutes || 15),
        maxAgeHours: Number(s.newsWatch?.maxAgeHours || 24),
        maxAlertsPerPoll: Number(s.newsWatch?.maxAlertsPerPoll || 3),
      },
      stationCacheSeconds: s.stationCacheSeconds ?? 90,
    };
  }

  updateSettings(patch) {
    const next = deepMerge(this.settings, patch);

    if (patch?.apiKeys) {
      for (const k of ['railcore', 'railradar']) {
        if (patch.apiKeys[k] === '' || patch.apiKeys[k] === undefined) {
          next.apiKeys[k] = this.settings.apiKeys[k];
        }
        if (patch.apiKeys[`clear_${k}`]) {
          next.apiKeys[k] = '';
        }
      }
      delete next.apiKeys.clear_railcore;
      delete next.apiKeys.clear_railradar;
    }

    if (patch?.notifications?.whatsapp?.recipients && Array.isArray(patch.notifications.whatsapp.recipients)) {
      const existingById = new Map(
        (this.settings.notifications?.whatsapp?.recipients || []).map((r) => [r.id, r])
      );
      next.notifications.whatsapp.recipients = patch.notifications.whatsapp.recipients
        .map((incoming, idx) => {
          const id = String(incoming.id || `recipient_${idx + 1}`).trim();
          const prev = existingById.get(id);
          const phone = String(incoming.phone || '').trim();
          if (!phone) return null;
          let callmebotApiKey = prev?.callmebotApiKey || '';
          if (incoming.clearCallmebotApiKey) {
            callmebotApiKey = '';
          } else if (incoming.callmebotApiKey && String(incoming.callmebotApiKey).trim()) {
            callmebotApiKey = String(incoming.callmebotApiKey).trim();
          }
          return {
            id,
            label: String(incoming.label || `Recipient ${idx + 1}`).trim(),
            phone,
            callmebotApiKey,
            enabled: incoming.enabled !== false,
          };
        })
        .filter(Boolean);
    }

    if (patch?.notifications?.whatsapp?.greenapi) {
      const incoming = patch.notifications.whatsapp.greenapi;
      if (!incoming.apiTokenInstance && !incoming.clearToken) {
        next.notifications.whatsapp.greenapi.apiTokenInstance =
          this.settings.notifications.whatsapp.greenapi?.apiTokenInstance || '';
      }
      if (incoming.clearToken) {
        next.notifications.whatsapp.greenapi.apiTokenInstance = '';
      }
      delete next.notifications.whatsapp.greenapi.clearToken;
    }

    if (patch?.notifications?.whatsapp?.meta) {
      const incoming = patch.notifications.whatsapp.meta;
      if (!incoming.token && !incoming.clearToken) {
        next.notifications.whatsapp.meta.token = this.settings.notifications.whatsapp.meta.token;
      }
      if (incoming.clearToken) {
        next.notifications.whatsapp.meta.token = '';
      }
      delete next.notifications.whatsapp.meta.clearToken;
    }

    if (patch?.notifications?.telegram) {
      const incoming = patch.notifications.telegram;
      if (!incoming.botToken && !incoming.clearToken) {
        next.notifications.telegram.botToken = this.settings.notifications.telegram?.botToken || '';
      }
      if (incoming.clearToken) {
        next.notifications.telegram.botToken = '';
      }
      if (incoming.chatIds !== undefined) {
        next.notifications.telegram.chatIds = Array.isArray(incoming.chatIds)
          ? incoming.chatIds.map((id) => String(id).trim()).filter(Boolean)
          : parseTelegramChatIds(incoming.chatIds);
      }
      next.notifications.telegram.enabled = Boolean(incoming.enabled);
      delete next.notifications.telegram.clearToken;
    }

    if (Array.isArray(patch?.trains?.morning)) {
      next.trains.morning = patch.trains.morning;
    }
    if (Array.isArray(patch?.trains?.afternoon)) {
      next.trains.afternoon = patch.trains.afternoon;
    }

    next.notifications.language = 'hi';
    this.settings = next;

    // Keep displayed monthly limit aligned with single vs dual free keys
    this.getState().apiUsage.monthlyLimit = computeMonthlyLimit(this.settings);
    this.saveState();

    writeJsonAtomic(this.settingsPath, this.settings);
    return this.getPublicSettings();
  }

  getState() {
    const currentMonth = getIstMonthKey();
    if (this.state.apiUsage?.monthKey !== currentMonth) {
      this.state.apiUsage = {
        monthKey: currentMonth,
        count: 0,
        monthlyLimit: computeMonthlyLimit(this.settings),
        byProvider: { railcore: 0, railradar: 0 },
      };
      this.saveState();
    }
    if (!this.state.apiUsage.byProvider) {
      this.state.apiUsage.byProvider = { railcore: 0, railradar: 0 };
    }
    if (!this.state.activeAlerts) this.state.activeAlerts = {};
    if (!this.state.lastWatchPoll) this.state.lastWatchPoll = {};
    if (!this.state.news || typeof this.state.news !== 'object') this.state.news = createDefaultNewsState();
    if (!this.state.news.seen || typeof this.state.news.seen !== 'object') {
      this.state.news.seen = {};
    }
    if (!Array.isArray(this.state.news.recentEvents)) this.state.news.recentEvents = [];
    if (!Array.isArray(this.state.news.lastWarnings)) this.state.news.lastWarnings = [];
    return this.state;
  }

  incrementApiUsage(provider = 'unknown', delta = 1) {
    const state = this.getState();
    state.apiUsage.count += delta;
    state.apiUsage.monthlyLimit = computeMonthlyLimit(this.settings);
    if (provider === 'railcore' || provider === 'railradar') {
      state.apiUsage.byProvider[provider] = (state.apiUsage.byProvider[provider] || 0) + delta;
    }
    this.saveState();
    return state.apiUsage;
  }

  setActiveAlertSnapshot(alertKey, snapshot) {
    const state = this.getState();
    state.activeAlerts[alertKey] = {
      ...snapshot,
      updatedAt: new Date().toISOString(),
    };
    this.saveState();
  }

  getActiveAlertSnapshot(alertKey) {
    return this.getState().activeAlerts?.[alertKey] || null;
  }

  recordWatchPoll(legId, epochMs = Date.now()) {
    const state = this.getState();
    state.lastWatchPoll[legId] = epochMs;
    this.saveState();
  }

  recordNotification(entry) {
    const state = this.getState();
    state.history = [entry, ...(state.history || [])].slice(0, 80);
    if (entry.dedupeKey) {
      state.lastSent[entry.dedupeKey] = {
        signature: entry.signature,
        sentAt: entry.sentAt,
      };
    }
    this.saveState();
    return entry;
  }

  setLastChecked(legId, summary) {
    const state = this.getState();
    state.lastChecked[legId] = summary;
    this.saveState();
  }

  saveState() {
    writeJsonAtomic(this.statePath, this.state);
  }
}
