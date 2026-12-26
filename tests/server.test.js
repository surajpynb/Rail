import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRailApp } from '../server.js';
import { istDateTimeToDate } from '../src/time.js';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-srv-'));
  const app = createRailApp({
    dataDir: tmpDir,
    startScheduler: false,
    logger: { log() {}, error() {} },
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    ...app,
    baseUrl,
    async close() {
      await new Promise((resolve) => app.server.close(resolve));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('dashboard, secrets masking, recipient list, and live change simulation work end-to-end', async () => {
  const srv = await startTempServer();
  try {
    const dashRes = await fetch(`${srv.baseUrl}/api/dashboard?scenario=morning_cancelled`);
    assert.equal(dashRes.status, 200);
    const dash = await dashRes.json();
    assert.equal(dash.legs.morning.recommended.number, '13305');
    assert.match(dash.legs.morning.notification.title, /63541 के बजाय 13305 पकड़ें/);

    const putRes = await fetch(`${srv.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKeys: { railcore: 'super-secret-value' },
        notifications: {
          whatsapp: {
            mode: 'callmebot',
            recipients: [
              { id: 'me', label: 'Me', phone: '+919999900001', callmebotApiKey: 'cmb-secret', enabled: true },
            ],
          },
        },
      }),
    });
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.equal(putData.settings.apiKeysConfigured.railcore, true);
    assert.equal(putData.settings.notifications.whatsapp.recipients[0].callmebotApiKeyConfigured, true);
    assert.equal(JSON.stringify(putData).includes('super-secret-value'), false);
    assert.equal(JSON.stringify(putData).includes('cmb-secret'), false);

    // Simulate live platform change alert
    const chRes = await fetch(`${srv.baseUrl}/api/notify/simulate-change`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ legId: 'morning' }),
    });
    assert.equal(chRes.status, 200);
    const chData = await chRes.json();
    assert.match(chData.entry.title, /प्लेटफ़ॉर्म बदला/);
  } finally {
    await srv.close();
  }
});

test('scheduler sends primary Hindi alert then watches active window for immediate changes', async () => {
  const srv = await startTempServer();
  try {
    // 1. Primary alert at 05:05 IST
    const primaryTime = istDateTimeToDate('2026-12-25', '05:05');
    const firstRun = await srv.scheduler.tick(primaryTime);
    assert.equal(firstRun.length, 1);
    assert.equal(firstRun[0].trigger, 'schedule_primary');
    assert.match(firstRun[0].title, /63541/);

    // 2. Same time duplicate suppressed
    const dupRun = await srv.scheduler.tick(primaryTime);
    assert.equal(dupRun.length, 0);

    // 3. 5 minutes later inside watch window -> no poll yet (20 min interval)
    const tooSoon = await srv.scheduler.tick(istDateTimeToDate('2026-12-25', '05:10'));
    assert.equal(tooSoon.length, 0);

    // 4. 25 minutes later inside watch window, platform suddenly changes 3 -> 5 -> immediate alert!
    srv.boardClient.getBoardForLeg = async () => ({
      provider: 'demo',
      isLive: true,
      trainsByNumber: {
        '63541': {
          trainNumber: '63541',
          scheduledDeparture: '06:11',
          estimatedDeparture: '06:11',
          departureDelayMinutes: 0,
          platform: '5',
          status: 'running',
        },
      },
    });
    const watchRun = await srv.scheduler.tick(istDateTimeToDate('2026-12-25', '05:30'));
    assert.equal(watchRun.length, 1);
    assert.equal(watchRun[0].trigger, 'realtime_change');
    assert.match(watchRun[0].title, /प्लेटफ़ॉर्म बदला: 63541 अब PF 5 पर/);
  } finally {
    await srv.close();
  }
});

test('scheduler catches up missed primary alerts until the watch window ends', async () => {
  const srv = await startTempServer();
  try {
    // Before check time or after the commute window, no primary alert is sent.
    assert.equal((await srv.scheduler.tick(istDateTimeToDate('2026-12-25', '05:04'))).length, 0);
    assert.equal((await srv.scheduler.tick(istDateTimeToDate('2026-12-25', '12:00'))).length, 0);
    assert.equal((await srv.scheduler.tick(istDateTimeToDate('2026-12-25', '16:46'))).length, 0);

    // Server was asleep/restarting at 05:05; wakes at 05:40 inside watch window -> catch-up.
    const morningCatchUp = await srv.scheduler.tick(istDateTimeToDate('2026-12-25', '05:40'));
    assert.equal(morningCatchUp.length, 1);
    assert.equal(morningCatchUp[0].trigger, 'schedule_primary');
    assert.equal(morningCatchUp[0].legId, 'morning');
    assert.match(morningCatchUp[0].title, /63541/);
    assert.equal((await srv.scheduler.tick(istDateTimeToDate('2026-12-25', '05:41'))).length, 0);

    // Afternoon catch-up works the same way when the 13:50 check was missed.
    const afternoonCatchUp = await srv.scheduler.tick(istDateTimeToDate('2026-12-25', '14:40'));
    assert.equal(afternoonCatchUp.length, 1);
    assert.equal(afternoonCatchUp[0].trigger, 'schedule_primary');
    assert.equal(afternoonCatchUp[0].legId, 'afternoon');
    assert.equal((await srv.scheduler.tick(istDateTimeToDate('2026-12-25', '14:41'))).length, 0);
  } finally {
    await srv.close();
  }
});

test('route-news status, settings, and test alert endpoint work through the server', async () => {
  const srv = await startTempServer();
  try {
    const dashRes = await fetch(`${srv.baseUrl}/api/dashboard`);
    assert.equal(dashRes.status, 200);
    const dash = await dashRes.json();
    assert.equal(dash.news.initialized, false);
    assert.equal(dash.news.pollIntervalMinutes, 15);
    assert.equal(dash.settings.newsWatch.enabled, false);

    const putRes = await fetch(`${srv.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        newsWatch: { enabled: true, pollIntervalMinutes: 30 },
      }),
    });
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.equal(putData.settings.newsWatch.enabled, true);
    assert.equal(putData.settings.newsWatch.pollIntervalMinutes, 30);
    assert.equal(srv.newsWatcher.getStatus().pollIntervalMinutes, 30);

    const testRes = await fetch(`${srv.baseUrl}/api/notify/news-test`, { method: 'POST' });
    assert.equal(testRes.status, 200);
    const testData = await testRes.json();
    assert.equal(testData.sent, true);
    assert.match(testData.entry.title, /रूट अलर्ट \(टेस्ट\)/);
    assert.equal(testData.entry.changeType, 'route_news');

    const histRes = await fetch(`${srv.baseUrl}/api/history`);
    const hist = await histRes.json();
    assert.equal(hist.history[0].category, 'route_news');

    const statusRes = await fetch(`${srv.baseUrl}/api/news/status`);
    assert.equal(statusRes.status, 200);
    const statusData = await statusRes.json();
    assert.equal(statusData.news.enabled, true);
    assert.equal(statusData.history[0].category, 'route_news');
  } finally {
    await srv.close();
  }
});

test('watcher stops quietly after recommended train departs instead of sending a road alert', async () => {
  const srv = await startTempServer();
  try {
    const primaryTime = istDateTimeToDate('2026-12-25', '05:05');
    const firstRun = await srv.scheduler.tick(primaryTime);
    assert.equal(firstRun.length, 1);
    assert.match(firstRun[0].body, /धनबाद से 06:11 बजे/);

    srv.boardClient.getBoardForLeg = async () => ({
      provider: 'railradar',
      isLive: true,
      trainsByNumber: {
        '63541': {
          trainNumber: '63541',
          scheduledDeparture: '06:11',
          estimatedDeparture: '06:11',
          departureDelayMinutes: 0,
          platform: '3',
          status: 'departed',
          rawStatus: 'DEPARTED',
          liveType: 'departed',
        },
      },
    });
    const afterDeparture = await srv.scheduler.tick(istDateTimeToDate('2026-12-25', '06:25'));
    assert.equal(afterDeparture.length, 0);
    assert.equal(srv.store.getActiveAlertSnapshot('2026-12-25:morning')?.status, 'none');
  } finally {
    await srv.close();
  }
});
