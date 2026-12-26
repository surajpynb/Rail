import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSettings } from '../src/config.js';
import { buildDemoBoard, resolveEvaluationTime } from '../src/providers.js';
import {
  detectScheduleChange,
  previousTrainHasDeparted,
  recommendTrain,
} from '../src/recommender.js';

function evalAt(legId, scenarioId, { dayName = 'Tue' } = {}) {
  const settings = createDefaultSettings();
  const board = buildDemoBoard(legId, settings.trains, scenarioId);
  const evalTime = {
    ...resolveEvaluationTime(legId, { scenarioId }),
    dayName,
  };
  return recommendTrain({
    legId,
    trains: settings.trains[legId],
    board,
    settings,
    evalTime,
  });
}

test('morning normal day recommends usual 63541 strictly in Hindi', () => {
  const rec = evalAt('morning', 'normal');
  assert.equal(rec.recommended.number, '63541');
  assert.equal(rec.switchedFromUsual, false);
  assert.equal(rec.severity, 'ok');
  assert.equal(rec.notification.title, '63541 आसनसोल–गोमोह मेमू पकड़ें (PF 3)');
  assert.match(rec.notification.body, /धनबाद से 06:11 बजे/);
  assert.match(rec.notification.body, /गोमोह ~06:50 बजे/);
  assert.match(rec.notification.body, /PF 3/);
  assert.doesNotMatch(rec.notification.body, /कारण:/);
  assert.doesNotMatch(rec.notification.body, /63541 अभी:/);
});

test('morning minor delay (+25m) still keeps usual 63541 in Hindi', () => {
  const rec = evalAt('morning', 'morning_minor_delay');
  assert.equal(rec.recommended.number, '63541');
  assert.equal(rec.switchedFromUsual, false);
  assert.equal(rec.severity, 'ok');
  assert.match(rec.notification.title, /लेट/);
  assert.match(rec.notification.body, /\+25 मि\. लेट/);
  assert.match(rec.notification.body, /06:36 बजे/);
  assert.match(rec.notification.body, /गोमोह ~07:15 बजे/);
});

test('morning major delay (+65m) switches from 63541 to 13305 with Hindi reason', () => {
  const rec = evalAt('morning', 'morning_major_delay');
  assert.equal(rec.recommended.number, '13305');
  assert.equal(rec.switchedFromUsual, true);
  assert.equal(rec.severity, 'switch');
  assert.equal(rec.notification.title, '63541 के बजाय 13305 पकड़ें (PF 2)');
  assert.match(rec.notification.body, /कारण:/);
  assert.match(rec.notification.body, /65 मिनट लेट/);
  assert.match(rec.notification.body, /PF 2/);
  assert.match(rec.notification.body, /63541 अभी: धनबाद से ~07:16 बजे चलेगी \(65 मि\. लेट\)/);
});

test('morning cancelled 63541 switches to 13305 and says रद्द in Hindi', () => {
  const rec = evalAt('morning', 'morning_cancelled');
  assert.equal(rec.recommended.number, '13305');
  assert.equal(rec.switchedFromUsual, true);
  assert.match(rec.notification.body, /रद्द/);
});

test('morning Saturday weekly train 18630 is skipped in favor of later 13305', () => {
  const rec = evalAt('morning', 'morning_cancelled', { dayName: 'Sat' });
  assert.equal(rec.recommended.number, '13305');
});

test('morning all early trains cancelled advises road travel instead of after-8 trains', () => {
  const rec = evalAt('morning', 'morning_both_disrupted');
  assert.equal(rec.recommended, null);
  assert.equal(rec.switchedFromUsual, true);
  assert.equal(rec.severity, 'warning');
  assert.match(rec.notification.title, /08:00 बजे से पहले कोई ट्रेन नहीं/);
  assert.match(rec.notification.body, /सड़क से जाएँ/);
  assert.match(rec.notification.body, /63541 आज रद्द है/);
  assert.doesNotMatch(`${rec.notification.title}\n${rec.notification.body}`, /13553|13319/);
  assert.equal(rec.trackedSnapshot.status, 'none');
});

