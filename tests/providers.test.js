import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeRailCoreBoard,
  normalizeRailRadarBoard,
  StationBoardClient,
} from '../src/providers.js';
import { AppStore } from '../src/config.js';
import { NotificationDispatcher } from '../src/notifiers.js';

test('normalizeRailCoreBoard parses running, delayed, and cancelled trains', () => {
  const board = normalizeRailCoreBoard(
    {
      success: true,
      data: {
        station_code: 'DHN',
        trains: [
          {
            train_number: '63541',
            train_name: 'Asansol-Gomoh MEMU',
            scheduled_departure: '2026-12-25T06:28:00+05:30',
            estimated_departure: '2026-12-25T07:20:00+05:30',
            departure_delay_minutes: 52,
            platform_number: '3',
            platform_basis: 'announced',
            status: 'ON_ROUTE',
            current_station_code: 'DHN',
            departed_current_station: true,
            cancellation: { status: 'NOT_CANCELLED', fully_cancelled: false },
            timing_basis: 'live',
            confidence: 'high',
          },
          {
            train_number: '13305',
            train_name: 'Sasaram Intercity',
            scheduled_departure: '2026-12-25T05:30:00+05:30',
            estimated_departure: null,
            departure_delay_minutes: 0,
            platform_number: null,
            status: 'NOT_STARTED',
            cancellation: {
              status: 'CANCELLED',
              fully_cancelled: true,
              message: 'Cancelled due to fog',
            },
          },
        ],
      },
    },
    'DHN'
  );

  assert.equal(board.trainsByNumber['63541'].estimatedDeparture, '07:20');
  assert.equal(board.trainsByNumber['63541'].departureDelayMinutes, 52);
  assert.equal(board.trainsByNumber['63541'].platform, '3');
  assert.equal(board.trainsByNumber['63541'].status, 'running');
  assert.equal(board.trainsByNumber['63541'].liveType, 'on-route');
  assert.equal(board.trainsByNumber['63541'].currentStationCode, 'DHN');
  assert.equal(board.trainsByNumber['63541'].departedCurrentStation, true);
  assert.equal(board.trainsByNumber['13305'].status, 'cancelled');
});

test('normalizeRailRadarBoard parses live board fields accurately', () => {
  const board = normalizeRailRadarBoard(
    {
      success: true,
      data: {
        station: { code: 'GMO', name: 'Gomoh Jn' },
        trains: [
          {
            trainNumber: '13504',
            trainName: 'Hatia-Barddhaman MEMU',
            scheduledDeparture: '14:30',
            expectedDeparture: '15:10',
            departureDelayMinutes: 40,
            platform: '2',
            live: { type: 'upcoming' },
          },
        ],
      },
    },
    'GMO'
  );

  assert.equal(board.trainsByNumber['13504'].estimatedDeparture, '15:10');
  assert.equal(board.trainsByNumber['13504'].departureDelayMinutes, 40);
  assert.equal(board.trainsByNumber['13504'].platform, '2');
  assert.equal(board.trainsByNumber['13504'].liveType, 'upcoming');
});

test('normalizeRailRadarBoard parses documented nested train/stop/live station board', () => {
  const board = normalizeRailRadarBoard(
    {
      success: true,
      data: {
        station: { code: 'GMO', name: 'Gomoh Jn' },
        trains: [
          {
            train: { number: '13504', name: 'Hatia-Barddhaman MEMU Express' },
            stop: { departure: '14:30', platform: '2', isHalt: true },
            live: {
              type: 'departed',
              expectedDepartureTime: '2026-12-25T15:10:00+05:30',
              delayMinutes: 40,
            },
          },
          {
            train: { number: '63541', name: 'Asansol-Gomoh MEMU' },
            stop: { departure: '06:28', platform: null, isHalt: true },
            live: { type: 'cancelled', expectedDepartureTime: '2026-12-25T06:28:00+05:30', delayMinutes: 0 },
          },
        ],
      },
    },
    'GMO'
  );

  const delayed = board.trainsByNumber['13504'];
  assert.equal(delayed.trainName, 'Hatia-Barddhaman MEMU Express');
  assert.equal(delayed.scheduledDeparture, '14:30');
  assert.equal(delayed.estimatedDeparture, '15:10');
  assert.equal(delayed.departureDelayMinutes, 40);
  assert.equal(delayed.platform, '2');
  assert.equal(delayed.status, 'departed');
  assert.equal(delayed.liveType, 'departed');
  assert.equal(board.trainsByNumber['63541'].status, 'cancelled');
});

