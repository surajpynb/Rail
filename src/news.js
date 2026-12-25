import crypto from 'node:crypto';
import { getIstParts, parseTimeToMinutes } from './time.js';

/**
 * Free, zero-dependency critical route-news watcher for DHN <-> GMO.
 * Source: Google News RSS (Hindi edition). No API key, no AI, no translation.
 * Only fresh Hindi headlines that are route-relevant AND describe a serious
 * rail disruption/damage/accident are alerted, and only near travel time
 * (the configured morning/afternoon commute watch windows in IST).
 */

const DEFAULT_TRAVEL_WINDOWS = {
  morning: { start: '04:45', end: '07:30' },
  afternoon: { start: '13:30', end: '16:45' },
};

export function getTravelWindows(settings = {}) {
  return ['morning', 'afternoon'].map((legId) => {
    const leg = settings?.legs?.[legId] || {};
    const defaults = DEFAULT_TRAVEL_WINDOWS[legId];
    return {
      legId,
      start: leg.watchStart || defaults.start,
      end: leg.watchEnd || defaults.end,
    };
  });
}

export function isWithinTravelWindow(now = new Date(), settings = {}) {
  const minutes = getIstParts(now).minutesOfDay;
  return getTravelWindows(settings).some(({ start, end }) => {
    const startMin = parseTimeToMinutes(start);
    const endMin = parseTimeToMinutes(end);
    if (startMin === null || endMin === null) return false;
    if (startMin <= endMin) return minutes >= startMin && minutes <= endMin;
    return minutes >= startMin || minutes <= endMin;
  });
}

const B = '(?<![\\p{L}\\p{M}])';
const E = '(?![\\p{L}\\p{M}])';

export const NEWS_QUERIES = [
  '("धनबाद" OR "गोमो" OR "गोमोह") (रेल OR रेलवे OR स्टेशन OR ट्रेन OR ट्रेनें OR ट्रेनों OR मेमू OR एक्सप्रेस) when:2d',
  '("धनबाद" OR "गोमो" OR "गोमोह") ("रेल हादसा" OR "ट्रेन हादसा" OR "ट्रेन दुर्घटना" OR "पटरी से उतरी" OR "पटरी से उतरा" OR "ट्रैक क्षतिग्रस्त" OR "पटरी क्षतिग्रस्त" OR "ट्रेन में आग" OR "मेगा ब्लॉक" OR "ट्रेनें रद्द" OR "ट्रेनें प्रभावित") when:2d',
];

// Fallback queries when Google News RSS rate-limits shared cloud IPs (HTTP 429).
// Bing News RSS is free/keyless and returns Hindi headlines for these searches.
export const BING_FALLBACK_QUERIES = [
  '"धनबाद" (रेल OR ट्रेन OR रेलवे OR स्टेशन)',
  'गोमो रेल',
  'धनबाद ट्रेन रद्द',
  'धनबाद मेगा ब्लॉक',
];

const ROUTE_RE = new RegExp(
  `${B}(?:धनबाद|गोमो(?:ह)?)${E}|(?<![a-z])(?:dhanbad|gomoh|gomo|dhn|gmo)(?![a-z])`,
  'u'
);

const RAIL_CONTEXT_RE = new RegExp(
  [
    'रेल', 'ट्रेन', 'पटरी', 'ट्रैक', 'स्टेशन', 'जंक्शन', 'मेमू', 'एक्सप्रेस', 'राजधानी',
    'शताब्दी', 'जनशताब्दी', 'इंटरसिटी', 'सुपरफास्ट', 'सुपर फास्ट', 'पैसेंजर', 'मालगाड़ी',
    'रेलगाड़ी', 'बोगी', 'डिब्बा', 'डिब्बे', 'डिब्बों', 'कोच', 'इंजन', 'लोको', 'ओएचई',
    'सिग्नल', 'प्लेटफॉर्म', 'रेलवे कर्मी', 'रेल कर्मी', 'मेगा ब्लॉक',
    'रेल ब्लॉक', 'ट्रैफिक ब्लॉक',
    '(?<![a-z])(?:rail|railway|train|track|memu|express)(?![a-z])',
  ].join('|'),
  'iu'
);

const DEVA_RE = /[\u0900-\u097F]/;

