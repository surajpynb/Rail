import {
  formatMinutes,
  formatMinutes12h,
  parseTimeToMinutes,
  signedMinuteDiff,
} from './time.js';
import { LEGS_META } from './trains.js';

const STATION_HINDI = {
  DHN: 'धनबाद',
  GMO: 'गोमोह',
  GOMOH: 'गोमोह',
  ASN: 'आसनसोल',
  HWH: 'हावड़ा',
  HTE: 'हटिया',
  RNC: 'राँची',
  MURI: 'मुरी',
  BWN: 'बर्धमान',
  BDC: 'बर्धमान',
  PNBE: 'पटना',
  GAYA: 'गया',
  KGP: 'खड़गपुर',
  TATA: 'टाटानगर',
  SDAH: 'सियालदह',
  NDLS: 'नई दिल्ली',
  BBS: 'भुवनेश्वर',
  PURI: 'पुरी',
  CRJ: 'चित्तरंजन',
  JSME: 'जसीडीह',
  MDP: 'मधुपुर',
  VDS: 'विद्यासागर',
};

function getStationHindiName(code) {
  const key = String(code || '').trim().toUpperCase();
  return STATION_HINDI[key] || key;
}

function getOriginHindiName(train) {
  const name = String(train?.hindiName || train?.name || '').trim();
  if (!name) return '';
  const first = name.split(/[–—-]/)[0].trim();
  return first || '';
}

function getDuration(train) {
  if (Number.isFinite(Number(train.durationMinutes)) && Number(train.durationMinutes) > 0) {
    return Number(train.durationMinutes);
  }
  const dep = parseTimeToMinutes(train.scheduledDeparture);
  const arr = parseTimeToMinutes(train.scheduledArrival);
  if (dep !== null && arr !== null) {
    let diff = arr - dep;
    if (diff <= 0) diff += 1440;
    return diff;
  }
  return 40;
}

function getHindiTrainName(train) {
  return (train?.hindiName && String(train.hindiName).trim()) || train?.name || '';
}