test('afternoon normal day recommends usual 13504 cleanly in Hindi', () => {
  const rec = evalAt('afternoon', 'normal');
  assert.equal(rec.recommended.number, '13504');
  assert.equal(rec.switchedFromUsual, false);
  assert.equal(rec.notification.title, '13504 हटिया–बर्धमान मेमू एक्सप्रेस पकड़ें (PF 2)');
});

test('afternoon 13504 delayed +90m switches to faster 53328 in Hindi', () => {
  const rec = evalAt('afternoon', 'afternoon_major_delay');
  assert.equal(rec.recommended.number, '53328');
  assert.equal(rec.switchedFromUsual, true);
  assert.equal(rec.notification.title, '13504 के बजाय 53328 पकड़ें (PF 4)');
  assert.match(rec.notification.body, /पहले/);
  assert.match(rec.notification.body, /13504 अभी:/);
});

test('switched alert reports the usual train live location when provider supplies it', () => {
  const settings = createDefaultSettings();
  const board = buildDemoBoard('morning', settings.trains, 'morning_major_delay');
  board.trainsByNumber['63541'] = {
    ...board.trainsByNumber['63541'],
    rawStatus: 'ON_ROUTE',
    liveType: 'on-route',
    currentStationCode: 'DHN',
    departedCurrentStation: true,
  };
  const rec = recommendTrain({
    legId: 'morning',
    trains: settings.trains.morning,
    board,
    settings,
    evalTime: { ...resolveEvaluationTime('morning', { scenarioId: 'morning_major_delay' }), dayName: 'Tue' },
  });
  assert.equal(rec.switchedFromUsual, true);
  assert.match(rec.usualLocationHindi, /अभी धनबाद से आगे निकल चुकी है/);
  assert.match(rec.notification.body, /63541 अभी: अभी धनबाद से आगे निकल चुकी है/);
});

test('switched alert reports usual train not started from its origin', () => {
  const settings = createDefaultSettings();
  const board = buildDemoBoard('morning', settings.trains, 'morning_major_delay');
  board.trainsByNumber['63541'] = {
    ...board.trainsByNumber['63541'],
    rawStatus: 'NOT_STARTED',
    liveType: 'not-started',
    currentStationCode: 'ASN',
    departedCurrentStation: false,
  };
  const rec = recommendTrain({
    legId: 'morning',
    trains: settings.trains.morning,
    board,
    settings,
    evalTime: { ...resolveEvaluationTime('morning', { scenarioId: 'morning_major_delay' }), dayName: 'Tue' },
  });
  assert.match(rec.usualLocationHindi, /आसनसोल में खड़ी है, अभी नहीं चली/);
});

test('detectScheduleChange catches platform change, delay shift, and train switch immediately', () => {
  const normal = evalAt('morning', 'normal');
  const pfChange = evalAt('morning', 'morning_platform_change');
  const majorDelay = evalAt('morning', 'morning_major_delay');
  const minorDelay = evalAt('morning', 'morning_minor_delay');

  // Same snapshot -> no spam
  assert.equal(detectScheduleChange(normal.trackedSnapshot, normal), null);

  // Platform 3 -> 5
  const pfAlert = detectScheduleChange(normal.trackedSnapshot, pfChange);
  assert.equal(pfAlert.changeType, 'schedule_updated');
  assert.match(pfAlert.title, /प्लेटफ़ॉर्म बदला/);
  assert.match(pfAlert.body, /PF 3.*PF 5/);

  // Delay +25 min on same train
  const delayAlert = detectScheduleChange(normal.trackedSnapshot, minorDelay, { delayThresholdMinutes: 10 });
  assert.equal(delayAlert.changeType, 'schedule_updated');
  assert.match(delayAlert.body, /25 मि\. लेट/);

  // Train switch 63541 -> 13305
  const switchAlert = detectScheduleChange(normal.trackedSnapshot, majorDelay);
  assert.equal(switchAlert.changeType, 'train_switched');
  assert.match(switchAlert.title, /तुरंत अपडेट: अब 63541 के बजाय 13305 पकड़ें/);
});