const TRAIN_VEHICLE =
  '(?:ट्रेन|रेलगाड़ी|मालगाड़ी|मेमू|एक्सप्रेस|राजधानी|शताब्दी|जनशताब्दी|इंटरसिटी|सुपरफास्ट|सुपर फास्ट|पैसेंजर|बोगी|डिब्बा|डिब्बे|डिब्बों|कोच|इंजन|लोको)';
const RAIL_ASSET =
  '(?:पटरी|पटरियों|ट्रैक|ट्रैकों|रेल लाइन|रेलवे लाइन|रेल पटरी|रेल पुल|रेलवे पुल|पुल|ब्रिज|सिग्नल|ओएचई|ओवरहेड वायर|ओवरहेड तार|बोगी|डिब्बा|डिब्बे|डिब्बों|कोच|इंजन|रेलगाड़ी|मालगाड़ी)';
const TRAIN_SERVICE =
  '(?:ट्रेन(?:ें|ों)?|रेल सेवा|ट्रेन सेवा|रेल परिचालन|ट्रेन परिचालन|आवागमन|आवाजाही|यातायात)';
const MOVEMENT_STOP =
  '(?:प्रभावित|बाधित|ठप|बंद|स्थगित|निलंबित|रुकी|रुकीं|रुक गई|रुक गईं|रुक गए|रुक गया|फंसी|फंसीं|फंस गई|फंस गईं|फंस गए|खड़ी|रोक दी|रोक दीं|रोक दिया|रोक लिया|रोक लीं|रोकी गई|रोके गए|रोका|रोकी)';

const CRITICAL_RULES = [
  {
    category: 'accident',
    label: 'रेल हादसा/दुर्घटना',
    re: new RegExp(
      [
        'रेल हादसा', 'रेल हादसे', 'रेल दुर्घटना', 'ट्रेन हादसा', 'ट्रेन हादसे', 'ट्रेन दुर्घटना',
        'ट्रेन टक्कर', 'ट्रेनों की टक्कर', 'ट्रेन भिड़ंत', 'रेल भिड़ंत', 'ट्रेन पलटी', 'बोगी पलटी',
        'पटरी से उतर', 'ट्रैक से उतर', 'डिरेल', 'डीरेल',
        `${TRAIN_VEHICLE}[^।\\n]{0,30}(?:हादसा|हादसे|दुर्घटना|टक्कर|भिड़ंत|पलटी|पलट गई|पलट गया|आग|आगजनी|धमाका|विस्फोट|ब्लास्ट|बम)`,
        `(?:आग|आगजनी|धमाका|विस्फोट|ब्लास्ट|बम)[^।\\n]{0,20}${TRAIN_VEHICLE}`,
        `(?:आग|आगजनी|धमाका|विस्फोट|ब्लास्ट|बम)[^।\\n]{0,15}(?:स्टेशन|रेलवे स्टेशन|रेल स्टेशन)`,
        `(?:स्टेशन|रेलवे स्टेशन|रेल स्टेशन)[^।\\n]{0,20}(?:आग|आगजनी|धमाका|विस्फोट|ब्लास्ट|बम)`,
        `(?:पटरी|ट्रैक|रेल मार्ग|रेलवे मार्ग)[^।\\n]{0,20}(?:धमाका|विस्फोट|ब्लास्ट|बम)`,
      ].join('|'),
      'iu'
    ),
  },
  {
    category: 'damage',
    label: 'रेल ढांचा/ट्रैक क्षति',
    re: new RegExp(
      [
        `${RAIL_ASSET}[^।\\n]{0,30}(?:क्षतिग्रस्त|क्षति|दरार|दरक|टूट|कट|फ्रैक्चर|फेल|खराब|जलमग्न|डूब|बह गया|बह गई|उखड़|ढह|ध्वस्त|पानी|बाढ़)`,
        `(?:क्षतिग्रस्त|क्षति|दरार|दरक|टूट|फ्रैक्चर|फेल|खराब|जलमग्न|डूब|बह गया|बह गई|उखड़|ढह|ध्वस्त)[^।\\n]{0,30}${RAIL_ASSET}`,
        '(?:पटरी|ट्रैक|रेल लाइन|रेलवे लाइन)[^।\\n]{0,20}कट(?:ी|ा| गई| गया| गईं|े|ने)?',
        'भूस्खलन',
      ].join('|'),
      'iu'
    ),
  },
  {
    category: 'disruption',
    label: 'ट्रेन रद्द/डायवर्ट/बाधित',
    re: new RegExp(
      [
        `${B}रद्द${E}`, `${B}रद${E}`, 'निरस्त', 'कैंसिल', 'कैंसल', 'डायवर्ट', 'डाइवर्ट',
        'डायवर्जन', 'डायवर्शन', 'डाइवर्जन',
        '(?:रूट|मार्ग|रास्ता|रास्ते)[^।\\n]{0,20}(?:बदल|परिवर्तित|डायवर्ट|डाइवर्ट)',
        '(?:बदल|परिवर्तित)[^।\\n]{0,20}(?:रूट|मार्ग|रास्ता)',
        '(?:मेगा|ट्रैफिक|रेल|रेलवे|ट्रैक|रखरखाव|मेंटेनेंस)[^।\\n]{0,10}(?:ब्लॉक|ब्लाक)',
        'नहीं (?:चलेगी|चलेंगी|चलेगा|चलेंगे|जाएगी|जाएंगी|जाएगा|जाएंगे|आएगी|आएंगी|आएगा|आएंगे|गुजरेगी|गुजरेंगी)',
        'फेरे[^।\\n]{0,12}(?:घट|कम)',
        `${TRAIN_SERVICE}[^।\\n]{0,25}${MOVEMENT_STOP}`,
        `${MOVEMENT_STOP}[^।\\n]{0,25}${TRAIN_SERVICE}`,
        '(?:ट्रेन(?:ें|ों)?|रेलगाड़ी|मालगाड़ी)[^।\\n]{0,15}(?:रोक दी|रोक दीं|रोक दिया|रोक लिया|रोक लीं|रोकी गई|रोके गए)',
        'यात्री(?:ों)?[^।\\n]{0,12}(?:फंसे|फंस गए|फंस गईं|रुक)',
      ].join('|'),
      'iu'
    ),
  },
  {
    category: 'protest',
    label: 'आंदोलन/रोको से रेल प्रभावित',
    re: /(?:रेल रोको|ट्रेन रोको|रेलवे रोको|ट्रैक जाम|पटरी जाम|रेलवे ट्रैक जाम|रेल मार्ग जाम)/iu,
  },
  {
    category: 'weather',
    label: 'बाढ़/मौसम/भूस्खलन',
    re: new RegExp(
      [
        '(?:रेल|रेलवे|ट्रेन|ट्रैक|पटरी|लाइन|मार्ग|रूट|स्टेशन)[^।\\n]{0,25}(?:बाढ़|जलभराव|जलमग्न|भूस्खलन)',
        '(?:बाढ़|जलभराव|जलमग्न|भूस्खलन)[^।\\n]{0,25}(?:रेल|रेलवे|ट्रेन|ट्रैक|पटरी|लाइन|मार्ग|रूट|स्टेशन)',
      ].join('|'),
      'iu'
    ),
  },
];

