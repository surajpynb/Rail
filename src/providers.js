import { formatMinutes, getIstParts, parseTimeToMinutes } from './time.js';
import { LEGS_META } from './trains.js';

export const DEMO_SCENARIOS = [
  {
    id: 'normal',
    label: 'Normal Day (On Time)',
    description: 'Usual trains 63541 and 13504 running on time.',
    suggestedLeg: 'morning',
    virtualTimes: { morning: '05:05', afternoon: '13:50' },
  },
  {
    id: 'morning_minor_delay',
    label: '63541 Delayed +25 min (Still OK)',
    description: '63541 reaches GMO around 07:15 — still before 08:00 AM.',
    suggestedLeg: 'morning',
    virtualTimes: { morning: '05:05', afternoon: '13:50' },
  },
  {
    id: 'morning_major_delay',
    label: '63541 Delayed +65 min (Switch!)',
    description: '63541 is 65 min late — switches to earlier 13305.',
    suggestedLeg: 'morning',
    virtualTimes: { morning: '05:05', afternoon: '13:50' },
  },
  {
    id: 'morning_cancelled',
    label: '63541 Cancelled (Switch!)',
    description: '63541 cancelled — switches to 13305.',
    suggestedLeg: 'morning',
    virtualTimes: { morning: '05:05', afternoon: '13:50' },
  },
  {
    id: 'morning_platform_change',
    label: '63541 Platform Changed (PF 3→5)',
    description: 'Simulates an immediate platform change alert.',
    suggestedLeg: 'morning',
    virtualTimes: { morning: '05:05', afternoon: '13:50' },
  },
  {
    id: 'morning_both_disrupted',
    label: 'All Early Trains Cancelled',
    description: '63541 & 13305 cancelled — advises road travel instead of after-8 trains.',
    suggestedLeg: 'morning',
    virtualTimes: { morning: '05:05', afternoon: '13:50' },
  },
  {
    id: 'afternoon_major_delay',
    label: '13504 Delayed +90 min (Faster Alt!)',
    description: '13504 arrives DHN ~17:50 — switches to 53328 (~17:20).',
    suggestedLeg: 'afternoon',
    virtualTimes: { morning: '05:05', afternoon: '13:50' },
  },
  {
    id: 'afternoon_cancelled',
    label: '13504 Cancelled (Switch!)',
    description: '13504 cancelled — switches to 53328.',
    suggestedLeg: 'afternoon',
    virtualTimes: { morning: '05:05', afternoon: '13:50' },
  },
];

export function getDemoScenario(scenarioId) {
  return DEMO_SCENARIOS.find((s) => s.id === scenarioId) || DEMO_SCENARIOS[0];
}

export function normalizeRailCoreBoard(payload, stationCode) {
  const trains = payload?.data?.trains;
  if (!Array.isArray(trains)) {
    throw new Error('Unexpected RailCore response format: missing data.trains');
  }
  const byNumber = {};
  for (const t of trains) {
    const num = String(t.train_number || '').trim();
    if (!num) continue;
    const rawStatus = String(t.status || '').toUpperCase();
    const fullyCancelled = Boolean(t.cancellation?.fully_cancelled);
    const cancelStatus = String(t.cancellation?.status || '').toUpperCase();
    const isCancelled =
      fullyCancelled ||
      cancelStatus === 'CANCELLED' ||
      cancelStatus === 'FULLY_CANCELLED' ||
      rawStatus.includes('CANCEL');
    const isDeparted =
      rawStatus === 'DEPARTED' || rawStatus === 'PASSED' || rawStatus === 'LEFT';
    const isDiverted = rawStatus.includes('DIVERT');
    const delayMin = Number.isFinite(Number(t.departure_delay_minutes))
      ? Math.round(Number(t.departure_delay_minutes))
      : 0;
    const schedDepMin = parseTimeToMinutes(t.scheduled_departure);
    const estDepMin = parseTimeToMinutes(t.estimated_departure);

    byNumber[num] = {
      trainNumber: num,
      trainName: t.train_name || '',
      scheduledDeparture: schedDepMin !== null ? formatMinutes(schedDepMin) : null,
      estimatedDeparture: estDepMin !== null ? formatMinutes(estDepMin) : null,
      departureDelayMinutes: delayMin,
      platform: t.platform_number ? String(t.platform_number) : null,
      platformBasis: t.platform_basis || null,
      status: isCancelled
        ? 'cancelled'
        : isDiverted
          ? 'diverted'
          : isDeparted
            ? 'departed'
            : 'running',
      rawStatus: t.status || 'UNKNOWN',
      liveType: rawStatus ? rawStatus.toLowerCase().replace(/_/g, '-') : null,
      currentStationCode:
        t.current_station_code !== undefined && t.current_station_code !== null
          ? String(t.current_station_code).trim().toUpperCase() || null
          : null,
      departedCurrentStation: Boolean(t.departed_current_station),
      message: t.cancellation?.fully_cancelled
        ? t.cancellation?.message || 'Cancelled'
        : null,
      timingBasis: t.timing_basis || 'live',
      confidence: t.confidence || null,
    };
  }
  return {
    provider: 'railcore',
    stationCode,
    fetchedAt: new Date().toISOString(),
    isLive: true,
    trainsByNumber: byNumber,
  };
}