function buildTrainEvaluation(train, liveEntry, nowMinutes, dayName, legConfig, legId) {
  const schedDepMin = parseTimeToMinutes(train.scheduledDeparture);
  const durationMin = getDuration(train);
  const runsBySchedule = !Array.isArray(train.runningDays) || train.runningDays.includes(dayName);
  const hasLive = Boolean(liveEntry);

  const status = liveEntry?.status || (runsBySchedule ? 'scheduled' : 'not_running');
  const isUsual = train.number === legConfig?.usualTrainNumber;
  let delayMin = Number.isFinite(Number(liveEntry?.departureDelayMinutes))
    ? Math.round(Number(liveEntry.departureDelayMinutes))
    : 0;

  let estDepMin = schedDepMin;
  if (liveEntry?.estimatedDeparture) {
    const parsed = parseTimeToMinutes(liveEntry.estimatedDeparture);
    if (parsed !== null) estDepMin = parsed;
  } else if (schedDepMin !== null && delayMin !== 0) {
    estDepMin = (schedDepMin + delayMin + 1440) % 1440;
  }

  // Never hide lateness just because the provider omitted its delay field:
  // if estimated departure is later than the timetable, treat that as the delay.
  if (schedDepMin !== null && estDepMin !== null) {
    const computedDelay = signedMinuteDiff(estDepMin, schedDepMin);
    if (computedDelay > 0) delayMin = Math.max(delayMin, computedDelay);
  }
  delayMin = Math.max(0, delayMin);

  const estArrMin = estDepMin !== null ? (estDepMin + durationMin) % 1440 : null;
  const minsUntilDep = estDepMin !== null ? signedMinuteDiff(estDepMin, nowMinutes) : -999;
  // The usual train gets a 0-minute station buffer so watcher updates keep
  // showing it while it is standing at / leaving the platform instead of
  // falsely switching to an after-deadline train.
  const walkBuffer = isUsual ? 0 : Number(legConfig?.walkBufferMinutes ?? 5);

  let eligible = true;
  let skipReason = null;

  if (!train.enabled) {
    eligible = false;
    skipReason = 'Disabled in settings';
  } else if (!runsBySchedule && !hasLive) {
    eligible = false;
    skipReason = `Does not run on ${dayName}`;
  } else if (status === 'cancelled') {
    eligible = false;
    skipReason = liveEntry?.message || 'Cancelled today';
  } else if (status === 'diverted') {
    eligible = false;
    skipReason = liveEntry?.message || 'Diverted away from usual route';
  } else if (status === 'departed' || minsUntilDep < walkBuffer) {
    eligible = false;
    skipReason =
      status === 'departed' || minsUntilDep < 0
        ? 'Already departed'
        : `Leaves in ${minsUntilDep} min (less than ${walkBuffer} min buffer)`;
  }

  let arrivesOnTime = true;
  let lateByMinutes = 0;
  if (legId === 'morning' && estArrMin !== null) {
    const deadlineMin = parseTimeToMinutes(legConfig?.deadlineTime || '08:00') ?? 480;
    const bufferMin = Number(legConfig?.arrivalBufferMinutes ?? 5);
    const targetArrMin = deadlineMin - bufferMin;
    const rawDiffFromDeadline = signedMinuteDiff(estArrMin, deadlineMin);
    const rawDiffFromTarget = signedMinuteDiff(estArrMin, targetArrMin);
    arrivesOnTime = rawDiffFromTarget <= 0;
    lateByMinutes = Math.max(0, rawDiffFromDeadline);
  }

  // Morning rule: never recommend a train that cannot reach GMO by the
  // configured deadline minus arrival buffer (default 07:55 for an 08:00 shift).
  if (legId === 'morning' && estArrMin !== null && !arrivesOnTime) {
    eligible = false;
    if (!skipReason) {
      const deadlineLabel = legConfig?.deadlineTime || '08:00';
      skipReason = `Reaches GMO ~${formatMinutes(estArrMin)} (after ${deadlineLabel} deadline)`;
    }
  }

  if (eligible && legId === 'afternoon' && estDepMin !== null) {
    const earliestMin = parseTimeToMinutes(legConfig?.earliestDepartureTime || '14:00') ?? 840;
    if (signedMinuteDiff(estDepMin, earliestMin) < 0) {
      eligible = false;
      skipReason = `Departs before ${legConfig?.earliestDepartureTime || '14:00'} shift end`;
    }
  }

  if (eligible && legId === 'morning' && estDepMin !== null) {
    const earliestUseful = parseTimeToMinutes(legConfig?.earliestUsefulDeparture || '03:00') ?? 180;
    if (!isUsual && signedMinuteDiff(estDepMin, earliestUseful) < 0) {
      eligible = false;
      skipReason = `Departs earlier than ${legConfig?.earliestUsefulDeparture || '03:00'} preference`;
    }
  }

  return {
    number: train.number,
    name: train.name,
    hindiName: getHindiTrainName(train),
    type: train.type,
    rawStatus: liveEntry?.rawStatus ?? null,
    liveType: liveEntry?.liveType ?? null,
    currentStationCode: liveEntry?.currentStationCode ?? null,
    departedCurrentStation: liveEntry?.departedCurrentStation ?? null,
    scheduledDeparture: train.scheduledDeparture,
    scheduledArrival: train.scheduledArrival,
    durationMinutes: durationMin,
    estimatedDeparture: estDepMin !== null ? formatMinutes(estDepMin) : null,
    estimatedDeparture12h: estDepMin !== null ? formatMinutes12h(estDepMin) : null,
    estimatedArrival: estArrMin !== null ? formatMinutes(estArrMin) : null,
    estimatedArrival12h: estArrMin !== null ? formatMinutes12h(estArrMin) : null,
    estDepMin,
    estArrMin,
    minutesUntilDeparture: minsUntilDep,
    delayMinutes: delayMin,
    platform: liveEntry?.platform ?? train.defaultPlatform ?? null,
    platformBasis: liveEntry?.platformBasis ?? (train.defaultPlatform ? 'typical' : null),
    status,
    timingBasis: liveEntry?.timingBasis ?? 'scheduled',
    message: liveEntry?.message ?? null,
    runsToday: runsBySchedule || hasLive,
    eligible,
    skipReason,
    arrivesOnTime,
    lateByMinutes,
  };
}