// Hard-noise headlines: routine demolition, mock drills, fluff announcements.
const NOISE_RULES = [
  /नियंत्रित\s+(?:विस्फोट|विस्फोटन|धमाका|धमाके|ब्लास्ट)/iu,
  /(?:पुल|ब्रिज)[^।\n]{0,30}(?:गिराने|ढहाने|तोड़ने)/iu,
  /ब्रिटिशकालीन[^।\n]{0,40}(?:विस्फोट|धमाका|ध्वस्त|ढहा)/iu,
  /(?:मॉक\s*ड्रिल|मॉकड्रिल)/iu,
  /(?:कूड़े|कचरे)\s+में\s+आग/iu,
  /(?:उद्घाटन|लोकार्पण|शिलान्यास|हरी झंडी|शुभारंभ|खुशखबरी|सौगात|तोहफा|तोहफे)/iu,
  /ट्रेन (?:से|की) (?:कटकर|चपेट|गिरकर|गिरने)/iu,
  /(?:ट्रेन|रेल) (?:हादसे|दुर्घटना) (?:का|की) शिकार/iu,
  /(?:ट्रैक|पटरी) (?:पर|से)[^।\n]{0,30}(?:शव|लाश)/iu,
  /(?:शव|लाश)[^।\n]{0,25}(?:ट्रैक|पटरी)/iu,
  /आत्महत्या/iu,
  /(?:छुट्टी|छुट्टियां|छुट्टियाँ|अवकाश|परीक्षा|परीक्षाएं|परीक्षाओं|भर्ती|नियुक्ति|टिकट|बुकिंग|उड़ान|फ्लाइट)[^।\n]{0,20}(?:रद्द|रद|निरस्त|कैंसिल|कैंसल)/iu,
  /(?:रद्द|रद|निरस्त|कैंसिल|कैंसल)[^।\n]{0,20}(?:छुट्टी|छुट्टियां|छुट्टियाँ|अवकाश|परीक्षा|परीक्षाएं|परीक्षाओं|भर्ती|नियुक्ति|टिकट|बुकिंग|उड़ान|फ्लाइट)/iu,
];

