import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSettings } from '../src/config.js';
import { buildDemoBoard, resolveEvaluationTime } from '../src/providers.js';
import { detectScheduleChange, recommendTrain } from '../src/recommender.js';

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
  assert.match(rec.notification.body, /धनबाद से 06:28 बजे/);
  assert.match(rec.notification.body, /PF 3/);
  assert.doesNotMatch(rec.notification.body, /कारण:/);
  assert.doesNotMatch(rec.notification.body, /63541 अभी:/);
});

test('morning minor delay (+25m) still keeps usual 63541 in Hindi', () => {
  const rec = evalAt('morning', 'morning_minor_delay');
  assert.equal(rec.recommended.number, '63541');
  assert.equal(rec.switchedFromUsual, false);
  assert.equal(rec.severity, 'ok');
  assert.match(rec.notification.body, /\+25 मि\. लेट/);
  assert.match(rec.notification.body, /06:53 बजे/);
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
  assert.match(rec.notification.body, /63541 अभी: धनबाद से ~07:33 बजे चलेगी \(65 मि\. लेट\)/);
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

test('morning all early trains cancelled warns to board late fallback 13553 in Hindi', () => {
  const rec = evalAt('morning', 'morning_both_disrupted');
  assert.equal(rec.recommended.number, '13553');
  assert.equal(rec.switchedFromUsual, true);
  assert.equal(rec.severity, 'warning');
  assert.match(rec.notification.body, /मिनट लेट/);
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