function buildUsualProblemReasonHindi(usualEval, legId, legConfig) {
  const num = usualEval?.number || legConfig.usualTrainNumber;
  if (!usualEval) {
    return `${num} समय-सारणी में उपलब्ध नहीं है`;
  }
  if (usualEval.status === 'cancelled') {
    return `${num} आज रद्द है`;
  }
  if (usualEval.status === 'diverted') {
    return `${num} आज दूसरे मार्ग से चलाई जा रही है`;
  }
  if (!usualEval.runsToday) {
    return `${num} आज नहीं चलती`;
  }
  if (usualEval.status === 'departed' || usualEval.minutesUntilDeparture < 0) {
    return `${num} पहले ही छूट चुकी है`;
  }
  if (legId === 'morning' && !usualEval.arrivesOnTime) {
    const targetLabel = legConfig.deadlineTime || '08:00';
    const delayPart =
      usualEval.delayMinutes > 0 ? `${usualEval.delayMinutes} मिनट लेट है, ` : '';
    return `${num} ${delayPart}गोमोह ~${usualEval.estimatedArrival} बजे पहुँचेगी (${targetLabel} से पहले नहीं)`;
  }
  // The usual train has a 0-minute station buffer in the morning evaluator, so
  // only apply the walking buffer here for the afternoon return leg.
  const walkBuffer = legId === 'morning' ? 0 : Number(legConfig?.walkBufferMinutes ?? 5);
  if (usualEval.minutesUntilDeparture < walkBuffer) {
    return `${num} ${usualEval.minutesUntilDeparture} मिनट में छूट रही है, पकड़ना मुश्किल है`;
  }
  const maxDelay = Number(legConfig?.maxUsualDelayMinutes ?? 45);
  if (usualEval.delayMinutes > maxDelay) {
    return `${num} ${usualEval.delayMinutes} मिनट लेट है (अब ${usualEval.estimatedDeparture} बजे चलेगी)`;
  }
  return `${num} अभी उपलब्ध नहीं है`;
}

function formatPlatformText(chosen) {
  return chosen.platform ? `PF ${chosen.platform}` : 'PF अभी घोषित नहीं';
}

function formatHindiTiming(meta, chosen) {
  const pfPart = formatPlatformText(chosen);
  const delayPart =
    chosen.delayMinutes > 0 ? ` (+${chosen.delayMinutes} मि. लेट)` : '';
  return `${meta.fromHindi} से ${chosen.estimatedDeparture} बजे${delayPart} · ${pfPart} · ${meta.toHindi} ~${chosen.estimatedArrival} बजे`;
}

function platformTitleSuffix(chosen) {
  return chosen?.platform ? ` (PF ${chosen.platform})` : '';
}

function formatUsualLocationHindi(usualEval, meta) {
  if (!usualEval) return 'समय-सारणी में उपलब्ध नहीं है';
  if (usualEval.status === 'cancelled') return 'आज रद्द है';
  if (usualEval.status === 'diverted') return 'आज दूसरे मार्ग से चलाई जा रही है';
  if (!usualEval.runsToday) return 'आज नहीं चलती';

  const delayPart = usualEval.delayMinutes > 0 ? ` (${usualEval.delayMinutes} मि. लेट)` : '';
  const liveType = String(usualEval.liveType || '').toLowerCase();
  const rawStatus = String(usualEval.rawStatus || '').toUpperCase();
  const notStarted =
    liveType === 'not-started' ||
    liveType === 'not_started' ||
    rawStatus === 'NOT_STARTED';
  const stationCode = String(usualEval.currentStationCode || '').trim().toUpperCase();
  const station = stationCode ? getStationHindiName(stationCode) : '';

  if (station) {
    if (notStarted) {
      return `${station} में खड़ी है, अभी नहीं चली${delayPart}`;
    }
    if (usualEval.departedCurrentStation) {
      return `अभी ${station} से आगे निकल चुकी है${delayPart}`;
    }
    return `अभी ${station} स्टेशन पर है${delayPart}`;
  }

  if (notStarted) {
    const origin = getOriginHindiName(usualEval);
    return origin ? `${origin} से अभी नहीं चली है${delayPart}` : `अभी नहीं चली है${delayPart}`;
  }
  if (usualEval.status === 'departed' || usualEval.minutesUntilDeparture < 0) {
    return `${meta.fromHindi} से निकल चुकी है${delayPart}`;
  }
  if (liveType === 'at-station' || liveType === 'at_station') {
    return `${meta.fromHindi} स्टेशन पर है${delayPart}`;
  }
  if (liveType === 'upcoming') {
    return `रास्ते में है, ${meta.fromHindi} ~${usualEval.estimatedDeparture} बजे${delayPart}`;
  }
  if (liveType === 'running' || liveType === 'on_route' || liveType === 'on-route') {
    return `रास्ते में है, ${meta.fromHindi} ~${usualEval.estimatedDeparture} बजे${delayPart}`;
  }
  if (liveType === 'scheduled') {
    return `${meta.fromHindi} से ${usualEval.estimatedDeparture} बजे चलेगी${delayPart}`;
  }
  if (usualEval.delayMinutes > 0) {
    return `${meta.fromHindi} से ~${usualEval.estimatedDeparture} बजे चलेगी${delayPart}`;
  }
  return `${meta.fromHindi} से ${usualEval.estimatedDeparture} बजे चलेगी`;
}