export function normalizeTitle(text) {
  return String(text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

export function stripSourceSuffix(title, source) {
  const t = normalizeTitle(title);
  const s = normalizeTitle(source);
  if (s && t.toLowerCase().endsWith(` - ${s.toLowerCase()}`)) {
    return t.slice(0, -(s.length + 3)).trim();
  }
  return t;
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeXmlText(raw) {
  const unwrapped = String(raw ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return unwrapped.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    const e = entity.toLowerCase();
    if (e.startsWith('#x')) {
      const code = Number.parseInt(e.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (e.startsWith('#')) {
      const code = Number.parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[e] ?? match;
  });
}

function pickTag(xml, tag) {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml);
  return match ? decodeXmlText(match[1]).trim() : '';
}

function extractOriginalLink(link) {
  try {
    const url = new URL(link);
    const original = url.searchParams.get('url');
    if (original && /^https?:\/\//i.test(original)) return original;
  } catch {
    // Keep original link as-is.
  }
  return link;
}

function parseNewsRss(xml, { sourceType = 'google' } = {}) {
  const items = [];
  for (const match of String(xml ?? '').matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = match[1];
    const source = normalizeTitle(pickTag(block, 'source') || pickTag(block, 'News:Source'));
    const title = stripSourceSuffix(pickTag(block, 'title'), source);
    if (!title) continue;
    let link = pickTag(block, 'link');
    if (sourceType === 'bing') link = extractOriginalLink(link);
    let guid = pickTag(block, 'guid');
    if (!guid && sourceType === 'bing') guid = link || title;
    const pubDate = pickTag(block, 'pubDate');
    const publishedMs = Date.parse(pubDate);
    const validDate = Number.isFinite(publishedMs);
    const id = crypto.createHash('sha1').update(guid || link || title).digest('hex').slice(0, 24);
    items.push({
      id,
      title,
      link,
      guid,
      source,
      pubDate,
      publishedMs: validDate ? publishedMs : null,
      publishedAt: validDate ? new Date(publishedMs).toISOString() : null,
    });
  }
  return items;
}

/**
 * Parse a Google News RSS XML payload into normalized items.
 */
export function parseGoogleNewsRss(xml) {
  return parseNewsRss(xml, { sourceType: 'google' });
}

/**
 * Parse a Bing News RSS XML payload into normalized items.
 */
export function parseBingNewsRss(xml) {
  return parseNewsRss(xml, { sourceType: 'bing' });
}

export function isRouteRelevant(text) {
  const t = normalizeTitle(text);
  return ROUTE_RE.test(t) && RAIL_CONTEXT_RE.test(t);
}

export function isNoiseHeadline(text) {
  const t = normalizeTitle(text);
  return NOISE_RULES.some((re) => re.test(t));
}

export function classifyCritical(text) {
  const t = normalizeTitle(text);
  for (const rule of CRITICAL_RULES) {
    if (rule.re.test(t)) {
      return { category: rule.category, categoryLabel: rule.label };
    }
  }
  return null;
}

/**
 * Pure headline filter used by the watcher (exported for tests/tuning).
 */
export function evaluateHeadline(title) {
  const t = normalizeTitle(title);
  if (!t || !DEVA_RE.test(t)) return { accepted: false, reason: 'non_hindi' };
  if (!isRouteRelevant(t)) return { accepted: false, reason: 'not_route_relevant' };
  if (isNoiseHeadline(t)) return { accepted: false, reason: 'noise' };
  const critical = classifyCritical(t);
  if (!critical) return { accepted: false, reason: 'not_critical' };
  return { accepted: true, reason: 'accepted', ...critical };
}

export function evaluateNewsItem(
  item,
  { now = new Date(), maxAgeHours = 24 } = {}
) {
  const verdict = evaluateHeadline(item?.title || '');
  if (!verdict.accepted) return verdict;
  const publishedMs = item?.publishedMs === null || item?.publishedMs === undefined
    ? NaN
    : Number(item.publishedMs);
  if (!Number.isFinite(publishedMs)) return { accepted: false, reason: 'missing_date' };
  const ageMs = now.getTime() - publishedMs;
  if (ageMs < -10 * 60 * 1000) return { accepted: false, reason: 'future_date' };
  if (ageMs > Number(maxAgeHours) * 60 * 60 * 1000) return { accepted: false, reason: 'stale' };
  return { ...verdict, ageMs };
}

const STOP_WORDS = new Set([
  'की', 'का', 'के', 'को', 'में', 'से', 'पर', 'और', 'या', 'तथा', 'एक', 'दो', 'तीन', 'चार', 'पांच',
  'पाँच', 'यह', 'वह', 'ये', 'वे', 'ने', 'है', 'हैं', 'होंगी', 'होगा', 'होगी', 'गया', 'गई', 'गए',
  'गयी', 'लिए', 'साथ', 'बाद', 'पहले', 'आज', 'कल', 'फिर', 'भी', 'तो', 'ही', 'कर', 'किया', 'कई',
  'समेत', 'सहित', 'बीच', 'दौरान', 'जाने', 'आने', 'होने', 'चलने', 'वाली', 'वाले', 'वाला', 'वालों',
  'सभी', 'अब', 'तक', 'जो', 'कि', 'अपने', 'अपनी', 'कुछ', 'साथ', 'बजे', 'रूप', 'मामले', 'खबर',
]);

export function headlineTokens(title) {
  const t = normalizeTitle(title).toLowerCase();
  const raw = t.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const tokens = new Set();
  for (const token of raw) {
    if (token.length < 2 && !/\d/.test(token)) continue;
    if (STOP_WORDS.has(token)) continue;
    tokens.add(token);
  }
  return [...tokens].sort();
}

export function tokenSimilarity(aTokens, bTokens) {
  const a = new Set(aTokens || []);
  const b = new Set(bTokens || []);
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const tok of a) if (b.has(tok)) common += 1;
  return (2 * common) / (a.size + b.size);
}

export function isDuplicateEvent(tokens, recentEvents, nowMs = Date.now()) {
  const cutoff = nowMs - 18 * 60 * 60 * 1000;
  for (const ev of recentEvents || []) {
    const ts = Date.parse(ev.sentAt || ev.signalAt || '');
    if (!Number.isFinite(ts) || ts < cutoff) continue;
    if (ev.fingerprint && ev.fingerprint === tokens.join('|')) return true;
    if (tokenSimilarity(tokens, ev.tokens) >= 0.72) return true;
  }
  return false;
}

export function formatNewsIstTime(ms) {
  const p = getIstParts(new Date(ms));
  return `${p.dateKey} ${p.hhmm} IST`;
}

export function buildHindiNewsAlert(item, verdict = {}) {
  const headline = normalizeTitle(item.title);
  const critical = verdict.category ? verdict : classifyCritical(headline) || {};
  const categoryLabel = critical.categoryLabel || 'रूट अलर्ट';
  const meta = [];
  if (item.source) meta.push(`स्रोत: ${item.source}`);
  if (Number.isFinite(item.publishedMs)) meta.push(formatNewsIstTime(item.publishedMs));
  const lines = [`धनबाद ⇄ गोमो रूट की जरूरी खबर (${categoryLabel})।`];
  if (meta.length) lines.push(meta.join(' · '));
  if (item.link) lines.push(`पूरी खबर: ${item.link}`);
  return {
    title: `रूट अलर्ट: ${headline}`,
    body: lines.join('\n'),
    headline,
    source: item.source || '',
    url: item.link || '',
    publishedAt: item.publishedAt || null,
    category: critical.category || '',
    categoryLabel,
    severity: 'warning',
  };
}

export function buildNewsTestAlert() {
  return {
    title: 'रूट अलर्ट (टेस्ट): धनबाद ⇄ गोमो की जरूरी खबरें अब सीधे मिलेंगी',
    body: [
      'यह टेस्ट अलर्ट है।',
      'रूट से जुड़ी सिर्फ जरूरी और गंभीर खबरें (रेल हादसा, पटरी/ट्रैक क्षति, ट्रेन रद्द/डायवर्ट, मेगा ब्लॉक, बाढ़, आंदोलन आदि) हिन्दी में इसी चैट पर आएँगी।',
    ].join('\n'),
    headline: 'टेस्ट अलर्ट',
    source: '',
    url: '',
    publishedAt: null,
    category: 'test',
    categoryLabel: 'टेस्ट',
    severity: 'warning',
  };
}

export const NEWS_FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  Accept: 'application/rss+xml, application/xml;q=0.9, */*;q=0.8',
  'Accept-Language': 'hi-IN,hi;q=0.9',
};

async function fetchRss(url, { fetchImpl = globalThis.fetch, timeoutMs = 10_000, label = 'News RSS' } = {}) {
  const options = { headers: NEWS_FETCH_HEADERS };
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    options.signal = AbortSignal.timeout(timeoutMs);
  }
  const res = await fetchImpl(url, options);
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`${label} HTTP ${res.status}`);
  }
  return body;
}

