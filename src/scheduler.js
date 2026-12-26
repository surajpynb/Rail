import { getIstParts, parseTimeToMinutes } from './time.js';
import { detectScheduleChange, previousTrainHasDeparted, recommendTrain } from './recommender.js';
import { resolveEvaluationTime } from './providers.js';

function isWithinWindow(minutesOfDay, startHhmm, endHhmm) {
  const start = parseTimeToMinutes(startHhmm);
  const end = parseTimeToMinutes(endHhmm);
  if (start === null || end === null) return false;
  if (start <= end) {
    return minutesOfDay >= start && minutesOfDay <= end;
  }
  // Wraps across midnight
  return minutesOfDay >= start || minutesOfDay <= end;
}

/**
 * 24x7 IST Scheduler + Smart Real-Time Change Watcher:
 * 1. Sends the primary Hindi alert at checkTime (e.g. 05:05 morning, 13:50 return),
 *    with catch-up until the leg's watch window ends if the server was asleep late.
 * 2. During active commute watch windows, polls live status periodically (respecting
 *    free 500/mo or 1,000/mo dual-key API limits!) and stops automatically once no
 *    remaining viable train exists for that leg today.
 * 3. Sends an IMMEDIATE Hindi notification if the train he was told to board (or
 *    his usual train) changes, cancels, diverts, shifts delay >= threshold, or
 *    changes platform!
 */