function formatHindiNotification({
  meta,
  legId,
  deadlineTime,
  chosen,
  usualNumber,
  usualLocationHindi,
  switchedFromUsual,
  severity,
  reason,
}) {
  const usualLine =
    switchedFromUsual &&
    usualNumber &&
    usualLocationHindi &&
    !String(reason || '').includes(usualLocationHindi)
      ? `\n${usualNumber} अभी: ${usualLocationHindi}।`
      : '';

  if (!chosen) {
    const deadlineLabel = deadlineTime || '08:00';
    return {
      title:
        legId === 'morning'
          ? `${deadlineLabel} बजे से पहले कोई ट्रेन नहीं — सड़क से जाएँ`
          : `कोई ट्रेन उपलब्ध नहीं (${meta.fromHindi} → ${meta.toHindi})`,
      body: `${reason || `${meta.fromHindi} → ${meta.toHindi} के लिए लाइव स्थिति देखें।`}${usualLine}`,
    };
  }

  const timing = formatHindiTiming(meta, chosen);
  const pfSuffix = platformTitleSuffix(chosen);

  if (!switchedFromUsual && severity === 'ok') {
    // Normal day: which train, platform, and when. Keep delays obvious in the title too.
    const lateTag = chosen.delayMinutes > 0 ? 'लेट, ' : '';
    const titleSuffix = chosen.platform
      ? ` (${lateTag}PF ${chosen.platform})`
      : chosen.delayMinutes > 0
        ? ' (लेट)'
        : '';
    return {
      title: `${chosen.number} ${chosen.hindiName} पकड़ें${titleSuffix}`,
      body: timing,
    };
  }

  if (switchedFromUsual) {
    return {
      title: `${usualNumber} के बजाय ${chosen.number} पकड़ें${pfSuffix}`,
      body: `${chosen.hindiName} · ${timing}।\nकारण: ${reason}।${usualLine}`,
    };
  }

  return {
    title: `${chosen.number} ${chosen.hindiName} पकड़ें (लेट${chosen.platform ? `, PF ${chosen.platform}` : ''})`,
    body: `${timing}। सूचना: ${reason}।`,
  };
}

/**
 * Evaluate all trains on a leg and produce both the detailed board view AND
 * the Hindi-only notification message requested by the user.
 */