test('StationBoardClient auto mode rotates between dual keys and fails over on error', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-auto-'));
  try {
    const store = new AppStore(tmpDir);
    store.updateSettings({
      provider: 'auto',
      apiKeys: { railcore: 'rc-key', railradar: 'rr-key' },
      stationCacheSeconds: 90,
    });
    assert.equal(store.getState().apiUsage.monthlyLimit, 1000);

    const called = [];
    const mockFetch = async (url) => {
      called.push(url);
      if (url.includes('railcore.tech')) {
        return { ok: false, status: 429, async text() { return 'rate limited'; } };
      }
      return {
        ok: true,
        async json() {
          return { success: true, data: { station: { code: 'DHN' }, trains: [] } };
        },
      };
    };

    const client = new StationBoardClient({ store, fetchImpl: mockFetch });
    const first = await client.getBoardForLeg('morning');
    assert.equal(first.provider, 'railradar');
    assert.equal(called.length, 2);

    const cached = await client.getBoardForLeg('morning');
    assert.equal(cached.fromCache, true);
    assert.equal(called.length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('NotificationDispatcher sends Telegram alerts to configured chat IDs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-tg-'));
  try {
    const store = new AppStore(tmpDir);
    const seen = [];
    const mockFetch = async (url, opts) => {
      seen.push({ url, method: opts.method, body: opts.body });
      return { ok: true, async text() { return '{"ok":true}'; } };
    };
    const dispatcher = new NotificationDispatcher({ store, fetchImpl: mockFetch });

    const res = await dispatcher.sendTelegram('63541 पकड़ें', {
      enabled: true,
      botToken: 'BOT-TOKEN',
      chatIds: ['111111', '222222'],
    });
    assert.equal(res.sent, true);
    assert.equal(res.sentCount, 2);
    assert.equal(res.totalCount, 2);
    assert.equal(seen.length, 2);
    assert.equal(seen[0].url, 'https://api.telegram.org/botBOT-TOKEN/sendMessage');
    assert.equal(JSON.parse(seen[0].body).chat_id, '111111');
    assert.equal(JSON.parse(seen[1].body).chat_id, '222222');

    const disabled = await dispatcher.sendTelegram('test', { enabled: false, botToken: 'BOT-TOKEN', chatIds: ['1'] });
    assert.equal(disabled.sent, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('NotificationDispatcher uses direction-aware Telegram markers and keeps route-news corridor marker', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-marker-'));
  try {
    const store = new AppStore(tmpDir);
    store.updateSettings({
      notifications: {
        browserEnabled: false,
        whatsapp: { mode: 'disabled' },
        telegram: { enabled: true, botToken: 'BOT-TOKEN', chatIds: ['111111'] },
      },
    });
    const sentTexts = [];
    const mockFetch = async (url, opts) => {
      sentTexts.push(JSON.parse(opts.body).text);
      return { ok: true, async text() { return '{"ok":true}'; } };
    };
    const dispatcher = new NotificationDispatcher({ store, fetchImpl: mockFetch });
    const baseRecommendation = {
      provider: 'demo',
      severity: 'ok',
      switchedFromUsual: false,
      notification: { title: 'ट्रेन पकड़ें', body: 'धनबाद से 06:28 बजे · PF 3' },
      signature: 'sig',
      scenarioId: null,
    };

    const morning = await dispatcher.dispatch({
      recommendation: { ...baseRecommendation, legId: 'morning' },
      trigger: 'test',
    });
    const afternoon = await dispatcher.dispatch({
      recommendation: { ...baseRecommendation, legId: 'afternoon' },
      trigger: 'test',
    });
    const routeNews = await dispatcher.dispatchRouteNews(
      { title: 'रूट अलर्ट: टेस्ट', body: 'खबर', severity: 'warning', source: 'Jagran' },
      { trigger: 'test' }
    );

    assert.match(morning.telegramText, /^🚆 DHN-GMO\n/);
    assert.match(afternoon.telegramText, /^🚆 GMO-DHN\n/);
    assert.match(routeNews.telegramText, /^🚆 DHN-GMO\n/);
    assert.match(sentTexts[0], /^🚆 DHN-GMO\n/);
    assert.match(sentTexts[1], /^🚆 GMO-DHN\n/);
    assert.match(sentTexts[2], /^🚆 DHN-GMO\n/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('NotificationDispatcher sends WhatsApp only to enabled recipients in single-chat mode', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-wa-multi-'));
  try {
    const store = new AppStore(tmpDir);
    const seen = [];
    const mockFetch = async (url, opts) => {
      seen.push({ url, method: opts.method, body: opts.body });
      return { ok: true, async text() { return 'queued'; } };
    };
    const dispatcher = new NotificationDispatcher({ store, fetchImpl: mockFetch });

    const r1 = await dispatcher.sendWhatsApp('63541 पकड़ें', {
      mode: 'callmebot',
      recipients: [
        { id: 'me', label: 'Me', phone: '+919999900001', callmebotApiKey: 'key1', enabled: true },
        { id: 'father', label: 'Father', phone: '+919999900002', callmebotApiKey: 'key2', enabled: false },
      ],
    });
    assert.equal(r1.sent, true);
    assert.equal(r1.sentCount, 1);
    assert.equal(r1.totalCount, 1);
    assert.equal(seen.length, 1);
    assert.match(seen[0].url, /919999900001/);

    const r2 = await dispatcher.sendWhatsApp('63541 के बजाय 13305 पकड़ें', {
      mode: 'meta',
      recipients: [
        { id: 'me', label: 'Me', phone: '919999900001', enabled: true },
        { id: 'father', label: 'Father', phone: '919999900002', enabled: true },
      ],
      meta: { token: 'tok', phoneNumberId: '12345', templateName: '' },
    });
    assert.equal(r2.sentCount, 2);
    assert.equal(r2.totalCount, 2);
    assert.equal(seen.length, 3);
    assert.equal(JSON.parse(seen[1].body).to, '919999900001');
    assert.equal(JSON.parse(seen[2].body).to, '919999900002');

    const r3 = await dispatcher.sendWhatsApp('63541 आसनसोल–गोमोह मेमू पकड़ें', {
      mode: 'greenapi',
      greenapi: {
        apiUrl: 'https://7105.api.greenapi.com',
        idInstance: '7105123456',
        apiTokenInstance: 'green-tok',
      },
      recipients: [
        { id: 'me', label: 'Me', phone: '+919999900001', enabled: true },
      ],
    });
    assert.equal(r3.sent, true);
    assert.equal(r3.sentCount, 1);
    assert.match(seen[3].url, /7105\.api\.greenapi\.com\/waInstance7105123456\/sendMessage\/green-tok/);
    assert.equal(JSON.parse(seen[3].body).chatId, '919999900001@c.us');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