export class DailyScheduler {
  constructor({ store, boardClient, dispatcher, logger = console }) {
    this.store = store;
    this.boardClient = boardClient;
    this.dispatcher = dispatcher;
    this.logger = logger;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => {
        this.logger.error('[scheduler] tick error:', err.message);
      });
    }, 30_000);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getEffectiveWatchIntervalMinutes() {
    const settings = this.store.getSettings();
    const configured = Number(settings.realtimeWatch?.watchIntervalMinutes || 20);
    const hasBoth =
      settings.provider === 'auto' &&
      Boolean(settings.apiKeys?.railcore) &&
      Boolean(settings.apiKeys?.railradar);
    // Keep single free 500/mo key safe automatically (floor at 10 min for dual key, 15 min for single key unless user runs demo).
    if (settings.provider === 'demo') return Math.max(1, configured);
    return hasBoth ? Math.max(8, Math.min(configured, 20)) : Math.max(12, configured);
  }

  async evaluateLegLive(legId, now) {
    const settings = this.store.getSettings();
    const board = await this.boardClient.getBoardForLeg(legId, { forceRefresh: true });
    const evalTime = resolveEvaluationTime(legId, { now });
    const recommendation = recommendTrain({
      legId,
      trains: settings.trains[legId] || [],
      board,
      settings,
      evalTime,
    });
    this.store.setLastChecked(legId, {
      checkedAt: new Date().toISOString(),
      provider: board.provider,
      signature: recommendation.signature,
      title: recommendation.notification.title,
    });
    return { board, recommendation };
  }

  async tick(now = new Date()) {
    if (this.running) return [];
    const settings = this.store.getSettings();
    if (!settings.schedulerEnabled) return [];

    this.running = true;
    const triggered = [];
    try {
      const ist = getIstParts(now);
      const state = this.store.getState();
      const nowMs = now.getTime();
      const watchEnabled = settings.realtimeWatch?.enabled !== false;
      const intervalMs = this.getEffectiveWatchIntervalMinutes() * 60 * 1000;
      const delayThreshold = Number(settings.realtimeWatch?.delayAlertThresholdMinutes ?? 10);

      for (const legId of ['morning', 'afternoon']) {
        const legConfig = settings.legs[legId];
        const alertKey = `${ist.dateKey}:${legId}`;
        const primaryDedupeKey = `${ist.dateKey}:${legId}:primary`;
        const primarySent = Boolean(state.lastSent?.[primaryDedupeKey]);
        const primaryMin = parseTimeToMinutes(legConfig.checkTime);
        const watchEnd = legConfig.watchEnd || (legId === 'morning' ? '07:30' : '16:45');
        // Catch up if the server was asleep/restarting at the exact check time:
        // send once any time from checkTime until the commute watch window ends.
        const primaryDue =
          primaryMin !== null &&
          !primarySent &&
          isWithinWindow(ist.minutesOfDay, legConfig.checkTime, watchEnd);

        // 1. Primary scheduled daily notification
        if (primaryDue) {
          const { recommendation } = await this.evaluateLegLive(legId, now);
          const entry = await this.dispatcher.dispatch({
            recommendation,
            trigger: 'schedule_primary',
            dedupeKey: primaryDedupeKey,
          });
          this.store.setActiveAlertSnapshot(alertKey, recommendation.trackedSnapshot);
          this.store.recordWatchPoll(legId, nowMs);
          triggered.push(entry);
          this.logger.log(`[scheduler] primary ${primaryDedupeKey}: ${entry.title}`);
          continue;
        }

        // 2. Real-time active-window change watcher (after primary alert has been sent)
        if (watchEnabled && primarySent) {
          const activeWindow = isWithinWindow(
            ist.minutesOfDay,
            legConfig.watchStart || legConfig.checkTime,
            legConfig.watchEnd || (legId === 'morning' ? '07:30' : '16:45')
          );
          if (!activeWindow) continue;

          const prevSnapshot = this.store.getActiveAlertSnapshot(alertKey);
          // Zero-waste stop: if no train was left on previous check, skip remaining polls today.
          if (prevSnapshot && prevSnapshot.status === 'none') continue;

          const lastPollMs = Number(state.lastWatchPoll?.[legId] || 0);
          if (lastPollMs > 0 && nowMs - lastPollMs < intervalMs) continue;

          const { recommendation } = await this.evaluateLegLive(legId, now);
          this.store.recordWatchPoll(legId, nowMs);

          const changeAlert = detectScheduleChange(prevSnapshot, recommendation, {
            delayThresholdMinutes: delayThreshold,
          });

          if (changeAlert) {
            const entry = await this.dispatcher.dispatch({
              recommendation,
              overrideNotification: {
                title: changeAlert.title,
                body: changeAlert.body,
              },
              overrideSeverity: changeAlert.severity,
              changeType: changeAlert.changeType,
              trigger: 'realtime_change',
              dedupeKey: null,
            });
            this.store.setActiveAlertSnapshot(alertKey, recommendation.trackedSnapshot);
            triggered.push(entry);
            this.logger.log(`[watcher] immediate change ${alertKey} (${changeAlert.changeType}): ${entry.title}`);
          } else {
            if (prevSnapshot && previousTrainHasDeparted(prevSnapshot, recommendation)) {
              // The train we recommended has left; stop watching quietly for today.
              this.store.setActiveAlertSnapshot(alertKey, {
                ...recommendation.trackedSnapshot,
                recommendedNumber: null,
                status: 'none',
                watchDone: true,
              });
            } else if (prevSnapshot && !prevSnapshot.platform && recommendation.trackedSnapshot.platform) {
              // Still update snapshot if minor non-alerted detail updated (e.g. first platform report)
              this.store.setActiveAlertSnapshot(alertKey, recommendation.trackedSnapshot);
            }
          }
          continue;
        }

        // 3. Fallback optional recheck slot (used if realtimeWatch is turned off)
        if (!watchEnabled && legConfig.recheckTime) {
          const slotMin = parseTimeToMinutes(legConfig.recheckTime);
          const recheckDedupeKey = `${ist.dateKey}:${legId}:recheck`;
          if (
            slotMin !== null &&
            !state.lastSent?.[recheckDedupeKey] &&
            ist.minutesOfDay - slotMin >= 0 &&
            ist.minutesOfDay - slotMin <= 2
          ) {
            const { recommendation } = await this.evaluateLegLive(legId, now);
            const prevPrimary = state.lastSent?.[primaryDedupeKey];
            if (
              settings.notifications.notifyOnChangeOnlyForRecheck &&
              prevPrimary &&
              prevPrimary.signature === recommendation.signature
            ) {
              state.lastSent[recheckDedupeKey] = {
                signature: recommendation.signature,
                sentAt: new Date().toISOString(),
                suppressed: true,
              };
              this.store.saveState();
              continue;
            }
            const entry = await this.dispatcher.dispatch({
              recommendation,
              trigger: 'schedule_recheck',
              dedupeKey: recheckDedupeKey,
            });
            this.store.setActiveAlertSnapshot(alertKey, recommendation.trackedSnapshot);
            triggered.push(entry);
          }
        }
      }
    } finally {
      this.running = false;
    }
    return triggered;
  }

  getScheduleSummary(now = new Date()) {
    const settings = this.store.getSettings();
    const ist = getIstParts(now);
    const items = [];
    const watchEnabled = settings.realtimeWatch?.enabled !== false;
    const watchInterval = this.getEffectiveWatchIntervalMinutes();

    for (const legId of ['morning', 'afternoon']) {
      const legConfig = settings.legs[legId];
      const mins = parseTimeToMinutes(legConfig.checkTime);
      if (mins !== null) {
        let minutesAway = mins - ist.minutesOfDay;
        let dayLabel = 'Today';
        if (minutesAway < 0) {
          minutesAway += 1440;
          dayLabel = 'Tomorrow';
        }
        items.push({
          legId,
          kind: 'primary',
          time: legConfig.checkTime,
          dayLabel,
          minutesAway,
          watchWindow: watchEnabled
            ? `${legConfig.watchStart || legConfig.checkTime}–${legConfig.watchEnd || ''}`
            : null,
          watchIntervalMinutes: watchEnabled ? watchInterval : null,
        });
      }
    }

    items.sort((a, b) => a.minutesAway - b.minutesAway);
    return {
      enabled: Boolean(settings.schedulerEnabled),
      realtimeWatchEnabled: watchEnabled,
      watchIntervalMinutes: watchInterval,
      delayAlertThresholdMinutes: Number(settings.realtimeWatch?.delayAlertThresholdMinutes ?? 10),
      istNow: ist.hhmm,
      dateKey: ist.dateKey,
      dayName: ist.dayName,
      upcoming: items,
    };
  }
}