export function normalizeRailRadarBoard(payload, stationCode) {
  const trains = payload?.data?.trains;
  if (!Array.isArray(trains)) {
    throw new Error('Unexpected RailRadar response format: missing data.trains');
  }
  const byNumber = {};
  for (const t of trains) {
    // RailRadar's documented station-board shape nests fields under train/stop/live.
    // Also keep supporting the older flat shape used by some deployments/tests.
    const train = t.train && typeof t.train === 'object' ? t.train : {};
    const stop = t.stop && typeof t.stop === 'object' ? t.stop : {};
    const live = t.live && typeof t.live === 'object' ? t.live : {};
    const num = String(train.number ?? t.trainNumber ?? '').trim();
    if (!num) continue;
    const rawTopStatus = String(t.status || '').toLowerCase();
    const liveType = String(live.type ?? t.liveType ?? rawTopStatus ?? '').toLowerCase();
    const isCancelled = liveType === 'cancelled' || rawTopStatus === 'cancelled';
    const isDeparted = liveType === 'departed' || Boolean(t.departedAt);
    const isDiverted = liveType.includes('divert') || rawTopStatus === 'diverted';
    const rawDelay = live.delayMinutes ?? t.departureDelayMinutes;
    const delayMin = Number.isFinite(Number(rawDelay))
      ? Math.round(Number(rawDelay))
      : 0;
    const schedDepMin = parseTimeToMinutes(stop.departure ?? t.scheduledDeparture);
    const estDepMin = parseTimeToMinutes(live.expectedDepartureTime ?? t.expectedDeparture);
    const rawPlatform = stop.platform ?? t.platform ?? null;
    const platform =
      rawPlatform !== null && rawPlatform !== undefined && String(rawPlatform).trim()
        ? String(rawPlatform).trim()
        : null;

    byNumber[num] = {
      trainNumber: num,
      trainName: train.name || t.trainName || '',
      scheduledDeparture: schedDepMin !== null ? formatMinutes(schedDepMin) : null,
      estimatedDeparture: estDepMin !== null ? formatMinutes(estDepMin) : null,
      departureDelayMinutes: delayMin,
      platform,
      platformBasis: platform ? t.platformBasis || 'reported' : null,
      status: isCancelled
        ? 'cancelled'
        : isDiverted
          ? 'diverted'
          : isDeparted
            ? 'departed'
            : 'running',
      rawStatus: liveType || 'scheduled',
      liveType: liveType || null,
      currentStationCode:
        t.currentStationCode !== undefined && t.currentStationCode !== null
          ? String(t.currentStationCode).trim().toUpperCase() || null
          : null,
      departedCurrentStation: Boolean(t.departedCurrentStation),
      message: isCancelled ? t.message || 'Reported cancelled on live board' : t.message || null,
      timingBasis: liveType === 'scheduled' || !liveType ? 'scheduled' : 'live',
      confidence: liveType === 'scheduled' || !liveType ? 'medium' : 'high',
    };
  }
  return {
    provider: 'railradar',
    stationCode,
    fetchedAt: new Date().toISOString(),
    isLive: true,
    trainsByNumber: byNumber,
  };
}