test('morning delayed usual at 06:25 stays recommended with clear delay and never falls back to after-8 13553', () => {
  const settings = createDefaultSettings();
  settings.trains.morning = settings.trains.morning.map((t) =>
    ['13553', '13319'].includes(t.number) ? { ...t, enabled: true } : t
  );
  const board = {
    provider: 'railradar',
    isLive: true,
    trainsByNumber: {
      '63541': {
        trainNumber: '63541',
        scheduledDeparture: '06:11',
        estimatedDeparture: '06:25',
        departureDelayMinutes: 14,
        platform: '3',
        status: 'running',
        rawStatus: 'DELAYED',
      },
      '13553': {
        trainNumber: '13553',
        scheduledDeparture: '08:06',
        estimatedDeparture: '08:06',
        departureDelayMinutes: 0,
        platform: '3',
        status: 'running',
      },
    },
  };
  const rec = recommendTrain({
    legId: 'morning',
    trains: settings.trains.morning,
    board,
    settings,
    evalTime: {
      dayName: 'Tue',
      hour: 6,
      minute: 25,
      minutesOfDay: 385,
      hhmm: '06:25',
      isSimulatedClock: false,
    },
  });
  assert.equal(rec.recommended.number, '63541');
  assert.equal(rec.recommended.delayMinutes, 14);
  assert.equal(rec.switchedFromUsual, false);
  assert.match(rec.notification.title, /लेट/);
  assert.match(rec.notification.body, /धनबाद से 06:25 बजे/);
  assert.match(rec.notification.body, /\+14 मि\. लेट/);
  assert.doesNotMatch(`${rec.notification.title}\n${rec.notification.body}`, /13553|13319/);
});

test('morning delay is derived from late estimated departure when provider omits delay field', () => {
  const settings = createDefaultSettings();
  const board = {
    provider: 'railradar',
    isLive: true,
    trainsByNumber: {
      '63541': {
        trainNumber: '63541',
        scheduledDeparture: '06:11',
        estimatedDeparture: '06:25',
        departureDelayMinutes: 0,
        platform: '3',
        status: 'running',
        rawStatus: 'ON_TIME',
      },
    },
  };
  const rec = recommendTrain({
    legId: 'morning',
    trains: settings.trains.morning,
    board,
    settings,
    evalTime: {
      ...resolveEvaluationTime('morning', { scenarioId: 'normal' }),
      dayName: 'Tue',
    },
  });
  assert.equal(rec.recommended.number, '63541');
  assert.equal(rec.recommended.delayMinutes, 14);
  assert.match(rec.notification.body, /\+14 मि\. लेट/);
  assert.match(rec.notification.body, /गोमोह ~07:04 बजे/);
});

