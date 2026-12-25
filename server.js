import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppStore, loadDotEnv, ROOT_DIR } from './src/config.js';
import { DEMO_SCENARIOS, resolveEvaluationTime, StationBoardClient } from './src/providers.js';
import { detectScheduleChange, recommendTrain } from './src/recommender.js';
import { NotificationDispatcher } from './src/notifiers.js';
import { DailyScheduler } from './src/scheduler.js';
import { RouteNewsWatcher, buildNewsTestAlert } from './src/news.js';
import { cloneDefaultTrains } from './src/trains.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, publicDir, pathname) {
  const cleanPath = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(publicDir, `.${cleanPath}`);
  if (!resolved.startsWith(publicDir + path.sep) && resolved !== publicDir) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let filePath = resolved;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (!path.extname(cleanPath)) {
      filePath = path.join(publicDir, 'index.html');
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl =
    ext === '.html' || path.basename(filePath) === 'sw.js'
      ? 'no-cache'
      : 'public, max-age=300';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(filePath).pipe(res);
}

export function createRailApp({
  dataDir = path.join(ROOT_DIR, 'data'),
  publicDir = path.join(ROOT_DIR, 'public'),
  fetchImpl = globalThis.fetch,
  startScheduler = true,
  logger = console,
} = {}) {
  const store = new AppStore(dataDir);
  const boardClient = new StationBoardClient({ store, fetchImpl });
  const dispatcher = new NotificationDispatcher({ store, fetchImpl });
  const scheduler = new DailyScheduler({ store, boardClient, dispatcher, logger });
  const newsWatcher = new RouteNewsWatcher({ store, dispatcher, fetchImpl, logger });

  async function evaluateLeg(legId, { scenarioId = null, forceRefresh = false } = {}) {
    const settings = store.getSettings();
    const board = await boardClient.getBoardForLeg(legId, { scenarioId, forceRefresh });
    const evalTime = resolveEvaluationTime(legId, { scenarioId });
    return recommendTrain({
      legId,
      trains: settings.trains[legId] || [],
      board,
      settings,
      evalTime,
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const { pathname } = url;

      if (pathname === '/api/health' && req.method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          uptimeSeconds: Math.round(process.uptime()),
          sseClients: dispatcher.getClientCount(),
        });
        return;
      }

      if (pathname === '/api/cron/tick' && req.method === 'POST') {
        // Optional external cron trigger endpoint (protected if CRON_SECRET is configured)
        const expected = process.env.CRON_SECRET;
        if (expected && req.headers.authorization !== `Bearer ${expected}`) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }
        const triggered = await scheduler.tick();
        sendJson(res, 200, { ok: true, triggeredCount: triggered.length, triggered });
        return;
      }

      if (pathname === '/api/events' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, time: new Date().toISOString() })}\n\n`);
        dispatcher.addSseClient(res);

        const ping = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(ping);
          }
        }, 25_000);
        req.on('close', () => clearInterval(ping));
        return;
      }

      if (pathname === '/api/scenarios' && req.method === 'GET') {
        sendJson(res, 200, { scenarios: DEMO_SCENARIOS });
        return;
      }

      if (pathname === '/api/dashboard' && req.method === 'GET') {
        const scenarioParam = url.searchParams.get('scenario');
        const scenarioId = scenarioParam ? scenarioParam.trim() : null;
        const forceRefresh = url.searchParams.get('refresh') === '1';

        const [morning, afternoon] = await Promise.all([
          evaluateLeg('morning', { scenarioId, forceRefresh }),
          evaluateLeg('afternoon', { scenarioId, forceRefresh }),
        ]);

        const state = store.getState();
        sendJson(res, 200, {
          legs: { morning, afternoon },
          schedule: scheduler.getScheduleSummary(),
          news: newsWatcher.getStatus(),
          apiUsage: state.apiUsage,
          settings: store.getPublicSettings(),
          history: (state.history || []).slice(0, 25),
          scenarios: DEMO_SCENARIOS,
          sseClients: dispatcher.getClientCount(),
        });
        return;
      }

      if (pathname === '/api/settings' && req.method === 'GET') {
        sendJson(res, 200, { settings: store.getPublicSettings() });
        return;
      }

      if (pathname === '/api/settings' && req.method === 'PUT') {
        const patch = await readJsonBody(req);
        const updated = store.updateSettings(patch);
        boardClient.clearCache();
        sendJson(res, 200, {
          settings: updated,
          schedule: scheduler.getScheduleSummary(),
        });
        return;
      }

      if (pathname === '/api/settings/reset-trains' && req.method === 'POST') {
        const updated = store.updateSettings({ trains: cloneDefaultTrains() });
        boardClient.clearCache();
        sendJson(res, 200, { settings: updated });
        return;
      }

      if (pathname === '/api/history' && req.method === 'GET') {
        const state = store.getState();
        sendJson(res, 200, { history: state.history || [] });
        return;
      }

      if (pathname === '/api/news/status' && req.method === 'GET') {
        const state = store.getState();
        sendJson(res, 200, {
          ok: true,
          news: newsWatcher.getStatus(),
          history: (state.history || [])
            .filter((entry) => entry.changeType === 'route_news')
            .slice(0, 10),
        });
        return;
      }

      if (pathname === '/api/notify/test' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const legId = body.legId === 'afternoon' ? 'afternoon' : 'morning';
        const scenarioId =
          body.scenarioId === undefined
            ? null
            : body.scenarioId
              ? String(body.scenarioId)
              : null;
        const channels = Array.isArray(body.channels) ? body.channels : null;

        const recommendation = await evaluateLeg(legId, {
          scenarioId,
          forceRefresh: Boolean(body.forceRefresh),
        });
        const entry = await dispatcher.dispatch({
          recommendation,
          trigger: scenarioId ? `test_${scenarioId}` : 'manual_test',
          channels,
        });
        sendJson(res, 200, { entry, recommendation });
        return;
      }

      if (pathname === '/api/notify/simulate-change' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const legId = body.legId === 'afternoon' ? 'afternoon' : 'morning';
        const beforeScenario = body.beforeScenario || 'normal';
        const afterScenario =
          body.afterScenario ||
          (legId === 'afternoon' ? 'afternoon_major_delay' : 'morning_platform_change');

        const beforeRec = await evaluateLeg(legId, { scenarioId: beforeScenario });
        const afterRec = await evaluateLeg(legId, { scenarioId: afterScenario });
        const change = detectScheduleChange(beforeRec.trackedSnapshot, afterRec, {
          delayThresholdMinutes: 10,
        });

        const entry = await dispatcher.dispatch({
          recommendation: afterRec,
          overrideNotification: change ? { title: change.title, body: change.body } : null,
          overrideSeverity: change?.severity || afterRec.severity,
          changeType: change?.changeType || 'simulated_change',
          trigger: 'test_live_change',
        });
        sendJson(res, 200, { entry, change, recommendation: afterRec });
        return;
      }

      if (pathname === '/api/notify/whatsapp-test' && req.method === 'POST') {
        const settings = store.getSettings();
        const text =
          '*धनबाद–गोमोह रेल अलर्ट (टेस्ट)*\nव्हाट्सऐप नोटिफिकेशन सही से जुड़ गया है। अब सभी ट्रेन अलर्ट इसी एक चैट में हिन्दी में आएँगे।';
        const result = await dispatcher.sendWhatsApp(text, settings.notifications.whatsapp);
        sendJson(res, result.sent ? 200 : 400, result);
        return;
      }

      if (pathname === '/api/notify/telegram-test' && req.method === 'POST') {
        const settings = store.getSettings();
        const text =
          'धनबाद–गोमोह रेल अलर्ट (टेस्ट)\nटेलीग्राम नोटिफिकेशन सही से जुड़ गया है। अब सभी ट्रेन अलर्ट इसी चैट में हिन्दी में आएँगे।';
        const result = await dispatcher.sendTelegram(text, settings.notifications.telegram);
        sendJson(res, result.sent ? 200 : 400, result);
        return;
      }

      if (pathname === '/api/notify/news-test' && req.method === 'POST') {
        const alert = buildNewsTestAlert();
        const entry = await dispatcher.dispatchRouteNews(alert, { trigger: 'news_test' });
        const tg = entry.delivery.telegram;
        const tgConfigured = tg?.mode === 'telegram';
        const otherSent = Boolean(entry.delivery.browser?.sent || entry.delivery.whatsapp?.sent);
        const sent = tgConfigured ? Boolean(tg.sent) : otherSent;
        sendJson(res, sent ? 200 : 400, {
          sent,
          ok: sent,
          sentCount: tgConfigured ? tg.sentCount : undefined,
          totalCount: tgConfigured ? tg.totalCount : undefined,
          reason: sent ? null : tg?.reason || 'No alert channel enabled',
          delivery: entry.delivery,
          entry,
        });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'API route not found' });
        return;
      }

      serveStaticFile(res, publicDir, pathname);
    } catch (err) {
      logger.error('[server] error:', err.message);
      sendJson(res, 500, { error: err.message || 'Internal server error' });
    }
  });

  if (startScheduler) {
    scheduler.start();
    newsWatcher.start();
  }

  return { server, store, boardClient, dispatcher, scheduler, newsWatcher };
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  loadDotEnv();
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const { server, scheduler, newsWatcher } = createRailApp();

  server.listen(port, host, () => {
    console.log(`DHN ↔ GMO Rail Notifier running at http://127.0.0.1:${port}`);
    console.log('Press Ctrl+C to stop.');
  });

  const shutdown = () => {
    scheduler.stop();
    newsWatcher.stop();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
