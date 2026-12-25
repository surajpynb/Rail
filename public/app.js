const state = {
  dashboard: null,
  activeLeg: pickDefaultLeg(),
  scenarioId: null,
  editableTrains: null,
  editableRecipients: [],
  swRegistration: null,
  eventSource: null,
};

function pickDefaultLeg() {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hour12: false,
  });
  const hour = Number(formatter.format(new Date())) % 24;
  return hour >= 8 && hour < 21 ? 'afternoon' : 'morning';
}

function el(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast({ title, body, severity = 'ok' }) {
  const stack = el('toastStack');
  const node = document.createElement('div');
  node.className = `toast sev-${severity}`;
  node.innerHTML = `<div class="toast-title">${escapeHtml(title)}</div><div class="toast-body">${escapeHtml(body)}</div>`;
  stack.prepend(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transition = 'opacity 0.25s ease';
    setTimeout(() => node.remove(), 260);
  }, 7000);
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    state.swRegistration = await navigator.serviceWorker.register('/sw.js');
  } catch {
    // Non-fatal
  }
}

function updatePermissionButton() {
  const btn = el('permBtn');
  if (!('Notification' in window)) {
    btn.textContent = 'Notifications Unsupported';
    btn.disabled = true;
    return;
  }
  const perm = Notification.permission;
  if (perm === 'granted') {
    btn.textContent = 'Browser Alerts On';
    btn.classList.remove('btn-secondary');
    btn.classList.add('btn-ghost');
  } else if (perm === 'denied') {
    btn.textContent = 'Alerts Blocked';
  } else {
    btn.textContent = 'Enable Alerts';
  }
}

async function ensureNotificationPermission() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'default') {
    try {
      const result = await Notification.requestPermission();
      updatePermissionButton();
      return result;
    } catch {
      return 'denied';
    }
  }
  updatePermissionButton();
  return Notification.permission;
}

async function showBrowserNotification(entry) {
  showToast({
    title: entry.title,
    body: entry.body,
    severity: entry.severity || 'ok',
  });

  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const options = {
    body: entry.body,
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: `rail-${entry.legId || 'alert'}`,
    renotify: true,
    requireInteraction: entry.severity !== 'ok',
  };

  try {
    if (state.swRegistration?.showNotification) {
      await state.swRegistration.showNotification(entry.title, options);
      return;
    }
    const ready = await navigator.serviceWorker?.ready;
    if (ready?.showNotification) {
      await ready.showNotification(entry.title, options);
      return;
    }
  } catch {
    // Fallback below
  }

  try {
    new Notification(entry.title, options);
  } catch {
    // Toast already displayed
  }
}

function connectSse() {
  if (state.eventSource) state.eventSource.close();
  const indicator = el('sseStatus');
  const label = el('sseStatusText');
  const es = new EventSource('/api/events');
  state.eventSource = es;

  es.addEventListener('connected', () => {
    indicator.classList.add('connected');
    label.textContent = '24×7 live stream on';
  });

  es.addEventListener('notification', (event) => {
    try {
      showBrowserNotification(JSON.parse(event.data));
    } catch {
      // Ignore
    }
  });

  es.addEventListener('history_updated', () => {
    fetchDashboard({ silent: true });
  });

  es.onerror = () => {
    indicator.classList.remove('connected');
    label.textContent = 'Reconnecting…';
  };
}

