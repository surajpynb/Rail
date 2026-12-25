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
            status: 'RUNNING',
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