test('morning usual delayed past deadline never recommends after-8 trains and shows road warning', () => {
  const settings = createDefaultSettings();
  settings.trains.morning = settings.trains.morning.map((t) =>
    ['13553', '13319'].includes(t.number) ? { ...t, enabled: true } : t
  );
  const board = {
    provider: 'railradar',
    isLive: true,
    trainsByNumber: {
      '63541': {
        trainNumber: '63541',
        scheduledDeparture: '06:11',
        estimatedDeparture: '07:26',
        departureDelayMinutes: 75,
        platform: '3',
        status: 'running',
        rawStatus: 'DELAYED',
      },
      '13553': {
        trainNumber: '13553',
        scheduledDeparture: '08:06',
        estimatedDeparture: '08:06',
        departureDelayMinutes: 0,
        platform: '3',
        status: 'running',
      },
      '13319': {
        trainNumber: '13319',
        scheduledDeparture: '08:35',
        estimatedDeparture: '08:35',
        departureDelayMinutes: 0,
        platform: '2',
        status: 'running',
      },
    },
  };
  const rec = recommendTrain({
    legId: 'morning',
    trains: settings.trains.morning,
    board,
    settings,
    evalTime: {
      dayName: 'Tue',
      hour: 6,
      minute: 25,
      minutesOfDay: 385,
      hhmm: '06:25',
      isSimulatedClock: false,
    },
  });
  assert.equal(rec.recommended, null);
  assert.equal(rec.severity, 'warning');
  assert.match(rec.notification.title, /08:00 बजे से पहले कोई ट्रेन नहीं — सड़क से जाएँ/);
  assert.match(rec.notification.body, /75 मिनट लेट/);
  assert.match(rec.notification.body, /08:05 बजे पहुँचेगी/);
  assert.match(rec.notification.body, /सड़क से जाएँ/);
  assert.doesNotMatch(`${rec.notification.title}\n${rec.notification.body}`, /13553|13319/);
  const lateA = rec.candidates.find((c) => c.number === '13553');
  const lateB = rec.candidates.find((c) => c.number === '13319');
  assert.equal(lateA.eligible, false);
  assert.equal(lateB.eligible, false);
  assert.match(lateA.skipReason, /after 08:00 deadline/);
  assert.match(lateB.skipReason, /after 08:00 deadline/);
});

test('morning usual still before cutoff but above delay threshold keeps usual with delay reason', () => {
  const settings = createDefaultSettings();
  const board = {
    provider: 'railradar',
    isLive: true,
    trainsByNumber: {
      '63541': {
        trainNumber: '63541',
        scheduledDeparture: '06:11',
        estimatedDeparture: '07:01',
        departureDelayMinutes: 50,
        platform: '3',
        status: 'running',
        rawStatus: 'DELAYED',
      },
    },
  };
  const rec = recommendTrain({
    legId: 'morning',
    trains: settings.trains.morning,
    board,
    settings,
    evalTime: {
      dayName: 'Tue',
      hour: 6,
      minute: 0,
      minutesOfDay: 360,
      hhmm: '06:00',
      isSimulatedClock: false,
    },
  });
  assert.equal(rec.recommended.number, '63541');
  assert.equal(rec.severity, 'warning');
  assert.match(rec.notification.title, /लेट/);
  assert.match(rec.notification.body, /\+50 मि\. लेट/);
  assert.match(rec.reason, /50 मिनट लेट/);
  assert.match(rec.reason, /07:40/);
  assert.doesNotMatch(rec.reason, /(?:^|\s)0 मिनट लेट/);
});

test('previous recommended train departing stops watcher quietly; cancellation still alerts road', () => {
  const settings = createDefaultSettings();
  const normal = evalAt('morning', 'normal');
  const board = {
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
  };
  const departedRec = recommendTrain({
    legId: 'morning',
    trains: settings.trains.morning,
    board,
    settings,
    evalTime: {
      dayName: 'Tue',
      hour: 6,
      minute: 25,
      minutesOfDay: 385,
      hhmm: '06:25',
      isSimulatedClock: false,
    },
  });
  assert.equal(departedRec.recommended, null);
  assert.equal(previousTrainHasDeparted(normal.trackedSnapshot, departedRec), true);
  assert.equal(detectScheduleChange(normal.trackedSnapshot, departedRec), null);

  const disrupted = evalAt('morning', 'morning_both_disrupted');
  const noTrainAlert = detectScheduleChange(normal.trackedSnapshot, disrupted);
  assert.equal(noTrainAlert.changeType, 'no_train');
  assert.match(noTrainAlert.body, /सड़क से जाएँ/);
});
