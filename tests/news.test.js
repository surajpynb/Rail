import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppStore } from '../src/config.js';
import { NotificationDispatcher } from '../src/notifiers.js';
import {
  RouteNewsWatcher,
  buildHindiNewsAlert,
  buildNewsTestAlert,
  evaluateHeadline,
  evaluateNewsItem,
  getTravelWindows,
  headlineTokens,
  isDuplicateEvent,
  isWithinTravelWindow,
  parseBingNewsRss,
  parseGoogleNewsRss,
  tokenSimilarity,
} from '../src/news.js';

const NOW = new Date('2026-12-25T06:00:00+05:30');

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeRss(items) {
  const body = items
    .map((item, idx) => {
      const source = item.source || 'Jagran';
      const title = item.rawTitle
        ? item.rawTitle
        : `${item.title} - ${source}`;
      const pubDate = item.pubDate || NOW.toUTCString();
      const guid = item.guid || `guid-${idx}-${item.title}`;
      const link = item.link || `https://news.google.com/rss/articles/test-${idx}`;
      return `<item><title>${xmlEscape(title)}</title><link>${xmlEscape(link)}</link><guid isPermaLink="false">${xmlEscape(guid)}</guid><pubDate>${pubDate}</pubDate><source url="https://example.com">${xmlEscape(source)}</source></item>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Test</title>${body}</channel></rss>`;
}

test('Google News RSS parser decodes entities, strips source suffix, and parses dates', () => {
  const xml = `<?xml version="1.0"?><rss><channel><item>
    <title><![CDATA[धनबाद &amp; गोमो: ट्रेनें रद्द - Prabhat Khabar]]></title>
    <link>https://news.google.com/rss/articles/abc</link>
    <guid isPermaLink="false">GUID-1</guid>
    <pubDate>Fri, 25 Dec 2026 06:30:00 GMT</pubDate>
    <source url="https://prabhatkhabar.com">Prabhat Khabar</source>
    <description><![CDATA[<a href="x">ignored noisy description</a>]]></description>
  </item></channel></rss>`;
  const items = parseGoogleNewsRss(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'धनबाद & गोमो: ट्रेनें रद्द');
  assert.equal(items[0].source, 'Prabhat Khabar');
  assert.equal(items[0].link, 'https://news.google.com/rss/articles/abc');
  assert.equal(items[0].publishedAt, '2026-12-25T06:30:00.000Z');
  assert.ok(items[0].id);
});

const POSITIVE_HEADLINES = [
  'आसनसोल मेगा ब्लॉक से धनबाद की कई ट्रेनें रद, पूर्वा एक्सप्रेस का मार्ग बदला; देखें पूरी सूची',
  '23 दिसंबर को धनबाद की तीन ट्रेनें प्रभावित, ब्लैक डायमंड रद्द',
  'रोज नहीं चलेगी रांची-नई दिल्ली राजधानी एक्सप्रेस, गोमो स्टेशन के यात्रियों को भी लगा झटका',
  'धनबाद होकर चलने वाली 8 महत्वपूर्ण ट्रेनें रहेंगी रद, मौर्य एक्सप्रेस का भी बदला रूट',
  'धनबाद होकर चलने वाली 2 साप्ताहिक ट्रेनें नहीं जाएंगी दुर्गापुर',
  'धनबाद-पटना रेल मार्ग पर बाढ़ संकट: गंगा-दामोदर का रूट बदला, 10 पैसेंजर रद',
  'धनबाद मंडल की ट्रेनें रद्द: कोहरे के चलते कई लंबी दूरी की ट्रेनों के फेरे घटेंगे',
  'धनबाद में टला बड़ा रेल हादसा: गलत ट्रैक पर दौड़ी गोमो-आसनसोल मेमू, चालक ने बचाई जान',
  'धनबाद-गोमो रूट पर पटरी क्षतिग्रस्त, कई ट्रेनें रद्द',
  'गोमो स्टेशन के पास ट्रेन में लगी आग, यात्री सुरक्षित',
  'धनबाद-गोमो के बीच रेलवे ट्रैक पर भूस्खलन, ट्रेनें रुकीं',
  'गोमो में रेल रोको आंदोलन, कई ट्रेनें प्रभावित',
  'धनबाद में सिग्नल फेल होने से ट्रेनें प्रभावित, यात्री फंसे',
  'धनबाद से गोमो जाने वाली ट्रेनें रोक दीं',
  'धनबाद-गोमो रूट पर मेगा ब्लॉक, कई ट्रेनें प्रभावित',
];

const NEGATIVE_HEADLINES = [
  'ट्रेन में नशाखुरानी का शिकार हुआ सिमडेगा का यात्री, धनबाद के SNMMCH में भर्ती',
  'धनबाद-हावड़ा रेल मार्ग पर ब्रिटिशकालीन गैमन ब्रिज नियंत्रित विस्फोट से ध्वस्त, पांचवीं रेल लाइन का रास्ता साफ',
  'SPECIAL: धनबाद रेल मंडल के 24 स्टेशनों पर SAMAY का सुरक्षा कवच, गड़बड़ी होते ही मिलेगा अलर्ट',
  'धनबाद मंडल से गुजरने वाली प्रमुख ट्रेनों में इमरजेंसी कोटा निर्धारित, कैंसर मरीजों के लिए खास व्यवस्था',
  'गिरिडीह के पारसनाथ स्टेशन पर 4 किलो गांजा के साथ 2 युवक गिरफ्तार, मुंबई ले जाने की थी योजना',
  'बरकाकाना में रेल हादसे का खौफनाक मंजर, पटरी से ट्रेन उतरने के कारण बोगियों में फंसे यात्री, मॉक ड्रिल में NDRF और रेलवे ने संभाला मोर्चा',
  'धनबाद में ट्रेन हादसे का मॉक ड्रिल, पटरी से उतरी बोगी',
  'सकरी जयनगर के 8 समेत 13 फाटकों पर इंटरलॉकिंग, ट्रेनों का आवागमन होगा बेहतर',
  'आनंद मार्ग धर्म महासम्मेलन: पुनदाग स्टेशन पर 16 एक्सप्रेस ट्रेनों का होगा ठहराव, 25 दिसंबर से सुविधा',
  'कोडरमा में दो बाइकों की जोरदार टक्कर, रेलवे कर्मी गंभीर रूप से घायल',
  'धनबाद में RPSF की हाफ मैराथन, संदीप कुमार बने विजेता',
  'हावड़ा-चक्रधरपुर और बोकारो एक्सप्रेस में बढ़ेंगी स्लीपर और AC सीटें! पुराने कोच हटाकर लगेंगे हाईटेक LHB रैक',
  'रेलवे ने स्टेशन मास्टर समेत 6 को किया सस्पेंड: स्टेशन पर बिना रुके ट्रेन क्रॉस कर कर गई थी',
  'धनबाद में रेलवे ट्रैक पर युवक की लाश मिली, ट्रेनें रुकीं',
  'धनबाद में ट्रेन से कटकर युवक की मौत, कुछ ट्रेनें प्रभावित',
  'धनबाद में ट्रेन हादसे का शिकार कैटरिंग कर्मी की मौत',
  'धनबाद से नई दिल्ली के लिए चलेगी नई वंदे भारत ट्रेन, यात्रियों को मिलेगी सौगात',
  'धनबाद में बारिश से जनजीवन प्रभावित, सड़कों पर जलभराव',
  'धनबाद-गोमो रूट पर ट्रेनें लेट, यात्री परेशान',
  'Dhanbad-Gomoh route trains delayed due to fog',
  '23 दिसंबर: 16 ट्रेनें रद्द, 8 का मार्ग बदलेगा. रेल ब्लॉक',
  'धनबाद में रेलवे कर्मचारियों की छुट्टियां रद्द, स्टेशनों पर असर नहीं',
  'धनबाद रेलवे भर्ती परीक्षा रद्द, नई तारीख जल्द',
];

test('headline filter accepts only critical Hindi DHN-GMO route news', () => {
  for (const title of POSITIVE_HEADLINES) {
    const verdict = evaluateHeadline(title);
    assert.equal(verdict.accepted, true, `expected accepted: ${title} (${verdict.reason})`);
    assert.ok(verdict.category);
  }
  for (const title of NEGATIVE_HEADLINES) {
    const verdict = evaluateHeadline(title);
    assert.equal(verdict.accepted, false, `expected rejected (${verdict.category}): ${title}`);
  }
});

test('freshness window rejects stale, missing-date, and far-future items', () => {
  const base = { title: POSITIVE_HEADLINES[0], source: 'Jagran' };
  const fresh = evaluateNewsItem(
    { ...base, publishedMs: NOW.getTime() - 2 * 3600 * 1000 },
    { now: NOW, maxAgeHours: 24 }
  );
  assert.equal(fresh.accepted, true);
  assert.equal(fresh.category, 'disruption');

  const stale = evaluateNewsItem(
    { ...base, publishedMs: NOW.getTime() - 25 * 3600 * 1000 },
    { now: NOW, maxAgeHours: 24 }
  );
  assert.equal(stale.accepted, false);
  assert.equal(stale.reason, 'stale');

  const missing = evaluateNewsItem({ ...base, publishedMs: null }, { now: NOW, maxAgeHours: 24 });
  assert.equal(missing.accepted, false);
  assert.equal(missing.reason, 'missing_date');

  const future = evaluateNewsItem(
    { ...base, publishedMs: NOW.getTime() + 2 * 3600 * 1000 },
    { now: NOW, maxAgeHours: 24 }
  );
  assert.equal(future.accepted, false);
  assert.equal(future.reason, 'future_date');
});

test('event dedupe suppresses same story across sources but keeps distinct events', () => {
  const a = 'आसनसोल मेगा ब्लॉक से धनबाद की कई ट्रेनें रद्द, पूर्वा एक्सप्रेस का मार्ग बदला';
  const sameEvent = 'आसनसोल मेगा ब्लॉक से धनबाद की कई ट्रेनें रद, पूर्वा एक्सप्रेस का मार्ग बदला';
  const differentEvent = 'गोमो स्टेशन के पास पटरी क्षतिग्रस्त, कई ट्रेनें रद्द';
  const tokensA = headlineTokens(a);
  assert.ok(tokenSimilarity(tokensA, headlineTokens(sameEvent)) >= 0.72);
  assert.ok(tokenSimilarity(tokensA, headlineTokens(differentEvent)) < 0.72);
  const recent = [
    { tokens: tokensA, fingerprint: tokensA.join('|'), sentAt: NOW.toISOString() },
  ];
  assert.equal(isDuplicateEvent(headlineTokens(sameEvent), recent, NOW.getTime()), true);
  assert.equal(isDuplicateEvent(headlineTokens(differentEvent), recent, NOW.getTime()), false);
  const old = [{ tokens: tokensA, sentAt: new Date(NOW.getTime() - 20 * 3600 * 1000).toISOString() }];
  assert.equal(isDuplicateEvent(headlineTokens(sameEvent), old, NOW.getTime()), false);
});

test('Hindi alert and test alert builders produce Telegram-ready Hindi text', () => {
  const item = {
    title: POSITIVE_HEADLINES[0],
    source: 'Jagran',
    link: 'https://news.google.com/rss/articles/test',
    publishedMs: NOW.getTime() - 3600 * 1000,
    publishedAt: new Date(NOW.getTime() - 3600 * 1000).toISOString(),
  };
  const alert = buildHindiNewsAlert(item, evaluateHeadline(item.title));
  assert.match(alert.title, /^रूट अलर्ट: /);
  assert.match(alert.body, /धनबाद ⇄ गोमो रूट की जरूरी खबर/);
  assert.match(alert.body, /स्रोत: Jagran/);
  assert.match(alert.body, /IST/);
  assert.doesNotMatch(alert.body, /https?:\/\//);
  assert.equal(alert.url, item.link);
  assert.equal(alert.severity, 'warning');
  assert.match(buildNewsTestAlert().title, /टेस्ट/);
});

function makeWatcherHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-news-'));
  const store = new AppStore(tmpDir);
  store.updateSettings({
    newsWatch: {
      enabled: true,
      pollIntervalMinutes: 15,
      maxAgeHours: 24,
      maxAlertsPerPoll: 3,
    },
    notifications: {
      browserEnabled: false,
      whatsapp: { mode: 'disabled' },
      telegram: { enabled: true, botToken: 'TEST-TOKEN', chatIds: ['111', '222'] },
    },
  });
  const controller = {
    rssXml: '<rss><channel></channel></rss>',
    bingXml: '<rss><channel></channel></rss>',
    failRss: false,
    failBing: false,
    failFirstGoogle: false,
    _firstGoogleFailed: false,
    telegramCalls: [],
  };
  const mockFetch = async (url, options = {}) => {
    if (String(url).startsWith('https://news.google.com/rss/search')) {
      if (controller.failRss) {
        return { ok: false, status: 429, text: async () => 'rate limited' };
      }
      if (controller.failFirstGoogle && !controller._firstGoogleFailed) {
        controller._firstGoogleFailed = true;
        return { ok: false, status: 429, text: async () => 'rate limited' };
      }
      return { ok: true, status: 200, text: async () => controller.rssXml };
    }
    if (String(url).startsWith('https://www.bing.com/news/search')) {
      if (controller.failBing) {
        return { ok: false, status: 503, text: async () => 'unavailable' };
      }
      return { ok: true, status: 200, text: async () => controller.bingXml };
    }
    if (String(url).startsWith('https://api.telegram.org/botTEST-TOKEN/sendMessage')) {
      const payload = JSON.parse(options.body);
      controller.telegramCalls.push(payload);
      return { ok: true, status: 200, text: async () => '{"ok":true}' };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  const logger = { log() {}, error() {} };
  const dispatcher = new NotificationDispatcher({ store, fetchImpl: mockFetch });
  const watcher = new RouteNewsWatcher({
    store,
    dispatcher,
    fetchImpl: mockFetch,
    logger,
    queryDelayMs: 0,
  });
  return {
    tmpDir,
    store,
    dispatcher,
    watcher,
    controller,
    cleanup() {
      watcher.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function itemAt(minutesAgo, title, extra = {}) {
  return {
    title,
    source: extra.source || 'Jagran',
    guid: extra.guid,
    pubDate: new Date(NOW.getTime() - minutesAgo * 60 * 1000).toUTCString(),
    link: extra.link || `https://news.google.com/rss/articles/${encodeURIComponent(title.slice(0, 24))}`,
  };
}

function makeBingRss(items) {
  const body = items
    .map((item) => {
      const original = item.original || `https://example.com/news/${encodeURIComponent(item.title.slice(0, 30))}`;
      const bingLink = `http://www.bing.com/news/apiclick.aspx?ref=FexRss&aid=&url=${encodeURIComponent(original)}&c=123`;
      const title = item.rawTitle || item.title;
      const pubDate = item.pubDate || NOW.toUTCString();
      const source = item.source || 'Jagran';
      return `<item><title>${xmlEscape(title)}</title><link>${xmlEscape(bingLink)}</link><pubDate>${pubDate}</pubDate><News:Source>${xmlEscape(source)}</News:Source></item>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>Bing</title>${body}</channel></rss>`;
}

test('RouteNewsWatcher seeds silently, then alerts only fresh critical non-duplicate stories', async () => {
  const h = makeWatcherHarness();
  const envKeys = ['PUBLIC_BASE_URL', 'APP_BASE_URL', 'RENDER_EXTERNAL_URL'];
  const previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  delete process.env.PUBLIC_BASE_URL;
  delete process.env.APP_BASE_URL;
  process.env.RENDER_EXTERNAL_URL = 'https://dhn-gmo-rail-alert.onrender.com';
  try {
    const storyA = 'आसनसोल मेगा ब्लॉक से धनबाद की कई ट्रेनें रद, पूर्वा एक्सप्रेस का मार्ग बदला; देखें पूरी सूची';
    const storyADuplicate = 'आसनसोल मेगा ब्लॉक से धनबाद की कई ट्रेनें रद्द, पूर्वा एक्सप्रेस का मार्ग बदला; देखें पूरी सूची';
    const storyB = 'धनबाद-गोमो रूट पर पटरी क्षतिग्रस्त, कई ट्रेनें रद्द';
    const stale = 'आसनसोल मेगा ब्लॉक से धनबाद की कई ट्रेनें रद्द, पूर्वा एक्सप्रेस का मार्ग बदला; पुरानी खबर';
    const noise = 'गिरिडीह के पारसनाथ स्टेशन पर 4 किलो गांजा के साथ 2 युवक गिरफ्तार';
    const unrelated = 'धनबाद में सड़क हादसे में दो घायल';

    // First poll seeds the single fresh, relevant, critical story silently.
    h.controller.rssXml = makeRss([
      itemAt(120, storyA, { guid: 'A-1' }),
      itemAt(30 * 60, stale, { guid: 'STALE-1' }),
      itemAt(60, noise, { guid: 'NOISE-1' }),
      itemAt(60, unrelated, { guid: 'UNREL-1' }),
    ]);
    const first = await h.watcher.tick({ now: NOW, force: true });
    assert.equal(first.seeded, true);
    assert.equal(first.seededCount, 1);
    assert.equal(first.dispatched.length, 0);
    assert.equal(h.controller.telegramCalls.length, 0);
    const ns = h.store.getState().news;
    assert.equal(ns.initialized, true);
    assert.equal(Object.keys(ns.seen).length, 1);
    assert.equal(h.store.getState().history.length, 0);

    // Same poll interval immediately skipped unless forced.
    const notDue = await h.watcher.tick({ now: new Date(NOW.getTime() + 60 * 1000) });
    assert.equal(notDue.skipped, 'not_due');

    // Next poll: newly published B alerts to both chats; A duplicate GUID variant is suppressed.
    const later = new Date(NOW.getTime() + 60 * 1000);
    h.controller.rssXml = makeRss([
      itemAt(121, storyA, { guid: 'A-1' }),
      itemAt(60, storyADuplicate, { guid: 'A-2', source: 'Prabhat Khabar' }),
      itemAt(30, storyB, { guid: 'B-1' }),
    ]);
    const second = await h.watcher.tick({ now: later, force: true });
    assert.equal(second.seeded, false);
    assert.equal(second.dispatched.length, 1);
    assert.equal(second.dispatched[0].trigger, 'critical_route_news');
    assert.equal(second.dispatched[0].changeType, 'route_news');
    assert.equal(second.dispatched[0].delivery.telegram.sent, true);
    assert.equal(second.dispatched[0].delivery.telegram.sentCount, 2);
    assert.equal(second.dispatched[0].delivery.telegram.totalCount, 2);
    assert.equal(h.controller.telegramCalls.length, 2);
    assert.deepEqual(
      h.controller.telegramCalls.map((c) => c.chat_id).sort(),
      ['111', '222']
    );
    for (const call of h.controller.telegramCalls) {
      assert.match(call.text, /^🚆 DHN-GMO\nरूट अलर्ट: /);
      assert.match(call.text, new RegExp(storyB));
      assert.match(call.text, /स्रोत: Jagran/);
      assert.match(call.text, /IST/);
      assert.doesNotMatch(call.text, /https?:\/\//);
      assert.equal(call.disable_web_page_preview, true);
      assert.deepEqual(call.reply_markup.inline_keyboard[0], [
        { text: 'पूरी खबर पढ़ें', url: second.dispatched[0].sourceUrl },
        { text: 'ऐप खोलें', url: 'https://dhn-gmo-rail-alert.onrender.com/' },
      ]);
    }
    const history = h.store.getState().history;
    assert.equal(history.length, 1);
    assert.equal(history[0].category, 'route_news');
    assert.equal(history[0].sourceUrl, second.dispatched[0].sourceUrl);
    assert.equal(history[0].language, 'hi');
    assert.equal(history[0].source, 'Jagran');
    assert.equal(h.store.getState().news.totalAlerts, 1);

    // Re-polling the same feed does not resend.
    const third = await h.watcher.tick({ now: new Date(later.getTime() + 60 * 1000), force: true });
    assert.equal(third.dispatched.length, 0);
    assert.equal(h.controller.telegramCalls.length, 2);

    const status = h.watcher.getStatus(later);
    assert.equal(status.enabled, true);
    assert.equal(status.initialized, true);
    assert.equal(status.totalAlerts, 1);
    assert.equal(status.inTravelWindow, true);
    assert.deepEqual(status.travelWindows, ['04:45–07:30', '13:30–16:45']);
    assert.equal(status.pendingCount, 0);
  } finally {
    h.cleanup();
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  }
});

test('RouteNewsWatcher gates delivery to travel windows and drains pending stories near travel time', async () => {
  const h = makeWatcherHarness();
  try {
    const noon = new Date('2026-12-25T12:00:00+05:30');
    const storyA = 'आसनसोल मेगा ब्लॉक से धनबाद की कई ट्रेनें रद, पूर्वा एक्सप्रेस का मार्ग बदला; देखें पूरी सूची';
    const storyB = 'धनबाद-गोमो रूट पर पटरी क्षतिग्रस्त, कई ट्रेनें रद्द';
    const storyC = 'गोमो स्टेशन के पास ट्रेन में लगी आग, यात्री सुरक्षित';
    const rssItem = (title, guid, when) => ({
      title,
      source: 'Jagran',
      guid,
      pubDate: when.toUTCString(),
      link: `https://news.google.com/rss/articles/${guid}`,
    });

    // Defaults and helper agree on commute watch windows.
    assert.deepEqual(getTravelWindows({}), [
      { legId: 'morning', start: '04:45', end: '07:30' },
      { legId: 'afternoon', start: '13:30', end: '16:45' },
    ]);
    assert.equal(isWithinTravelWindow(noon, {}), false);
    assert.equal(isWithinTravelWindow(NOW, {}), true);
    assert.equal(isWithinTravelWindow(new Date('2026-12-25T00:30:00+05:30'), {}), false);
    assert.equal(isWithinTravelWindow(new Date('2026-12-25T13:35:00+05:30'), {}), true);

    // Initial seed at noon initializes silently.
    h.controller.rssXml = makeRss([
      rssItem(storyA, 'T-A', new Date(noon.getTime() - 60 * 60 * 1000)),
    ]);
    const seed = await h.watcher.tick({ now: noon, force: true });
    assert.equal(seed.seeded, true);
    assert.equal(seed.seededCount, 1);
    assert.equal(h.watcher.getStatus(noon).inTravelWindow, false);
    assert.equal(h.controller.telegramCalls.length, 0);

    // Fresh story arrives at 12:05; 12:16 poll is outside travel window -> pending, no Telegram.
    h.controller.rssXml = makeRss([
      rssItem(storyA, 'T-A', new Date(noon.getTime() - 60 * 60 * 1000)),
      rssItem(storyB, 'T-B', new Date(noon.getTime() + 5 * 60 * 1000)),
    ]);
    const outside = await h.watcher.tick({
      now: new Date('2026-12-25T12:16:00+05:30'),
      force: true,
    });
    assert.equal(outside.skipped, 'outside_travel_window');
    assert.equal(outside.dispatched.length, 0);
    assert.equal(outside.pendingCount, 1);
    assert.equal(h.controller.telegramCalls.length, 0);
    assert.equal(h.watcher.getStatus(new Date('2026-12-25T12:16:00+05:30')).pendingCount, 1);

    // 13:35 afternoon window opens -> pending story B alerts to both chats.
    const afternoon = await h.watcher.tick({
      now: new Date('2026-12-25T13:35:00+05:30'),
      force: true,
    });
    assert.equal(afternoon.skipped, null);
    assert.equal(afternoon.dispatched.length, 1);
    assert.match(afternoon.dispatched[0].title, new RegExp(storyB));
    assert.equal(h.controller.telegramCalls.length, 2);
    assert.equal(h.watcher.getStatus(new Date('2026-12-25T13:35:00+05:30')).pendingCount, 0);

    // Story close to midnight stays pending (never wakes the phone at midnight)...
    h.controller.rssXml = makeRss([
      rssItem(storyB, 'T-B', new Date(noon.getTime() + 5 * 60 * 1000)),
      rssItem(storyC, 'T-C', new Date('2026-12-25T23:50:00+05:30')),
    ]);
    const midnight = await h.watcher.tick({
      now: new Date('2026-12-26T00:10:00+05:30'),
      force: true,
    });
    assert.equal(midnight.skipped, 'outside_travel_window');
    assert.equal(midnight.dispatched.length, 0);
    assert.equal(midnight.pendingCount, 1);
    assert.equal(h.controller.telegramCalls.length, 2);

    // ...and drains at the next morning travel window while still fresh.
    const nextMorning = await h.watcher.tick({
      now: new Date('2026-12-26T04:50:00+05:30'),
      force: true,
    });
    assert.equal(nextMorning.dispatched.length, 1);
    assert.match(nextMorning.dispatched[0].title, new RegExp(storyC));
    assert.equal(h.controller.telegramCalls.length, 4);
    assert.equal(h.watcher.getStatus(new Date('2026-12-26T04:50:00+05:30')).pendingCount, 0);
  } finally {
    h.cleanup();
  }
});

test('RouteNewsWatcher enforces max alerts per poll oldest-first and drains overflow next poll', async () => {
  const h = makeWatcherHarness();
  try {
    const stories = [
      [240, 'गोमो स्टेशन के पास ट्रेन में लगी आग, यात्री सुरक्षित', 'C-1'],
      [210, 'धनबाद-गोमो के बीच रेलवे ट्रैक पर भूस्खलन, ट्रेनें रुकीं', 'C-2'],
      [180, 'गोमो में रेल रोको आंदोलन, कई ट्रेनें प्रभावित', 'C-3'],
      [150, 'धनबाद में सिग्नल फेल होने से ट्रेनें प्रभावित, यात्री फंसे', 'C-4'],
    ];
    // Seed with empty-ish feed first so watcher is initialized.
    h.controller.rssXml = makeRss([itemAt(300, 'धनबाद में RPSF की हाफ मैराथन, संदीप कुमार बने विजेता')]);
    const seed = await h.watcher.tick({ now: NOW, force: true });
    assert.equal(seed.seeded, true);
    assert.equal(seed.seededCount, 0);

    h.controller.rssXml = makeRss(stories.map(([min, title, guid]) => itemAt(min, title, { guid })));
    const firstDue = await h.watcher.tick({ now: new Date(NOW.getTime() + 16 * 60 * 1000) });
    assert.equal(firstDue.dispatched.length, 3);
    assert.deepEqual(
      firstDue.dispatched.map((e) => e.title),
      [
        'रूट अलर्ट: गोमो स्टेशन के पास ट्रेन में लगी आग, यात्री सुरक्षित',
        'रूट अलर्ट: धनबाद-गोमो के बीच रेलवे ट्रैक पर भूस्खलन, ट्रेनें रुकीं',
        'रूट अलर्ट: गोमो में रेल रोको आंदोलन, कई ट्रेनें प्रभावित',
      ]
    );
    assert.ok(firstDue.dispatched.every((e) => /^news:[0-9a-f]{24}$/.test(e.dedupeKey)));
    assert.equal(h.controller.telegramCalls.length, 6);
    assert.ok(Object.keys(h.store.getState().news.seen).length >= 3);

    const secondDue = await h.watcher.tick({ now: new Date(NOW.getTime() + 32 * 60 * 1000) });
    assert.equal(secondDue.dispatched.length, 1);
    assert.equal(
      secondDue.dispatched[0].title,
      'रूट अलर्ट: धनबाद में सिग्नल फेल होने से ट्रेनें प्रभावित, यात्री फंसे'
    );
    assert.equal(h.controller.telegramCalls.length, 8);

    const thirdDue = await h.watcher.tick({ now: new Date(NOW.getTime() + 48 * 60 * 1000) });
    assert.equal(thirdDue.dispatched.length, 0);
  } finally {
    h.cleanup();
  }
});

test('RouteNewsWatcher handles RSS failures, retries, and disabled mode safely', async () => {
  const h = makeWatcherHarness();
  try {
    h.controller.failRss = true;
    h.controller.failBing = true;
    await assert.rejects(() => h.watcher.tick({ now: NOW, force: true }), /Google News RSS HTTP 429/);
    const ns = h.store.getState().news;
    assert.equal(ns.initialized, false);
    assert.match(ns.lastError, /Google News RSS HTTP 429/);
    assert.equal(h.controller.telegramCalls.length, 0);

    // Recovers on the next interval and seeds silently instead of flooding old stories.
    h.controller.failRss = false;
    h.controller.rssXml = makeRss([
      itemAt(120, 'धनबाद-गोमो रूट पर पटरी क्षतिग्रस्त, कई ट्रेनें रद्द', { guid: 'RECOVER-1' }),
    ]);
    const recovered = await h.watcher.tick({ now: new Date(NOW.getTime() + 16 * 60 * 1000) });
    assert.equal(recovered.seeded, true);
    assert.equal(recovered.seededCount, 1);
    assert.equal(recovered.dispatched.length, 0);
    assert.equal(h.controller.telegramCalls.length, 0);
    assert.equal(h.store.getState().news.lastError, null);

    // Disabled watcher skips entirely.
    h.store.updateSettings({ newsWatch: { enabled: false } });
    const disabled = await h.watcher.tick({ now: new Date(NOW.getTime() + 60 * 60 * 1000), force: true });
    assert.equal(disabled.skipped, 'disabled');
    assert.equal(h.watcher.getStatus().enabled, false);
  } finally {
    h.cleanup();
  }
});

test('Bing News RSS parser extracts original link, source, and date', () => {
  const xml = makeBingRss([
    {
      title: 'रोज नहीं चलेगी रांची-नई दिल्ली राजधानी एक्सप्रेस, गोमो स्टेश के ...',
      original: 'https://www.jagran.com/jharkhand/dhanbad-rajdhani-express-40479346.html',
      source: 'दैनिक जागरण',
      pubDate: 'Wed, 23 Dec 2026 21:24:00 GMT',
    },
  ]);
  const items = parseBingNewsRss(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'रोज नहीं चलेगी रांची-नई दिल्ली राजधानी एक्सप्रेस, गोमो स्टेश के ...');
  assert.equal(items[0].source, 'दैनिक जागरण');
  assert.equal(items[0].link, 'https://www.jagran.com/jharkhand/dhanbad-rajdhani-express-40479346.html');
  assert.equal(items[0].publishedAt, '2026-12-23T21:24:00.000Z');
  assert.ok(items[0].id);
});

test('RouteNewsWatcher falls back to Bing News RSS on Google 429 and still alerts only new stories', async () => {
  const h = makeWatcherHarness();
  try {
    const storyA = 'आसनसोल मेगा ब्लॉक से धनबाद की कई ट्रेनें रद, पूर्वा एक्सप्रेस का मार्ग बदला; देखें पूरी सूची';
    const storyB = 'गोमो स्टेशन के पास ट्रेन में लगी आग, यात्री सुरक्षित';
    const storyBVariant = 'गोमो स्टेशन के पास ट्रेन में लगी आग, यात्री सुरक्षित रहे';
    const storyC = 'धनबाद-गोमो के बीच रेलवे ट्रैक पर भूस्खलन, ट्रेनें रुकीं';

    // Google is rate-limited; Bing fallback seeds silently.
    h.controller.failRss = true;
    h.controller.bingXml = makeBingRss([
      { ...itemAt(90, storyA), original: 'https://example.com/a' },
      { ...itemAt(30 * 60, 'धनबाद-गोमो रूट पर पुरानी खबर, कई ट्रेनें रद्द'), original: 'https://example.com/old' },
    ]);
    const seeded = await h.watcher.tick({ now: NOW, force: true });
    assert.equal(seeded.seeded, true);
    assert.equal(seeded.seededCount, 1);
    assert.equal(seeded.dispatched.length, 0);
    assert.equal(h.controller.telegramCalls.length, 0);
    let status = h.watcher.getStatus(NOW);
    assert.equal(status.lastError, null);
    assert.match(status.lastWarnings[0], /Google News RSS HTTP 429/);
    assert.equal(status.lastSources.google.failed, 2);
    assert.equal(status.lastSources.bing.ok, 4);
    assert.equal(status.lastSources.google.ok, 0);

    // Next poll: Google still down, Bing delivers a fresh story -> Telegram both chats.
    h.controller.bingXml = makeBingRss([
      { ...itemAt(91, storyA), original: 'https://example.com/a' },
      { ...itemAt(45, storyB), original: 'https://example.com/b' },
    ]);
    const alertRun = await h.watcher.tick({ now: new Date(NOW.getTime() + 16 * 60 * 1000), force: true });
    assert.equal(alertRun.dispatched.length, 1);
    assert.equal(alertRun.dispatched[0].delivery.telegram.sentCount, 2);
    assert.equal(h.controller.telegramCalls.length, 2);
    assert.match(h.controller.telegramCalls[0].text, new RegExp(storyB));

    // Google recovers: same story from Google is suppressed by event similarity; new story alerts.
    h.controller.failRss = false;
    h.controller.rssXml = makeRss([
      itemAt(46, storyBVariant, { guid: 'G-B' }),
      itemAt(20, storyC, { guid: 'G-C' }),
    ]);
    const recoverRun = await h.watcher.tick({ now: new Date(NOW.getTime() + 32 * 60 * 1000), force: true });
    assert.equal(recoverRun.dispatched.length, 1);
    assert.match(recoverRun.dispatched[0].title, new RegExp(storyC));
    assert.equal(h.controller.telegramCalls.length, 4);
    status = h.watcher.getStatus(new Date(NOW.getTime() + 32 * 60 * 1000));
    assert.deepEqual(status.lastWarnings, []);
    assert.equal(status.lastSources.google.ok, 2);
    assert.equal(status.lastSources.bing.queries, 0);
    assert.equal(status.totalAlerts, 2);
  } finally {
    h.cleanup();
  }
});

test('RouteNewsWatcher uses Bing fallback when only one Google query is rate-limited', async () => {
  const h = makeWatcherHarness();
  try {
    h.controller.failFirstGoogle = true;
    const story = 'धनबाद-गोमो रूट पर पटरी क्षतिग्रस्त, कई ट्रेनें रद्द';
    h.controller.rssXml = makeRss([itemAt(60, story, { guid: 'PARTIAL-1' })]);
    h.controller.bingXml = makeBingRss([{ ...itemAt(60, story), original: 'https://example.com/partial' }]);
    const seeded = await h.watcher.tick({ now: NOW, force: true });
    assert.equal(seeded.seeded, true);
    assert.equal(seeded.seededCount, 1);
    const status = h.watcher.getStatus(NOW);
    assert.equal(status.lastError, null);
    assert.match(status.lastWarnings[0], /Google News RSS HTTP 429/);
    assert.equal(status.lastSources.google.failed, 1);
    assert.equal(status.lastSources.google.ok, 1);
    assert.equal(status.lastSources.bing.ok, 4);
    assert.equal(status.lastSources.bing.items, 4);
  } finally {
    h.cleanup();
  }
});