export async function fetchNewsQuery(
  query,
  { fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}
) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=hi&gl=IN&ceid=IN:hi`;
  const body = await fetchRss(url, { fetchImpl, timeoutMs, label: 'Google News RSS' });
  return parseGoogleNewsRss(body);
}

export async function fetchBingNewsQuery(
  query,
  { fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}
) {
  const url = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&setlang=hi&cc=IN`;
  const body = await fetchRss(url, { fetchImpl, timeoutMs, label: 'Bing News RSS' });
  return parseBingNewsRss(body);
}

function clampPollMinutes(value, fallback = 15) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(5, Math.min(120, Math.round(n)));
}

function clampMaxAgeHours(value, fallback = 24) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(72, Math.round(n)));
}

/**
 * Polls free Hindi Google News RSS feeds for critical DHN <-> GMO alerts.
 * First successful poll seeds existing stories silently; later polls dispatch
 * only fresh, unseen, non-duplicate critical headlines.
 */
export class RouteNewsWatcher {
  constructor({
    store,
    dispatcher,
    fetchImpl = globalThis.fetch,
    logger = console,
    now = () => new Date(),
    queryDelayMs = 900,
  }) {
    this.store = store;
    this.dispatcher = dispatcher;
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.now = now;
    this.queryDelayMs = Math.max(0, Number(queryDelayMs) || 0);
    this.timer = null;
    this.initialTimer = null;
    this.running = false;
  }