export function recommendTrain({ legId, trains, board, settings, evalTime }) {
  const meta = LEGS_META[legId];
  const legConfig = settings.legs[legId];
  const usualNumber = String(legConfig.usualTrainNumber || '').trim();
  const nowMinutes = evalTime.minutesOfDay;
  const dayName = evalTime.dayName;

  const evaluations = (trains || []).map((t) =>
    buildTrainEvaluation(
      t,
      board?.trainsByNumber?.[t.number] || null,
      nowMinutes,
      dayName,
      legConfig,
      legId
    )
  );

  const sortedEvaluations = [...evaluations].sort((a, b) => {
    const aMin = a.estDepMin ?? parseTimeToMinutes(a.scheduledDeparture) ?? 0;
    const bMin = b.estDepMin ?? parseTimeToMinutes(b.scheduledDeparture) ?? 0;
    return signedMinuteDiff(aMin, bMin);
  });

  const usualEval = evaluations.find((e) => e.number === usualNumber) || null;
  const maxDelay = Number(legConfig.maxUsualDelayMinutes ?? (legId === 'morning' ? 45 : 60));

  let chosen = null;
  let switchedFromUsual = false;
  let severity = 'ok'; // 'ok' | 'switch' | 'warning'
  let reason = null;

  const eligible = evaluations.filter((e) => e.eligible);

  if (legId === 'morning') {
    const deadlineLabel = legConfig.deadlineTime || '08:00';
    const usualIsGood =
      Boolean(usualEval?.eligible) &&
      usualEval.arrivesOnTime &&
      usualEval.delayMinutes <= maxDelay;

    if (usualIsGood) {
      chosen = usualEval;
      severity = 'ok';
    } else {
      const onTimeAlts = eligible.filter((e) => e.number !== usualNumber && e.arrivesOnTime);
      const usualProblem = buildUsualProblemReasonHindi(usualEval, legId, legConfig);
      if (onTimeAlts.length > 0) {
        onTimeAlts.sort((a, b) => {
          const depDiff = signedMinuteDiff(b.estDepMin, a.estDepMin);
          if (depDiff !== 0) return depDiff;
          return a.durationMinutes - b.durationMinutes;
        });
        chosen = onTimeAlts[0];
        switchedFromUsual = true;
        severity = 'switch';
        reason = usualProblem;
      } else if (usualEval?.eligible) {
        // Still reaches GMO before the cutoff; only the delay alert threshold
        // was crossed. Keep recommending it and show the delay clearly.
        chosen = usualEval;
        severity = 'warning';
        reason =
          chosen.delayMinutes > 0
            ? `${chosen.number} ${chosen.delayMinutes} मिनट लेट है, फिर भी गोमोह ~${chosen.estimatedArrival} बजे (${deadlineLabel} से पहले) पहुँच जाएगी`
            : `${usualProblem} — ${chosen.number} गोमोह ~${chosen.estimatedArrival} बजे पहुँचेगी`;
      } else {
        // No train can reach GMO before the deadline. Never fall back to a
        // post-deadline train; clearly advise road travel instead.
        severity = 'warning';
        switchedFromUsual = true;
        reason = `${usualProblem}। ${deadlineLabel} बजे से पहले गोमोह पहुँचने वाली कोई ट्रेन नहीं है — सड़क से जाएँ।`;
      }
    }
  } else {
    const earliestArrAlts = [...eligible].sort((a, b) =>
      signedMinuteDiff(a.estArrMin, b.estArrMin)
    );
    const bestOverall = earliestArrAlts[0] || null;
    const usualBeatsOrMatches =
      usualEval?.eligible &&
      bestOverall &&
      signedMinuteDiff(usualEval.estArrMin, bestOverall.estArrMin) <= 0;

    if (
      usualEval?.eligible &&
      usualEval.delayMinutes <= maxDelay &&
      usualBeatsOrMatches
    ) {
      chosen = usualEval;
      severity = 'ok';
    } else if (bestOverall && bestOverall.number !== usualNumber) {
      chosen = bestOverall;
      switchedFromUsual = true;
      severity = 'switch';
      if (usualEval?.eligible && signedMinuteDiff(bestOverall.estArrMin, usualEval.estArrMin) < 0) {
        const savedMin = Math.abs(signedMinuteDiff(bestOverall.estArrMin, usualEval.estArrMin));
        reason = `${usualEval.number} ${usualEval.delayMinutes} मिनट लेट है (धनबाद ~${usualEval.estimatedArrival} बजे); ${chosen.number} ${savedMin} मिनट पहले (~${chosen.estimatedArrival} बजे) पहुँचेगी`;
      } else {
        reason = buildUsualProblemReasonHindi(usualEval, legId, legConfig);
      }
    } else if (usualEval?.eligible) {
      chosen = usualEval;
      severity = usualEval.delayMinutes > maxDelay ? 'warning' : 'ok';
      if (usualEval.delayMinutes > maxDelay) {
        reason = `${usualEval.number} ${usualEval.delayMinutes} मिनट लेट है, फिर भी यही सबसे जल्दी घर पहुँचाएगी`;
      }
    } else {
      severity = 'warning';
      switchedFromUsual = true;
      reason = `${buildUsualProblemReasonHindi(usualEval, legId, legConfig)} और आज वापसी की कोई अन्य ट्रेन बाकी नहीं है`;
    }
  }

  const usualLocationHindi = usualEval ? formatUsualLocationHindi(usualEval, meta) : null;
  const notification = formatHindiNotification({
    meta,
    legId,
    deadlineTime: legConfig.deadlineTime,
    chosen,
    usualNumber,
    usualLocationHindi,
    switchedFromUsual,
    severity,
    reason,
  });

  const annotatedTrains = sortedEvaluations.map((e) => ({
    ...e,
    isUsual: e.number === usualNumber,
    isRecommended: chosen?.number === e.number,
  }));

  const signature = chosen
    ? `${legId}:${chosen.number}:${switchedFromUsual ? 'SW' : 'OK'}:${chosen.estimatedDeparture}:${chosen.platform || ''}:${chosen.status}`
    : `${legId}:NONE:${severity}`;

  // Compact snapshot stored by the real-time watcher to detect schedule/platform/delay changes immediately.
  const trackedSnapshot = {
    recommendedNumber: chosen?.number || null,
    recommendedName: chosen?.hindiName || null,
    estimatedDeparture: chosen?.estimatedDeparture || null,
    estimatedArrival: chosen?.estimatedArrival || null,
    delayMinutes: chosen?.delayMinutes ?? 0,
    platform: chosen?.platform || null,
    status: chosen?.status || 'none',
    switchedFromUsual,
    severity,
    signature,
    usualStatus: usualEval?.status || 'unknown',
    usualDelayMinutes: usualEval?.delayMinutes ?? 0,
    usualPlatform: usualEval?.platform || null,
    usualLocationHindi: usualLocationHindi || null,
  };

  return {
    legId,
    meta,
    evalTime,
    provider: board?.provider || 'demo',
    scenarioId: board?.scenarioId || null,
    isLive: Boolean(board?.isLive),
    fromCache: Boolean(board?.fromCache),
    fallbackReason: board?.fallbackReason || null,
    fetchedAt: board?.fetchedAt || new Date().toISOString(),
    usualTrainNumber: usualNumber,
    usualLocationHindi,
    switchedFromUsual,
    severity,
    reason,
    recommended: chosen,
    notification,
    whatsappText: formatWhatsAppText(notification),
    signature,
    trackedSnapshot,
    candidates: annotatedTrains,
  };
}