export function buildDemoBoard(legId, trainsConfig, scenarioId = 'normal') {
  const meta = LEGS_META[legId];
  const candidates = trainsConfig?.[legId] || [];
  const byNumber = {};

  const overrides = {
    normal: {
      '63541': { delay: 0, platform: '3', status: 'running' },
      '13305': { delay: 5, platform: '2', status: 'running' },
      '13504': { delay: 0, platform: '2', status: 'running' },
      '53328': { delay: 0, platform: '4', status: 'running' },
      '13320': { delay: 10, platform: '3', status: 'running' },
    },
    morning_minor_delay: {
      '63541': { delay: 25, platform: '3', status: 'running' },
      '13305': { delay: 0, platform: '2', status: 'running' },
    },
    morning_major_delay: {
      '63541': { delay: 65, platform: '3', status: 'running', message: 'Late from Asansol yard' },
      '13305': { delay: 0, platform: '2', status: 'running' },
      '18630': { delay: 15, platform: '4', status: 'running' },
    },
    morning_cancelled: {
      '63541': { delay: 0, platform: null, status: 'cancelled', message: 'Cancelled today due to track maintenance' },
      '13305': { delay: 5, platform: '2', status: 'running' },
    },
    morning_platform_change: {
      '63541': { delay: 0, platform: '5', status: 'running' },
      '13305': { delay: 0, platform: '2', status: 'running' },
    },
    morning_both_disrupted: {
      '63541': { delay: 0, platform: null, status: 'cancelled', message: 'Cancelled today' },
      '13305': { delay: 0, platform: null, status: 'cancelled', message: 'Cancelled today' },
      '18630': { delay: 0, platform: null, status: 'cancelled', message: 'Cancelled today' },
      '13065': { delay: 0, platform: null, status: 'cancelled', message: 'Cancelled today' },
      '12321': { delay: 0, platform: null, status: 'cancelled', message: 'Cancelled today' },
      '13553': { delay: 0, platform: '3', status: 'running' },
    },
    afternoon_major_delay: {
      '13504': { delay: 90, platform: '2', status: 'running', message: 'Running 90 min late from Hatia' },
      '53328': { delay: 0, platform: '4', status: 'running' },
      '13320': { delay: 5, platform: '3', status: 'running' },
    },
    afternoon_cancelled: {
      '13504': { delay: 0, platform: null, status: 'cancelled', message: 'Cancelled today' },
      '53328': { delay: 0, platform: '4', status: 'running' },
      '13320': { delay: 0, platform: '3', status: 'running' },
    },
  };

  const scenarioMap = overrides[scenarioId] || overrides.normal;

  for (const train of candidates) {
    const ov = scenarioMap[train.number] || {
      delay: 0,
      platform: train.defaultPlatform || null,
      status: 'running',
    };
    const schedMin = parseTimeToMinutes(train.scheduledDeparture);
    const estDep = schedMin !== null ? formatMinutes(schedMin + (ov.delay || 0)) : train.scheduledDeparture;
    byNumber[train.number] = {
      trainNumber: train.number,
      trainName: train.name,
      scheduledDeparture: train.scheduledDeparture,
      estimatedDeparture: ov.status === 'cancelled' ? null : estDep,
      departureDelayMinutes: ov.delay || 0,
      platform: ov.platform ?? train.defaultPlatform ?? null,
      platformBasis: ov.platform ? 'simulated' : null,
      status: ov.status,
      rawStatus: ov.status === 'cancelled' ? 'CANCELLED' : ov.delay > 0 ? 'DELAYED' : 'ON_TIME',
      message: ov.message || null,
      timingBasis: 'demo',
      confidence: 'simulated',
    };
  }

  return {
    provider: 'demo',
    scenarioId,
    stationCode: meta.fromCode,
    fetchedAt: new Date().toISOString(),
    isLive: false,
    trainsByNumber: byNumber,
  };
}