  getNewsState() {
    const state = this.store.getState();
    if (!state.news || typeof state.news !== 'object') state.news = {};
    const ns = state.news;
    if (!ns.seen || typeof ns.seen !== 'object' || Array.isArray(ns.seen)) ns.seen = {};
    if (!Array.isArray(ns.recentEvents)) ns.recentEvents = [];
    if (!Array.isArray(ns.lastWarnings)) ns.lastWarnings = [];
    if (typeof ns.initialized !== 'boolean') ns.initialized = false;
    if (!Number.isFinite(Number(ns.pendingCount))) ns.pendingCount = 0;
    return ns;
  }

  getPollIntervalMinutes(settings = this.store.getSettings()) {
    return clampPollMinutes(settings.newsWatch?.pollIntervalMinutes, 15);
  }

  isEnabled(settings = this.store.getSettings()) {
    return settings.newsWatch?.enabled !== false;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this._safeTick(), 60_000);
    if (typeof this.timer.unref === 'function') this.timer.unref();
    this.initialTimer = setTimeout(() => this._safeTick(), 1500);
    if (typeof this.initialTimer.unref === 'function') this.initialTimer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.initialTimer) clearTimeout(this.initialTimer);
    this.timer = null;
    this.initialTimer = null;
  }

  _safeTick() {
    if (!this.isEnabled()) return;
    this.tick().catch((err) => {
      this.logger.error('[news] poll error:', err.message);
    });
  }

  async _fetchAll() {
    const byId = new Map();
    const errors = [];
    const stats = {
      google: { queries: 0, ok: 0, failed: 0, items: 0 },
      bing: { queries: 0, ok: 0, failed: 0, items: 0 },
    };
    let requests = 0;
    const waitTurn = async () => {
      if (requests > 0 && this.queryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.queryDelayMs));
      }
      requests += 1;
    };
    const addItems = (items, bucket) => {
      bucket.items += items.length;
      for (const item of items) {
        if (!byId.has(item.id)) byId.set(item.id, item);
      }
    };

    for (const query of NEWS_QUERIES) {
      await waitTurn();
      stats.google.queries += 1;
      try {
        const items = await fetchNewsQuery(query, { fetchImpl: this.fetchImpl });
        stats.google.ok += 1;
        addItems(items, stats.google);
      } catch (err) {
        stats.google.failed += 1;
        errors.push({ source: 'google', query, message: err.message });
      }
    }

    // Google News RSS can rate-limit shared cloud IPs (HTTP 429). Fall back to
    // free Bing News RSS so critical route alerts still work.
    if (stats.google.failed > 0) {
      for (const query of BING_FALLBACK_QUERIES) {
        await waitTurn();
        stats.bing.queries += 1;
        try {
          const items = await fetchBingNewsQuery(query, { fetchImpl: this.fetchImpl });
          stats.bing.ok += 1;
          addItems(items, stats.bing);
        } catch (err) {
          stats.bing.failed += 1;
          errors.push({ source: 'bing', query, message: err.message });
        }
      }
      if (stats.bing.ok > 0) {
        this.logger.log(
          `[news] Google RSS failed ${stats.google.failed}/${stats.google.queries}; Bing fallback ok ${stats.bing.ok}/${stats.bing.queries}`
        );
      }
    }

    const successes = stats.google.ok + stats.bing.ok;
    return { items: [...byId.values()], errors, successes, stats };
  }

  _markSeen(ns, item, now) {
    ns.seen[item.id] = now.toISOString();
  }

  _rememberEvent(ns, item, verdict, tokens, now, wasSent) {
    const nowIso = now.toISOString();
    ns.recentEvents.push({
      fingerprint: tokens.join('|'),
      tokens,
      title: item.title,
      category: verdict.category || '',
      source: item.source || '',
      publishedAt: item.publishedAt || null,
      signalAt: nowIso,
      sentAt: wasSent ? nowIso : null,
    });
  }

  _prune(ns, nowMs) {
    const seenEntries = Object.entries(ns.seen)
      .map(([id, at]) => [id, Date.parse(at) || 0])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 600);
    ns.seen = Object.fromEntries(seenEntries.map(([id, ms]) => [id, new Date(ms).toISOString()]));
    const cutoff = nowMs - 7 * 24 * 60 * 60 * 1000;
    ns.recentEvents = ns.recentEvents
      .filter((ev) => {
        const ts = Date.parse(ev.sentAt || ev.signalAt || '');
        return Number.isFinite(ts) && ts >= cutoff;
      })
      .slice(-80);
  }

  async tick({ now = this.now(), force = false } = {}) {
    const settings = this.store.getSettings();
    if (!this.isEnabled(settings)) {
      return { skipped: 'disabled', seeded: false, dispatched: [] };
    }
    if (this.running) {
      return { skipped: 'running', seeded: false, dispatched: [] };
    }
    const ns = this.getNewsState();
    const nowMs = now.getTime();
    const intervalMs = this.getPollIntervalMinutes(settings) * 60 * 1000;
    if (!force) {
      const lastAttempt = Date.parse(ns.lastAttemptAt || '');
      if (Number.isFinite(lastAttempt) && nowMs - lastAttempt >= 0 && nowMs - lastAttempt < intervalMs) {
        return { skipped: 'not_due', seeded: false, dispatched: [] };
      }
    }

    this.running = true;
    ns.lastAttemptAt = now.toISOString();
    this.store.saveState();
    try {
      const feed = await this._fetchAll();
      ns.lastSources = feed.stats;
      if (feed.successes === 0) {
        throw new Error(
          feed.errors.map((e) => `${e.source === 'bing' ? 'Bing' : 'Google'}: ${e.message}`).join('; ') ||
            'All news RSS queries failed'
        );
      }
      const maxAgeHours = clampMaxAgeHours(settings.newsWatch?.maxAgeHours, 24);
      const candidates = [];
      for (const item of feed.items) {
        if (ns.seen[item.id]) continue;
        const verdict = evaluateNewsItem(item, { now, maxAgeHours });
        if (!verdict.accepted) continue;
        candidates.push({ item, verdict });
      }
      candidates.sort((a, b) => (a.item.publishedMs || 0) - (b.item.publishedMs || 0));

      const warningSummary = feed.errors.length
        ? feed.errors.map((e) => `${e.source === 'bing' ? 'Bing' : 'Google'}: ${e.message}`).join('; ')
        : null;
      ns.lastError = null;
      ns.lastWarnings = warningSummary ? [warningSummary] : [];

      if (!ns.initialized) {
        let seededCount = 0;
        for (const { item, verdict } of candidates) {
          this._markSeen(ns, item, now);
          const tokens = headlineTokens(item.title);
          if (isDuplicateEvent(tokens, ns.recentEvents, nowMs)) continue;
          this._rememberEvent(ns, item, verdict, tokens, now, false);
          seededCount += 1;
        }
        ns.initialized = true;
        ns.seededAt = now.toISOString();
        ns.seededCount = seededCount;
        ns.pendingCount = 0;
        ns.lastSuccessAt = now.toISOString();
        this._prune(ns, nowMs);
        this.store.saveState();
        this.logger.log(`[news] initial seed complete (${seededCount} stories)`);
        return { skipped: null, seeded: true, seededCount, dispatched: [], errors: feed.errors };
      }

      // Never ping the phone at midnight/outside commute windows. Keep unseen
      // fresh stories pending (not marked seen) so they can alert when the next
      // configured travel window opens if still fresh.
      if (!isWithinTravelWindow(now, settings)) {
        ns.pendingCount = candidates.length;
        ns.initialized = true;
        ns.lastSuccessAt = now.toISOString();
        this._prune(ns, nowMs);
        this.store.saveState();
        return {
          skipped: 'outside_travel_window',
          seeded: false,
          dispatched: [],
          pendingCount: candidates.length,
          errors: feed.errors,
        };
      }

      const maxAlerts = Math.max(1, Math.min(5, Number(settings.newsWatch?.maxAlertsPerPoll || 3)));
      const dispatched = [];
      let processed = 0;
      for (const { item, verdict } of candidates) {
        if (dispatched.length >= maxAlerts) break;
        const tokens = headlineTokens(item.title);
        if (isDuplicateEvent(tokens, ns.recentEvents, nowMs)) {
          this._markSeen(ns, item, now);
          processed += 1;
          continue;
        }
        const alert = buildHindiNewsAlert(item, verdict);
        const entry = await this.dispatcher.dispatchRouteNews(alert, {
          trigger: 'critical_route_news',
          dedupeKey: `news:${item.id}`,
        });
        this._markSeen(ns, item, now);
        this._rememberEvent(ns, item, verdict, tokens, now, true);
        ns.totalAlerts = Number(ns.totalAlerts || 0) + 1;
        ns.lastAlertAt = now.toISOString();
        dispatched.push(entry);
        processed += 1;
        this.logger.log(`[news] critical route alert: ${item.title}`);
      }
      ns.pendingCount = Math.max(0, candidates.length - processed);
      ns.initialized = true;
      ns.lastSuccessAt = now.toISOString();
      this._prune(ns, nowMs);
      this.store.saveState();
      return { skipped: null, seeded: false, seededCount: 0, dispatched, errors: feed.errors };
    } catch (err) {
      ns.lastError = err.message;
      ns.lastWarnings = [];
      this.store.saveState();
      throw err;
    } finally {
      this.running = false;
    }
  }

  getStatus(now = this.now()) {
    const settings = this.store.getSettings();
    const ns = this.getNewsState();
    return {
      enabled: this.isEnabled(settings),
      pollIntervalMinutes: this.getPollIntervalMinutes(settings),
      initialized: Boolean(ns.initialized),
      inTravelWindow: isWithinTravelWindow(now, settings),
      travelWindows: getTravelWindows(settings).map((w) => `${w.start}–${w.end}`),
      pendingCount: Number(ns.pendingCount || 0),
      lastAttemptAt: ns.lastAttemptAt || null,
      lastSuccessAt: ns.lastSuccessAt || null,
      lastAlertAt: ns.lastAlertAt || null,
      lastError: ns.lastError || null,
      lastWarnings: Array.isArray(ns.lastWarnings) ? ns.lastWarnings : [],
      lastSources: ns.lastSources || null,
      totalAlerts: Number(ns.totalAlerts || 0),
      nextPollAt: (() => {
        const last = Date.parse(ns.lastAttemptAt || '');
        if (!Number.isFinite(last) || !this.isEnabled(settings)) return null;
        return new Date(Math.max(now.getTime(), last + this.getPollIntervalMinutes(settings) * 60 * 1000)).toISOString();
      })(),
    };
  }
}