/**
 * True when the train we previously told the user to board has already left
 * (either reported departed by the provider or past its expected departure).
 * In that case the user has boarded and the watcher should stop quietly
 * instead of pushing a misleading "no train / switch" alert after departure.
 */
export function previousTrainHasDeparted(previousSnapshot, recommendation) {
  const prevNum = previousSnapshot?.recommendedNumber;
  if (!prevNum || !recommendation) return false;
  const prev = (recommendation.candidates || []).find((c) => c.number === prevNum);
  if (!prev) return false;
  if (prev.status === 'departed') return true;
  if (prev.skipReason !== 'Already departed') return false;

  const prevEst = parseTimeToMinutes(previousSnapshot.estimatedDeparture);
  const now = recommendation.evalTime?.minutesOfDay;
  if (prevEst === null || !Number.isFinite(now)) return true;
  return signedMinuteDiff(now, prevEst) >= 0;
}

/**
 * Compare a previously sent snapshot against the latest live evaluation and
 * return a crisp Hindi immediate-change alert if anything meaningful changed:
 * - Recommended train switched (e.g. cancellation, major delay, faster train)
 * - Delay on the train we told him to board changed by >= delayThresholdMinutes
 * - Platform changed on the train we told him to board
 * - Train we told him to board got cancelled or diverted
 */