function selectProviderOrder(settings, usageByProvider) {
  const keys = settings.apiKeys || {};
  const configured = [];
  if (keys.railcore) configured.push('railcore');
  if (keys.railradar) configured.push('railradar');

  if (settings.provider === 'demo') return [];
  if (settings.provider === 'auto') {
    // Load-balance between configured free keys so you get up to 1,000 req/month with automatic failover.
    return [...configured].sort((a, b) => (usageByProvider?.[a] || 0) - (usageByProvider?.[b] || 0));
  }
  if (keys[settings.provider]) {
    // Primary first, secondary as failover if configured.
    return [settings.provider, ...configured.filter((p) => p !== settings.provider)];
  }
  return [];
}

export class StationBoardClient {
  constructor({ store, fetchImpl = globalThis.fetch } = {}) {
    this.store = store;
    this.fetchImpl = fetchImpl;
    this.cache = new Map();
  }

  clearCache() {
    this.cache.clear();
  }

  async fetchSingleProvider(provider, apiKey, stationCode) {
    let url;
    let headers;
    if (provider === 'railcore') {
      url = `https://ir.railcore.tech/v1/stations/${encodeURIComponent(stationCode)}/live?window_hours=8`;
      headers = { 'X-RailCore-Key': apiKey, Accept: 'application/json' };
    } else if (provider === 'railradar') {
      url = `https://api.railradar.in/v1/stations/${encodeURIComponent(stationCode)}/live`;
      headers = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
    } else {
      throw new Error(`Unsupported provider: ${provider}`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let res;
    try {
      res = await this.fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }

    this.store.incrementApiUsage(provider, 1);

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw new Error(`${provider} API error (${res.status}): ${bodyText.slice(0, 180) || res.statusText}`);
    }

    const payload = await res.json();
    return provider === 'railcore'
      ? normalizeRailCoreBoard(payload, stationCode)
      : normalizeRailRadarBoard(payload, stationCode);
  }

  async getBoardForLeg(legId, { scenarioId = null, forceRefresh = false } = {}) {
    const settings = this.store.getSettings();
    const meta = LEGS_META[legId];
    if (!meta) throw new Error(`Unknown leg: ${legId}`);

    if (scenarioId !== null || settings.provider === 'demo') {
      return buildDemoBoard(legId, settings.trains, scenarioId || 'normal');
    }

    const state = this.store.getState();
    const providerOrder = selectProviderOrder(settings, state.apiUsage?.byProvider);
    if (providerOrder.length === 0) {
      const board = buildDemoBoard(legId, settings.trains, 'normal');
      board.fallbackReason = `No API key configured for ${settings.provider}; showing demo timetable data.`;
      return board;
    }

    const cacheKey = `${settings.provider}:${meta.fromCode}`;
    const ttlMs = Math.max(15, Number(settings.stationCacheSeconds || 90)) * 1000;
    const cached = this.cache.get(cacheKey);
    if (!forceRefresh && cached && Date.now() - cached.savedAt < ttlMs) {
      return { ...cached.board, fromCache: true };
    }

    let lastError = null;
    for (const provider of providerOrder) {
      try {
        const board = await this.fetchSingleProvider(
          provider,
          settings.apiKeys[provider],
          meta.fromCode
        );
        this.cache.set(cacheKey, { savedAt: Date.now(), board });
        return board;
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError || new Error('All configured live rail API providers failed.');
  }
}

export function resolveEvaluationTime(legId, { scenarioId = null, now = new Date() } = {}) {
  const ist = getIstParts(now);
  if (!scenarioId) {
    return { ...ist, isSimulatedClock: false };
  }
  const scenario = getDemoScenario(scenarioId);
  const pinnedHhmm = scenario.virtualTimes?.[legId] || (legId === 'morning' ? '05:05' : '13:50');
  const pinnedMin = parseTimeToMinutes(pinnedHhmm);
  return {
    ...ist,
    hour: Math.floor(pinnedMin / 60),
    minute: pinnedMin % 60,
    minutesOfDay: pinnedMin,
    hhmm: pinnedHhmm,
    isSimulatedClock: true,
  };
}