async function fetchDashboard({ forceRefresh = false, silent = false } = {}) {
  const params = new URLSearchParams();
  if (state.scenarioId) params.set('scenario', state.scenarioId);
  if (forceRefresh) params.set('refresh', '1');

  try {
    const res = await fetch(`/api/dashboard?${params.toString()}`);
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Request failed (${res.status})`);
    }
    state.dashboard = await res.json();
    render();
  } catch (err) {
    if (!silent) {
      showToast({ title: 'ट्रेन स्थिति लोड नहीं हो सकी', body: err.message, severity: 'warning' });
    }
  }
}

function renderClock() {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  el('clockBadge').textContent = `${formatter.format(new Date())} IST`;
}

function render() {
  const data = state.dashboard;
  if (!data) return;

  const legData = data.legs[state.activeLeg];
  const meta = legData.meta;

  const provBadge = el('providerBadge');
  if (state.scenarioId) {
    provBadge.textContent = 'SIMULATION';
    provBadge.className = 'chip chip-demo';
  } else if (legData.isLive) {
    provBadge.textContent = `LIVE · ${legData.provider.toUpperCase()}`;
    provBadge.className = 'chip chip-live';
  } else {
    provBadge.textContent = 'DEMO';
    provBadge.className = 'chip chip-demo';
  }

  const bp = data.apiUsage.byProvider || {};
  const quotaTip = `RailCore: ${bp.railcore || 0} | RailRadar: ${bp.railradar || 0}`;
  el('quotaBadge').textContent = `${data.apiUsage.count} / ${data.apiUsage.monthlyLimit} API`;
  el('quotaBadge').title = quotaTip;

  const fb = el('fallbackBanner');
  if (legData.fallbackReason && !state.scenarioId) {
    fb.textContent = legData.fallbackReason;
    fb.classList.remove('hidden');
  } else {
    fb.classList.add('hidden');
  }

  document.querySelectorAll('.leg-tab').forEach((btn) => {
    const active = btn.dataset.leg === state.activeLeg;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  const hero = el('heroCard');
  hero.className = `hero-card hero-${legData.severity}`;
  const pill = el('heroPill');
  if (legData.severity === 'ok') {
    pill.textContent = 'रोज़ की ट्रेन';
    pill.className = 'state-pill pill-ok';
  } else if (legData.severity === 'switch') {
    pill.textContent = 'ट्रेन बदलें';
    pill.className = 'state-pill pill-switch';
  } else {
    pill.textContent = 'जरूरी अलर्ट';
    pill.className = 'state-pill pill-warning';
  }

  const clockLabel = legData.evalTime.isSimulatedClock
    ? `Simulated ${legData.evalTime.hhmm} IST`
    : `Checked ${legData.evalTime.hhmm} IST (${legData.evalTime.dayName})`;
  el('heroEvalMeta').textContent = legData.fromCache ? `${clockLabel} · cached` : clockLabel;

  el('heroTitle').textContent = legData.notification.title;
  const bodyWithoutReason = legData.reason
    ? legData.notification.body.replace(/।\s*(कारण|सूचना):[^\n]*/g, '')
    : legData.notification.body;
  el('heroBody').textContent = bodyWithoutReason;

  const reasonBox = el('reasonCallout');
  if (legData.reason) {
    el('reasonText').textContent = legData.reason;
    reasonBox.classList.remove('hidden');
  } else {
    reasonBox.classList.add('hidden');
  }

  el('metricFromLabel').textContent = `${meta.fromHindi} से`;
  el('metricToLabel').textContent = `${meta.toHindi} पहुँच`;
  const rec = legData.recommended;
  el('metricDep').textContent = rec ? rec.estimatedDeparture : '--:--';
  el('metricPlatform').textContent = rec?.platform ? `PF ${rec.platform}` : 'TBD';
  el('metricArr').textContent = rec ? `~${rec.estimatedArrival}` : '--:--';
  if (!rec) {
    el('metricDelay').textContent = 'कोई नहीं';
  } else if (rec.delayMinutes > 0) {
    el('metricDelay').textContent = `+${rec.delayMinutes} मि. लेट`;
  } else {
    el('metricDelay').textContent = 'समय पर';
  }

  el('waPreviewText').textContent = legData.whatsappText;

  const scList = el('scenarioList');
  scList.innerHTML = '';
  for (const s of data.scenarios) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `scenario-chip${state.scenarioId === s.id ? ' active' : ''}`;
    btn.textContent = s.label;
    btn.title = s.description;
    btn.addEventListener('click', () => {
      state.scenarioId = s.id;
      if (s.suggestedLeg && s.suggestedLeg !== state.activeLeg) {
        state.activeLeg = s.suggestedLeg;
      }
      fetchDashboard();
    });
    scList.appendChild(btn);
  }
  el('clearScenarioBtn').classList.toggle('hidden', !state.scenarioId);

  el('boardTitle').textContent = `Candidate Trains · ${meta.shortLabel}`;
  el('usualTag').textContent = `Usual: ${legData.usualTrainNumber}`;
  el('boardBody').innerHTML = legData.candidates
    .map((t) => {
      const rowClasses = [];
      if (t.isRecommended) rowClasses.push('row-recommended');
      if (t.status === 'cancelled') rowClasses.push('row-cancelled');

      const tags = [];
      if (t.isRecommended) tags.push('<span class="mini-tag tag-rec">Board</span>');
      if (t.isUsual) tags.push('<span class="mini-tag tag-usual">Usual</span>');
      if (t.status === 'cancelled') tags.push('<span class="mini-tag tag-cancel">रद्द</span>');
      else if (t.delayMinutes > 0) tags.push(`<span class="mini-tag tag-late">+${t.delayMinutes}m</span>`);

      const statusText =
        t.status === 'cancelled'
          ? 'Cancelled'
          : t.status === 'departed'
            ? 'Departed'
            : !t.eligible
              ? 'Skipped'
              : t.delayMinutes > 0
                ? 'Delayed'
                : 'On time';

      const estText =
        t.status === 'cancelled'
          ? '—'
          : `<span class="mono">${escapeHtml(t.estimatedDeparture)} → ~${escapeHtml(t.estimatedArrival)}</span>`;

      return `
        <tr class="${rowClasses.join(' ')}">
          <td>
            <div class="train-cell-top">
              <span class="train-num mono">${escapeHtml(t.number)}</span>
              ${tags.join('')}
            </div>
            <div class="train-name">${escapeHtml(t.hindiName || t.name)}</div>
          </td>
          <td class="mono">${escapeHtml(t.scheduledDeparture)} → ${escapeHtml(t.scheduledArrival)}</td>
          <td>${estText}</td>
          <td class="mono">${t.status === 'cancelled' ? '—' : t.delayMinutes > 0 ? `+${t.delayMinutes} min` : '0 min'}</td>
          <td class="mono">${t.platform ? `PF ${escapeHtml(t.platform)}` : '—'}</td>
          <td>
            <div>${escapeHtml(statusText)}</div>
            ${t.skipReason ? `<div class="skip-note">${escapeHtml(t.skipReason)}</div>` : ''}
          </td>
        </tr>
      `;
    })
    .join('');

  const schedBadge = el('schedulerBadge');
  schedBadge.textContent = data.schedule.enabled
    ? data.schedule.realtimeWatchEnabled
      ? `Live Watch · ${data.schedule.watchIntervalMinutes}m`
      : 'Scheduled'
    : 'Paused';
  schedBadge.className = data.schedule.enabled ? 'chip chip-ok' : 'chip';

  el('scheduleList').innerHTML = data.schedule.upcoming
    .map((item) => {
      const legLabel = item.legId === 'morning' ? 'सुबह · DHN → GMO' : 'वापसी · GMO → DHN';
      const hrs = Math.floor(item.minutesAway / 60);
      const mins = item.minutesAway % 60;
      const eta = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
      const watchNote = item.watchWindow
        ? ` · Live watch ${item.watchWindow} (every ${item.watchIntervalMinutes}m)`
        : '';
      return `
        <li class="schedule-item">
          <div>
            <div><strong>${escapeHtml(legLabel)}</strong> · Primary Hindi Alert</div>
            <div class="schedule-sub">${escapeHtml(item.dayLabel)} · in ${eta}${escapeHtml(watchNote)}</div>
          </div>
          <div class="schedule-time mono">${escapeHtml(item.time)}</div>
        </li>
      `;
    })
    .join('');

  const hist = data.history || [];
  el('historyCount').textContent = String(hist.length);
  if (hist.length === 0) {
    el('historyList').innerHTML =
      '<li class="empty-state">अभी तक कोई अलर्ट नहीं भेजा गया। ऊपर बटन दबाकर टेस्ट करें।</li>';
  } else {
    el('historyList').innerHTML = hist
      .slice(0, 10)
      .map((entry) => {
        const dt = new Date(entry.sentAt);
        const timeStr = new Intl.DateTimeFormat('en-IN', {
          timeZone: 'Asia/Kolkata',
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        }).format(dt);
        const browserMark = entry.delivery?.browser?.sent ? 'Browser ✓' : 'Browser off';
        const wa = entry.delivery?.whatsapp;
        let waStatus = 'WhatsApp off';
        if (wa?.mode && wa.mode !== 'disabled') {
          waStatus = wa.sent
            ? `WhatsApp ✓ (${wa.sentCount}/${wa.totalCount})`
            : `WhatsApp err (${wa.reason || 'failed'})`;
        }
        const tg = entry.delivery?.telegram;
        const tgStatus = tg?.mode === 'telegram'
          ? (tg.sent ? `Telegram ✓ (${tg.sentCount}/${tg.totalCount})` : `Telegram err (${tg.reason || 'failed'})`)
          : '';
        const channelMeta = [timeStr, entry.trigger, browserMark, waStatus, tgStatus].filter(Boolean).join(' · ');
        const sourceLink = entry.sourceUrl
          ? `<div class="history-meta"><a href="${escapeHtml(entry.sourceUrl)}" target="_blank" rel="noopener noreferrer">पूरी खबर पढ़ें</a></div>`
          : '';
        return `
          <li class="history-item sev-${escapeHtml(entry.severity || 'ok')}">
            <div class="history-head"><span>${escapeHtml(entry.title)}</span></div>
            <div>${escapeHtml(entry.body)}</div>
            ${sourceLink}
            <div class="history-meta">${escapeHtml(channelMeta)}</div>
          </li>
        `;
      })
      .join('');
  }
}

async function sendTestNotification() {
  const btn = el('sendNotifBtn');
  btn.disabled = true;
  try {
    await ensureNotificationPermission();
    const res = await fetch('/api/notify/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ legId: state.activeLeg, scenarioId: state.scenarioId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to send notification');
    if (!el('sseStatus').classList.contains('connected') && data.entry) {
      await showBrowserNotification(data.entry);
    }
    await fetchDashboard({ silent: true });
  } catch (err) {
    showToast({ title: 'Notification error', body: err.message, severity: 'warning' });
  } finally {
    btn.disabled = false;
  }
}

async function simulateLiveChange() {
  const btn = el('simChangeBtn');
  btn.disabled = true;
  try {
    await ensureNotificationPermission();
    const isAfternoon = state.activeLeg === 'afternoon';
    const res = await fetch('/api/notify/simulate-change', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        legId: state.activeLeg,
        beforeScenario: 'normal',
        afterScenario: isAfternoon ? 'afternoon_major_delay' : 'morning_platform_change',
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to simulate live change');
    if (!el('sseStatus').classList.contains('connected') && data.entry) {
      await showBrowserNotification(data.entry);
    }
    await fetchDashboard({ silent: true });
  } catch (err) {
    showToast({ title: 'Simulation error', body: err.message, severity: 'warning' });
  } finally {
    btn.disabled = false;
  }
}

/* Settings Modal */
function openSettings() {
  const s = state.dashboard?.settings;
  if (!s) return;

  el('providerSelect').value = s.provider;
  el('railcoreKey').value = '';
  el('railradarKey').value = '';
  el('railcoreKeyState').textContent = s.apiKeysConfigured.railcore ? 'Saved ✓' : '';
  el('railradarKeyState').textContent = s.apiKeysConfigured.railradar ? 'Saved ✓' : '';
  el('cacheSeconds').value = s.stationCacheSeconds ?? 90;

  el('schedulerEnabled').checked = Boolean(s.schedulerEnabled);
  el('watchEnabled').checked = s.realtimeWatch?.enabled !== false;
  el('browserEnabled').checked = Boolean(s.notifications.browserEnabled);
  el('newsEnabled').checked = s.newsWatch?.enabled !== false;
  el('newsInterval').value = s.newsWatch?.pollIntervalMinutes ?? 15;
  el('newsTestResult').textContent = '';
  el('watchInterval').value = s.realtimeWatch?.watchIntervalMinutes ?? 20;
  el('delayThreshold').value = s.realtimeWatch?.delayAlertThresholdMinutes ?? 10;

  const m = s.legs.morning;
  el('morningUsual').value = m.usualTrainNumber;
  el('morningDeadline').value = m.deadlineTime;
  el('morningCheck').value = m.checkTime;
  el('morningEarliest').value = m.earliestUsefulDeparture || '03:00';
  el('morningWatchStart').value = m.watchStart || '04:45';
  el('morningWatchEnd').value = m.watchEnd || '07:30';
  el('morningArrBuf').value = m.arrivalBufferMinutes;
  el('morningWalkBuf').value = m.walkBufferMinutes;
  el('morningMaxDelay').value = m.maxUsualDelayMinutes;

  const a = s.legs.afternoon;
  el('afternoonUsual').value = a.usualTrainNumber;
  el('afternoonEarliest').value = a.earliestDepartureTime;
  el('afternoonCheck').value = a.checkTime;
  el('afternoonMaxDelay').value = a.maxUsualDelayMinutes;
  el('afternoonWatchStart').value = a.watchStart || '13:30';
  el('afternoonWatchEnd').value = a.watchEnd || '16:45';
  el('afternoonWalkBuf').value = a.walkBufferMinutes;

  const wa = s.notifications.whatsapp;
  el('waMode').value = wa.mode || 'disabled';
  el('greenApiUrl').value = wa.greenapi?.apiUrl || '';
  el('greenIdInstance').value = wa.greenapi?.idInstance || '';
  el('greenApiToken').value = '';
  el('greenTokenState').textContent = wa.greenapi?.apiTokenConfigured ? 'Saved ✓' : '';
  el('metaPhoneId').value = wa.meta.phoneNumberId || '';
  el('metaTemplate').value = wa.meta.templateName || '';
  el('metaLang').value = wa.meta.templateLang || 'hi';
  el('metaToken').value = '';
  el('metaTokenState').textContent = wa.meta.tokenConfigured ? 'Saved ✓' : '';
  el('waTestResult').textContent = '';

  const tg = s.notifications.telegram || {};
  el('telegramEnabled').checked = Boolean(tg.enabled);
  el('telegramBotToken').value = '';
  el('telegramTokenState').textContent = tg.botTokenConfigured ? 'Saved ✓' : '';
  el('telegramChatIds').value = (tg.chatIds || []).join(', ');
  el('telegramTestResult').textContent = '';

  state.editableRecipients = JSON.parse(JSON.stringify(wa.recipients || []));
  renderWaRecipients();
  updateWaFields();

  state.editableTrains = JSON.parse(JSON.stringify(s.trains));
  renderTrainsEditor();

  el('saveMsg').textContent = '';
  el('settingsModal').classList.remove('hidden');
}

function closeSettings() {
  el('settingsModal').classList.add('hidden');
}

function updateWaFields() {
  const mode = el('waMode').value;
  el('waRecipientsSection').classList.toggle('hidden', mode === 'disabled');
  el('waGreenApiFields').classList.toggle('hidden', mode !== 'greenapi');
  el('newWaCmbKey').classList.toggle('hidden', mode !== 'callmebot');
  el('waCmbHint').classList.toggle('hidden', mode !== 'callmebot');
  el('waMetaFields').classList.toggle('hidden', mode !== 'meta');
}

function renderWaRecipients() {
  const container = el('waRecipientsList');
  if (!state.editableRecipients.length) {
    container.innerHTML = '<div class="empty-state">No recipients yet. Add your WhatsApp number below.</div>';
    return;
  }
  container.innerHTML = '';
  state.editableRecipients.forEach((r, idx) => {
    const row = document.createElement('div');
    row.className = 'wa-recipient-row';
    const keyBadge = el('waMode').value === 'callmebot'
      ? (r.callmebotApiKey || r.callmebotApiKeyConfigured ? ' · Key ✓' : ' · Key missing')
      : '';
    row.innerHTML = `
      <div class="wa-recipient-main">
        <input type="checkbox" ${r.enabled !== false ? 'checked' : ''} aria-label="Toggle ${escapeHtml(r.label)}" />
        <div>
          <div><strong>${escapeHtml(r.label)}</strong> <span class="mono">${escapeHtml(r.phone)}</span>${escapeHtml(keyBadge)}</div>
          <div class="skip-note">Single continuous WhatsApp chat thread</div>
        </div>
      </div>
      <button type="button" class="btn btn-ghost btn-sm">Remove</button>
    `;
    row.querySelector('input[type="checkbox"]').addEventListener('change', (e) => {
      state.editableRecipients[idx].enabled = e.target.checked;
    });
    row.querySelector('button').addEventListener('click', () => {
      state.editableRecipients.splice(idx, 1);
      renderWaRecipients();
    });
    container.appendChild(row);
  });
}

function addWaRecipient() {
  const label = el('newWaLabel').value.trim() || `Recipient ${state.editableRecipients.length + 1}`;
  const phone = el('newWaPhone').value.trim();
  const cmbKey = el('newWaCmbKey').value.trim();
  if (!phone) {
    showToast({ title: 'Phone number required', body: 'Include country code, e.g. +9198XXXXXXXX.', severity: 'warning' });
    return;
  }
  state.editableRecipients.push({
    id: `rec_${Date.now()}`,
    label,
    phone,
    callmebotApiKey: cmbKey,
    callmebotApiKeyConfigured: Boolean(cmbKey),
    enabled: true,
  });
  el('newWaLabel').value = '';
  el('newWaPhone').value = '';
  el('newWaCmbKey').value = '';
  renderWaRecipients();
}

function renderTrainsEditor() {
  const container = el('trainsEditor');
  container.innerHTML = '';

  for (const [legId, label] of [
    ['morning', 'Morning (DHN → GMO)'],
    ['afternoon', 'Return (GMO → DHN)'],
  ]) {
    const heading = document.createElement('div');
    heading.className = 'form-section-title';
    heading.textContent = label;
    container.appendChild(heading);

    (state.editableTrains[legId] || []).forEach((train, index) => {
      const row = document.createElement('div');
      row.className = 'train-edit-row';
      row.innerHTML = `
        <div class="train-edit-main">
          <input type="checkbox" ${train.enabled ? 'checked' : ''} aria-label="Enable ${escapeHtml(train.number)}" />
          <div>
            <div><strong class="mono">${escapeHtml(train.number)}</strong> ${escapeHtml(train.hindiName || train.name)}</div>
            <div class="skip-note mono">${escapeHtml(train.scheduledDeparture)} → ${escapeHtml(train.scheduledArrival)} · ${(train.runningDays || []).length === 7 ? 'Daily' : escapeHtml((train.runningDays || []).join(', '))}</div>
          </div>
        </div>
        <button type="button" class="btn btn-ghost btn-sm">Remove</button>
      `;
      row.querySelector('input[type="checkbox"]').addEventListener('change', (e) => {
        state.editableTrains[legId][index].enabled = e.target.checked;
      });
      row.querySelector('button').addEventListener('click', () => {
        state.editableTrains[legId].splice(index, 1);
        renderTrainsEditor();
      });
      container.appendChild(row);
    });
  }
}

function addCustomTrain() {
  const legId = el('addTrainLeg').value;
  const num = el('addTrainNum').value.trim();
  const name = el('addTrainName').value.trim() || `Train ${num}`;
  const hindiName = el('addTrainHindi').value.trim() || name;
  const dep = el('addTrainDep').value;
  const arr = el('addTrainArr').value;
  if (!num || !dep || !arr) {
    showToast({ title: 'Missing train details', body: 'Enter number, departure, and arrival time.', severity: 'warning' });
    return;
  }
  const [dh, dm] = dep.split(':').map(Number);
  const [ah, am] = arr.split(':').map(Number);
  let duration = ah * 60 + am - (dh * 60 + dm);
  if (duration <= 0) duration += 1440;

  state.editableTrains[legId].push({
    number: num,
    name,
    hindiName,
    type: 'Custom',
    unreservedAllowed: true,
    scheduledDeparture: dep,
    scheduledArrival: arr,
    durationMinutes: duration,
    runningDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    defaultPlatform: null,
    enabled: true,
    notes: 'Added manually',
  });
  el('addTrainNum').value = '';
  el('addTrainName').value = '';
  el('addTrainHindi').value = '';
  el('addTrainDep').value = '';
  el('addTrainArr').value = '';
  renderTrainsEditor();
}

async function saveSettings(event) {
  event.preventDefault();
  const patch = {
    provider: el('providerSelect').value,
    apiKeys: {
      railcore: el('railcoreKey').value.trim(),
      railradar: el('railradarKey').value.trim(),
    },
    stationCacheSeconds: Number(el('cacheSeconds').value || 90),
    schedulerEnabled: el('schedulerEnabled').checked,
    newsWatch: {
      enabled: el('newsEnabled').checked,
      pollIntervalMinutes: Number(el('newsInterval').value || 15),
    },
    realtimeWatch: {
      enabled: el('watchEnabled').checked,
      watchIntervalMinutes: Number(el('watchInterval').value || 20),
      delayAlertThresholdMinutes: Number(el('delayThreshold').value || 10),
    },
    legs: {
      morning: {
        usualTrainNumber: el('morningUsual').value.trim(),
        deadlineTime: el('morningDeadline').value,
        checkTime: el('morningCheck').value,
        earliestUsefulDeparture: el('morningEarliest').value,
        watchStart: el('morningWatchStart').value,
        watchEnd: el('morningWatchEnd').value,
        arrivalBufferMinutes: Number(el('morningArrBuf').value || 0),
        walkBufferMinutes: Number(el('morningWalkBuf').value || 0),
        maxUsualDelayMinutes: Number(el('morningMaxDelay').value || 45),
      },
      afternoon: {
        usualTrainNumber: el('afternoonUsual').value.trim(),
        earliestDepartureTime: el('afternoonEarliest').value,
        checkTime: el('afternoonCheck').value,
        maxUsualDelayMinutes: Number(el('afternoonMaxDelay').value || 60),
        watchStart: el('afternoonWatchStart').value,
        watchEnd: el('afternoonWatchEnd').value,
        walkBufferMinutes: Number(el('afternoonWalkBuf').value || 0),
      },
    },
    notifications: {
      language: 'hi',
      browserEnabled: el('browserEnabled').checked,
      whatsapp: {
        mode: el('waMode').value,
        greenapi: {
          apiUrl: el('greenApiUrl').value.trim(),
          idInstance: el('greenIdInstance').value.trim(),
          apiTokenInstance: el('greenApiToken').value.trim(),
        },
        recipients: state.editableRecipients.map((r) => ({
          id: r.id,
          label: r.label,
          phone: r.phone,
          callmebotApiKey: r.callmebotApiKey || '',
          enabled: r.enabled !== false,
        })),
        meta: {
          phoneNumberId: el('metaPhoneId').value.trim(),
          templateName: el('metaTemplate').value.trim(),
          templateLang: el('metaLang').value.trim() || 'hi',
          token: el('metaToken').value.trim(),
        },
      },
      telegram: {
        enabled: el('telegramEnabled').checked,
        botToken: el('telegramBotToken').value.trim(),
        chatIds: el('telegramChatIds').value.split(',').map((id) => id.trim()).filter(Boolean),
      },
    },
    trains: state.editableTrains,
  };

  try {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not save settings');
    if (patch.provider !== 'demo') state.scenarioId = null;
    el('saveMsg').textContent = 'Saved!';
    await fetchDashboard({ forceRefresh: true });
    setTimeout(closeSettings, 450);
  } catch (err) {
    el('saveMsg').textContent = '';
    showToast({ title: 'Save failed', body: err.message, severity: 'warning' });
  }
}

async function resetTrains() {
  try {
    const res = await fetch('/api/settings/reset-trains', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to reset trains');
    state.editableTrains = JSON.parse(JSON.stringify(data.settings.trains));
    renderTrainsEditor();
    showToast({ title: 'Trains reset', body: 'Restored default DHN ↔ GMO timetable.', severity: 'ok' });
  } catch (err) {
    showToast({ title: 'Reset failed', body: err.message, severity: 'warning' });
  }
}

async function testWhatsApp() {
  const resultEl = el('waTestResult');
  resultEl.textContent = 'Sending…';
  try {
    const res = await fetch('/api/notify/whatsapp-test', { method: 'POST' });
    const data = await res.json();
    resultEl.textContent = data.sent
      ? `Sent (${data.sentCount}/${data.totalCount} recipients)!`
      : `Not sent: ${data.reason || 'Save WhatsApp settings first'}`;
  } catch (err) {
    resultEl.textContent = `Error: ${err.message}`;
  }
}

async function testTelegram() {
  const resultEl = el('telegramTestResult');
  resultEl.textContent = 'Sending…';
  try {
    const res = await fetch('/api/notify/telegram-test', { method: 'POST' });
    const data = await res.json();
    resultEl.textContent = data.sent
      ? `Sent (${data.sentCount}/${data.totalCount} chats)!`
      : `Not sent: ${data.reason || 'Save Telegram settings first'}`;
  } catch (err) {
    resultEl.textContent = `Error: ${err.message}`;
  }
}

async function testNews() {
  const resultEl = el('newsTestResult');
  resultEl.textContent = 'Sending…';
  try {
    const res = await fetch('/api/notify/news-test', { method: 'POST' });
    const data = await res.json();
    const count = data.totalCount ? ` (${data.sentCount}/${data.totalCount} chats)` : '';
    resultEl.textContent = data.sent
      ? `Sent${count}!`
      : `Not sent: ${data.reason || 'Save Telegram settings first'}`;
    if (data.sent) await fetchDashboard({ silent: true });
  } catch (err) {
    resultEl.textContent = `Error: ${err.message}`;
  }
}

function wireEvents() {
  el('permBtn').addEventListener('click', ensureNotificationPermission);
  el('refreshBtn').addEventListener('click', () => fetchDashboard({ forceRefresh: true }));
  el('sendNotifBtn').addEventListener('click', sendTestNotification);
  el('simChangeBtn').addEventListener('click', simulateLiveChange);
  el('togglePreviewBtn').addEventListener('click', () => {
    el('waPreview').classList.toggle('hidden');
  });
  el('clearScenarioBtn').addEventListener('click', () => {
    state.scenarioId = null;
    fetchDashboard();
  });

  document.querySelectorAll('.leg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeLeg = btn.dataset.leg;
      render();
    });
  });

  el('settingsBtn').addEventListener('click', openSettings);
  el('closeSettingsBtn').addEventListener('click', closeSettings);
  el('cancelSettingsBtn').addEventListener('click', closeSettings);
  el('settingsModal').addEventListener('click', (e) => {
    if (e.target === el('settingsModal')) closeSettings();
  });

  document.querySelectorAll('.modal-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.modal-tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      el(tab.dataset.pane).classList.add('active');
    });
  });

  el('waMode').addEventListener('change', () => {
    updateWaFields();
    renderWaRecipients();
  });
  el('addWaRecipientBtn').addEventListener('click', addWaRecipient);
  el('addTrainBtn').addEventListener('click', addCustomTrain);
  el('resetTrainsBtn').addEventListener('click', resetTrains);
  el('testWaBtn').addEventListener('click', testWhatsApp);
  el('testTelegramBtn').addEventListener('click', testTelegram);
  el('testNewsBtn').addEventListener('click', testNews);
  el('settingsForm').addEventListener('submit', saveSettings);
}

async function init() {
  renderClock();
  setInterval(renderClock, 15_000);
  updatePermissionButton();
  wireEvents();
  await registerServiceWorker();
  connectSse();
  await fetchDashboard();
}

init();