export function detectScheduleChange(previousSnapshot, recommendation, { delayThresholdMinutes = 10 } = {}) {
  if (!previousSnapshot) return null;
  if (previousTrainHasDeparted(previousSnapshot, recommendation)) return null;

  const curr = recommendation.trackedSnapshot;
  const meta = recommendation.meta;
  const chosen = recommendation.recommended;

  // 1. Recommended train itself changed (most important!)
  if (previousSnapshot.recommendedNumber !== curr.recommendedNumber) {
    const prevNum = previousSnapshot.recommendedNumber || recommendation.usualTrainNumber;
    if (!chosen) {
      const usualLine =
        recommendation.switchedFromUsual &&
        recommendation.usualTrainNumber &&
        recommendation.usualLocationHindi &&
        !String(recommendation.reason || '').includes(recommendation.usualLocationHindi)
          ? `\n${recommendation.usualTrainNumber} अभी: ${recommendation.usualLocationHindi}।`
          : '';
      return {
        changeType: 'no_train',
        severity: 'warning',
        title: `तुरंत अपडेट: ${prevNum} अब उपलब्ध नहीं`,
        body: `${recommendation.reason || `${meta.fromHindi} → ${meta.toHindi} के लिए लाइव स्थिति देखें।`}${usualLine}`,
      };
    }
    const timing = formatHindiTiming(meta, chosen);
    const reasonText =
      recommendation.reason ||
      (previousSnapshot.recommendedNumber
        ? `${previousSnapshot.recommendedNumber} के समय या स्थिति में बदलाव हुआ है`
        : 'ताज़ा लाइव स्थिति के अनुसार');
    const usualLine =
      recommendation.switchedFromUsual &&
      recommendation.usualTrainNumber &&
      recommendation.usualLocationHindi &&
      !String(reasonText).includes(recommendation.usualLocationHindi)
        ? `\n${recommendation.usualTrainNumber} अभी: ${recommendation.usualLocationHindi}।`
        : '';
    return {
      changeType: 'train_switched',
      severity: 'switch',
      title: `तुरंत अपडेट: अब ${prevNum} के बजाय ${chosen.number} पकड़ें${platformTitleSuffix(chosen)}`,
      body: `${chosen.hindiName} · ${timing}।\nकारण: ${reasonText}।${usualLine}`,
    };
  }

  // Same recommended train — inspect delay, platform, status shifts
  if (!chosen) return null;

  const changes = [];
  let severity = recommendation.severity === 'ok' ? 'switch' : recommendation.severity;

  if (previousSnapshot.status !== curr.status && (curr.status === 'cancelled' || curr.status === 'diverted')) {
    changes.push(curr.status === 'cancelled' ? 'यह ट्रेन रद्द हो गई है' : 'यह ट्रेन दूसरे मार्ग से जा रही है');
    severity = 'warning';
  }

  const delayDiff = curr.delayMinutes - (previousSnapshot.delayMinutes ?? 0);
  if (Math.abs(delayDiff) >= delayThresholdMinutes) {
    if (curr.delayMinutes === 0) {
      changes.push(`अब समय पर चल रही है (पहले ${previousSnapshot.delayMinutes} मि. लेट थी)`);
    } else if (delayDiff > 0) {
      changes.push(`अब ${curr.delayMinutes} मि. लेट है (पहले ${previousSnapshot.estimatedDeparture} बजे थी, अब ${chosen.estimatedDeparture} बजे चलेगी)`);
    } else {
      changes.push(`अब देरी कम होकर ${curr.delayMinutes} मि. हो गई (अब ${chosen.estimatedDeparture} बजे चलेगी)`);
    }
  }

  const prevPf = previousSnapshot.platform || null;
  const currPf = curr.platform || null;
  if (prevPf && currPf && prevPf !== currPf) {
    changes.push(`प्लेटफ़ॉर्म PF ${prevPf} से बदलकर PF ${currPf} हो गया`);
  }

  if (changes.length === 0) return null;

  const timing = formatHindiTiming(meta, chosen);
  const headlinePrefix =
    changes.length === 1 && prevPf && currPf && prevPf !== currPf
      ? `प्लेटफ़ॉर्म बदला: ${chosen.number} अब PF ${currPf} पर`
      : `समय बदला: ${chosen.number} अपडेट`;

  return {
    changeType: 'schedule_updated',
    severity,
    title: headlinePrefix,
    body: `${chosen.hindiName} · ${timing}। बदलाव: ${changes.join('; ')}।`,
  };
}

export function formatWhatsAppText(notification) {
  return `*${notification.title}*\n${notification.body}`;
}
