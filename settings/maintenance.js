/* eslint-env browser */
/* eslint-disable no-use-before-define -- hoisted functions of one page, calling each other */
/*
 * The "Maintenance and diagnostics" part of the settings page. It talks to the routes of
 * lib/report/request.ts and only reads the heat pump's history: nothing here changes a
 * setting of the heat pump. Texts from the API are written with textContent only; the
 * report's HTML goes into a sandboxed iframe without scripts.
 */

'use strict';

(() => {
  // the same lists as the app's (test/settings.test.ts keeps them in step)
  const SECTIONS = ['priorities', 'hydraulic', 'compressor', 'thermal', 'energy', 'dhw_defrost',
    'refrigerant', 'events', 'comparison', 'checklist'];
  const INTERVENTION_TYPES = ['refill', 'bleed', 'expansion_vessel', 'filter_cleaning', 'pump_speed_change',
    'water_law_change', 'balancing', 'radiator_change', 'annual_maintenance', 'part_replacement', 'power_cut',
    'hydraulic_incident', 'other'];
  const STATUSES = ['detected', 'declared', 'probable', 'confirmed'];
  const RESOLUTIONS = ['minute', 'quarter', 'mixed', 'none'];
  const PRESETS = ['24h', '7', '30', '90', '12m', 'maintenance', 'custom'];
  const MAX_PERIOD_DAYS = 400;
  const MAX_NOTE = 2000;
  const MAX_COMMENT = 500;
  const MAX_WINDOW_DAYS = 200;
  const RETENTION = { min: 7, max: 400 };
  /** Declared interventions are kept for good unless a number of days within these is given. */
  const INTERVENTION_RETENTION = { min: 400, max: 3650 };
  /** App settings the retention is saved in. */
  const RETENTION_SETTINGS = {
    journalDays: 'retention_journal_days', historyDays: 'retention_history_days', interventionDays: 'retention_intervention_days',
  };
  /** Interventions that change a setting, to compare what followed each. */
  const SETTING_CHANGES = ['pump_speed_change', 'water_law_change', 'balancing'];
  const PRESET_DAYS = {
    '24h': 2, 7: 7, 30: 30, 90: 90, '12m': 365,
  };

  const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
  const addDays = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10);
  const daysIn = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;

  /** A custom period, or the key of what is wrong with it. */
  function checkPeriod(from, to, today) {
    if (!isDay(from) || !isDay(to)) return { error: 'dates_missing' };
    if (from > to) return { error: 'dates_order' };
    if (to > today) return { error: 'dates_future' };
    if (daysIn(from, to) > MAX_PERIOD_DAYS) return { error: 'too_long' };
    return { period: { from, to } };
  }

  /** The latest of the date given with the model and of the annual maintenances declared. */
  function latestMaintenance(declared, interventions, today) {
    return interventions.filter((entry) => entry.type === 'annual_maintenance')
      // noon UTC for a date given alone: the same day anywhere in Europe
      .map((entry) => new Date(entry.time).toISOString().slice(0, 10))
      .concat(declared || [])
      .filter((day) => isDay(day) && day <= today)
      .sort()
      .pop() || null;
  }

  /** The days of a preset. Days are whole: 24 h is yesterday and today. */
  function periodFor(preset, today, lastMaintenance, from, to) {
    if (PRESET_DAYS[preset]) return { period: { from: addDays(today, 1 - PRESET_DAYS[preset]), to: today } };
    if (preset === 'maintenance') {
      if (!isDay(lastMaintenance) || lastMaintenance > today) return { error: 'no_maintenance' };
      const earliest = addDays(today, 1 - MAX_PERIOD_DAYS);
      return lastMaintenance < earliest
        ? { period: { from: earliest, to: today }, clamped: true }
        : { period: { from: lastMaintenance, to: today } };
    }
    return checkPeriod(from, to, today);
  }

  function comparisonFor(form, today) {
    if (form.comparison === 'periods') {
      const before = checkPeriod(form.beforeFrom, form.beforeTo, today);
      const after = checkPeriod(form.afterFrom, form.afterTo, today);
      if (before.error || after.error) return { error: before.error || after.error };
      return { value: { mode: 'periods', before: before.period, after: after.period } };
    }
    if (form.comparison === 'intervention') {
      const days = Number(form.days);
      if (!form.interventionId) return { error: 'no_intervention' };
      if (!Number.isInteger(days) || days < 1 || days > MAX_WINDOW_DAYS) return { error: 'window' };
      return { value: { mode: 'intervention', interventionId: form.interventionId, days } };
    }
    if (form.comparison === 'pump_speed') {
      const valid = (text) => Number(text) > 0 && Number(text) <= 100;
      if (!valid(form.first) || !valid(form.second) || Number(form.first) === Number(form.second)) return { error: 'speeds' };
      return { value: { mode: 'pump_speed', first: Number(form.first), second: Number(form.second) } };
    }
    if (form.comparison === 'changes') {
      // what followed each of two setting changes, the days of the changes left out
      const days = Number(form.changesDays);
      if (!Number.isInteger(days) || days < 1 || days > MAX_WINDOW_DAYS) return { error: 'window' };
      const [a, b] = [form.changeFirst, form.changeSecond].sort();
      if (!isDay(a) || !isDay(b) || a === b || b >= today) return { error: 'changes' };
      const earlier = (x, y) => (x < y ? x : y);
      const before = { from: addDays(a, 1), to: earlier(addDays(a, days), addDays(b, -1)) };
      const after = { from: addDays(b, 1), to: earlier(addDays(b, days), today) };
      if (before.from > before.to) return { error: 'changes' };
      return { value: { mode: 'periods', before, after } };
    }
    return { value: null };
  }

  /** The ReportRequest of what the form says, or the key of what is wrong. */
  function buildRequest(form, today, lastMaintenance) {
    const chosen = periodFor(form.preset, today, lastMaintenance, form.from, form.to);
    if (chosen.error) return { error: chosen.error };
    const detailed = form.kind === 'detailed';
    const sections = SECTIONS.filter((id) => form.sections.includes(id));
    if (detailed && !sections.length) return { error: 'no_section' };
    // the summary holds no comparison
    const comparison = detailed ? comparisonFor(form, today) : { value: null };
    if (comparison.error) return { error: comparison.error };
    return {
      request: {
        unit: form.unit,
        period: chosen.period,
        kind: detailed ? 'detailed' : 'summary',
        sections: !detailed || sections.length === SECTIONS.length ? [] : sections,
        note: form.note.trim().slice(0, MAX_NOTE),
        technicianNote: form.technicianNote.trim().slice(0, MAX_NOTE),
        comparison: comparison.value,
      },
    };
  }

  /** The status to save: only the nameplate confirms a model. */
  function statusFor(profileId, checked, stored) {
    if (checked && profileId !== 'generic') return 'confirmed';
    if (stored && stored.profileId === profileId && stored.status !== 'confirmed') return stored.status;
    return 'declared';
  }

  function canShareFile(nav, file) {
    try {
      return typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] }) === true;
    } catch {
      return false;
    }
  }

  function init(Homey, hooks = {}) {
    const $ = (id) => document.getElementById(id);
    const t = (key, values) => Homey.__(`settings.maintenance.${key}`, values);
    const locale = () => t('locale');
    const message = (err) => (err ? t('error', { message: err.message || String(err) }) : '');
    const show = (id, visible) => {
      $(id).hidden = !visible;
    };
    const text = (id, value) => {
      $(id).textContent = value;
    };
    const call = (method, path, body, done) => Homey.api(method, path, body, done);
    const element = (tag, content, className) => {
      const node = document.createElement(tag);
      if (content !== undefined && content !== null) node.textContent = content;
      if (className) node.className = className;
      return node;
    };
    const option = (value, label) => {
      const node = element('option', label);
      node.value = value;
      return node;
    };
    const button = (label, className, onClick) => {
      const node = element('button', label, className);
      node.type = 'button';
      node.addEventListener('click', onClick);
      return node;
    };
    const dayText = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString(locale(), { timeZone: 'UTC' });
    const timeText = (time) => new Date(time).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' });
    const typeName = (type) => Homey.__(`interventions.type.${type}`);
    const two = (n) => String(n).padStart(2, '0');
    const localDay = (time) => {
      const date = new Date(time);
      return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
    };
    // an intervention given without a time is kept at noon UTC
    const whenText = (time) => (time % 86400000 === 43200000 ? dayText(new Date(time).toISOString().slice(0, 10)) : timeText(time));

    let state = null;
    let datesSet = false;
    let unit = null;
    let interventions = [];
    let recorded = [];
    let editing = null;
    let availabilityRun = 0;
    let availabilityPending = true;
    let reportRun = 0;
    let fileRun = 0;
    let job = null;
    let running = false;
    let timer = null;
    let fileUrl = null;
    let shared = null;
    const drafts = new Map();

    const current = () => (state && state.units.find((item) => item.id === unit)) || null;
    const profileName = (id) => {
      const found = state.profiles.find((item) => item.id === id);
      return found ? found.name : id;
    };

    // ---- model of the heat pump

    function renderStatus() {
      const item = current();
      if (!item) return;
      const { profile, suggestion } = item;
      // the app's default, before any choice: nothing was detected
      const unchosen = profile.profileId === 'generic' && profile.status === 'detected';
      text('m-profile-state', unchosen ? t('status.unchosen')
        : t('profile.current', { name: profileName(profile.profileId), status: t(`status.${profile.status}.name`) }));
      text('m-profile-source', unchosen ? '' : t(`status.${profile.status}.source`));
      text('m-suggestion', suggestion ? t('profile.suggestion', { label: suggestion.label }) : t('profile.no_suggestion'));
      show('m-use-suggestion', Boolean(suggestion && suggestion.profileId
        && state.profiles.some((entry) => entry.id === suggestion.profileId)));
    }

    function syncConfirm() {
      const generic = $('m-model').value === 'generic';
      $('m-confirmed').disabled = generic;
      if (generic) $('m-confirmed').checked = false;
    }

    function renderProfile() {
      const item = current();
      if (!item) return;
      const { profile } = item;
      const select = $('m-model');
      select.textContent = '';
      state.profiles.forEach((entry) => select.appendChild(option(entry.id, profileName(entry.id))));
      select.value = profile.profileId;
      $('m-confirmed').checked = profile.status === 'confirmed';
      $('m-indoor').value = profile.indoorRef || '';
      $('m-outdoor').value = profile.outdoorRef || '';
      $('m-last').value = profile.lastMaintenance || '';
      $('m-last').max = state.today;
      syncConfirm();
      renderStatus();
      text('m-profile-status', '');
    }

    function saveProfile() {
      const item = current();
      if (!item) return;
      const profileId = $('m-model').value;
      const profile = {
        profileId,
        status: statusFor(profileId, $('m-confirmed').checked, item.profile),
        indoorRef: $('m-indoor').value.trim() || null,
        outdoorRef: $('m-outdoor').value.trim() || null,
        lastMaintenance: $('m-last').value || null,
      };
      text('m-profile-status', t('saving'));
      $('m-profile-save').disabled = true;
      call('PUT', '/maintenance/profile', { unit: item.id, profile }, (err, saved) => {
        $('m-profile-save').disabled = false;
        if (err) {
          text('m-profile-status', message(err));
          return;
        }
        item.profile = saved || profile;
        if (item.id !== unit) return;
        renderProfile();
        text('m-profile-status', t('saved'));
        loadAvailability();
      });
    }

    // ---- availability

    function readForm() {
      return {
        unit,
        preset: $('m-preset').value,
        from: $('m-from').value,
        to: $('m-to').value,
        kind: $('m-kind-detailed').checked ? 'detailed' : 'summary',
        sections: SECTIONS.filter((id) => $(`m-section-${id}`).checked),
        note: $('m-note').value,
        technicianNote: $('m-technician').value,
        comparison: $('m-comparison').value,
        beforeFrom: $('m-before-from').value,
        beforeTo: $('m-before-to').value,
        afterFrom: $('m-after-from').value,
        afterTo: $('m-after-to').value,
        interventionId: $('m-comparison-intervention').value,
        days: $('m-window').value,
        first: $('m-first').value,
        second: $('m-second').value,
        changeFirst: changeDay($('m-change-first').value),
        changeSecond: changeDay($('m-change-second').value),
        changesDays: $('m-changes-window').value,
      };
    }

    function changeDay(id) {
      const found = interventions.find((entry) => entry.id === id);
      return found ? localDay(found.time) : '';
    }

    const lastDone = (item) => latestMaintenance(item.profile.lastMaintenance, interventions, state.today);

    function chosenPeriod() {
      const item = current();
      return periodFor($('m-preset').value, state.today, item && lastDone(item), $('m-from').value, $('m-to').value);
    }

    function updateGenerate() {
      const chosen = state && current() ? chosenPeriod() : { error: 'dates_missing' };
      $('m-generate').disabled = running || availabilityPending || Boolean(chosen.error);
    }

    function row(list, key, value) {
      list.appendChild(element('dt', t(`availability.${key}`)));
      list.appendChild(element('dd', value));
    }

    function renderAvailability(data) {
      const list = $('m-availability-list');
      list.textContent = '';
      const range = (period) => t('range', { from: dayText(period.from), to: dayText(period.to) });
      row(list, 'requested', range(data.requested));
      row(list, 'available', data.available ? range(data.available) : t('availability.nothing'));
      row(list, 'rows', data.rows.toLocaleString(locale()));
      row(list, 'coverage', data.coverage === null ? t('availability.unknown') : t('percent', { value: Math.round(data.coverage * 100) }));
      row(list, 'usable_days', String(data.usableDays));
      row(list, 'events', String(data.events));
      row(list, 'unavailable', data.unavailable.length ? data.unavailable.join(', ') : t('availability.none'));
      row(list, 'resolution', t(`resolution.${RESOLUTIONS.includes(data.resolution) ? data.resolution : 'none'}`));
      // the measures under each rating, in the app's words
      const ratings = new Map();
      (data.quality || []).forEach((item) => ratings.set(item.rating, [...(ratings.get(item.rating) || []), item.metric]));
      row(list, 'quality', ratings.size ? [...ratings].map(([rating, metrics]) => t('availability.rated', {
        rating, metrics: metrics.join(', '),
      })).join(' ') : t('availability.unknown'));
      const speeds = data.speeds || [];
      const choices = $('m-speeds');
      choices.textContent = '';
      speeds.forEach((speed) => choices.appendChild(option(String(speed), `${speed} %`)));
      text('m-observed-speeds', speeds.length ? t('comparison.observed_speeds', { speeds: speeds.join(', ') }) : '');
      const notes = $('m-availability-notes');
      notes.textContent = '';
      data.notes.forEach((note) => notes.appendChild(element('li', note)));
      show('m-journal-off', !data.journalEnabled);
    }

    function loadAvailability() {
      availabilityRun += 1;
      const run = availabilityRun;
      const preset = $('m-preset').value;
      show('m-custom', preset === 'custom');
      const chosen = chosenPeriod();
      $('m-availability-list').textContent = '';
      $('m-availability-notes').textContent = '';
      show('m-journal-off', !state.journalEnabled);
      availabilityPending = !chosen.error;
      let periodMessage = '';
      if (chosen.error) periodMessage = t(`problem.${chosen.error}`, { max: MAX_PERIOD_DAYS });
      else if (chosen.clamped) periodMessage = t('report.clamped', { max: MAX_PERIOD_DAYS });
      text('m-period-status', periodMessage);
      text('m-availability-status', chosen.error ? '' : t('availability.loading'));
      updateGenerate();
      if (chosen.error) return;
      const { from, to } = chosen.period;
      call('GET', `/report/availability?unit=${encodeURIComponent(unit)}&from=${from}&to=${to}`, null, (err, data) => {
        if (run !== availabilityRun) return;
        availabilityPending = false;
        if (err) {
          text('m-availability-status', message(err));
        } else {
          renderAvailability(data);
          text('m-availability-status', data.rows ? t('availability.ready') : t('availability.empty'));
        }
        updateGenerate();
      });
    }

    function enableJournal() {
      $('m-journal-on').disabled = true;
      Homey.set('journal', true, (err) => {
        $('m-journal-on').disabled = false;
        if (err) {
          text('m-availability-status', message(err));
          return;
        }
        // or the page's Save button would turn it off again
        const box = $('journal');
        if (box) box.checked = true;
        state.journalEnabled = true;
        text('m-journal-status', t('report.journal_on_done'));
        loadAvailability();
      });
    }

    // ---- comparison

    function syncKind() {
      show('m-sections', $('m-kind-detailed').checked);
      show('m-compare-box', $('m-kind-detailed').checked);
    }

    function syncComparison() {
      const mode = $('m-comparison').value;
      show('m-compare-periods', mode === 'periods');
      show('m-compare-intervention', mode === 'intervention');
      show('m-compare-speeds', mode === 'pump_speed');
      show('m-compare-changes', mode === 'changes');
      show('m-no-intervention', mode === 'intervention' && !interventions.length);
      show('m-no-changes', mode === 'changes' && $('m-change-first').options.length < 2);
    }

    function fillChoices(id, list, fallback) {
      const select = $(id);
      const before = select.value;
      select.textContent = '';
      list.forEach((entry) => {
        select.appendChild(option(entry.id, t('interventions.choice', { type: typeName(entry.type), when: whenText(entry.time) })));
      });
      if (list.some((entry) => entry.id === before)) select.value = before;
      else if (list[fallback]) select.value = list[fallback].id;
    }

    function renderComparisonChoices() {
      const latest = [...interventions].sort((a, b) => b.time - a.time);
      const changes = latest.filter((entry) => SETTING_CHANGES.includes(entry.type));
      fillChoices('m-comparison-intervention', latest, 0);
      fillChoices('m-change-first', changes, 1);
      fillChoices('m-change-second', changes, 0);
      syncComparison();
    }

    // ---- report

    function forgetFile() {
      fileRun += 1;
      if (fileUrl) URL.revokeObjectURL(fileUrl);
      fileUrl = null;
      shared = null;
      show('m-file', false);
      text('m-file-status', '');
    }

    function stopPolling() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    }

    function setRunning(value) {
      running = value;
      show('m-progress-box', value);
      updateGenerate();
    }

    /** Stop what runs and forget the job and its result. */
    function dropReport() {
      reportRun += 1;
      stopPolling();
      if (job) call('DELETE', `/report?job=${encodeURIComponent(job)}`, null, () => {});
      job = null;
      forgetFile();
      $('m-preview').removeAttribute('srcdoc');
      show('m-result', false);
      text('m-report-status', '');
      setRunning(false);
    }

    function progress(value) {
      $('m-progress').value = value;
      text('m-progress-text', t('percent', { value: Math.round(value * 100) }));
    }

    function reportFailed(detail) {
      stopPolling();
      setRunning(false);
      text('m-report-status', detail);
    }

    function loadPreview(run) {
      call('GET', `/report/preview?job=${encodeURIComponent(job)}`, null, (err, result) => {
        if (run !== reportRun) return;
        setRunning(false);
        // the files can be had even when the preview cannot
        show('m-result', true);
        show('m-preview-box', !err);
        if (err) {
          text('m-report-status', message(err));
          return;
        }
        $('m-preview').srcdoc = result.html;
        text('m-report-status', t('report.ready'));
      });
    }

    function poll(run) {
      call('GET', `/report/status?job=${encodeURIComponent(job)}`, null, (err, status) => {
        if (run !== reportRun) return;
        if (err) {
          reportFailed(message(err));
          return;
        }
        progress(status.progress);
        if (status.state === 'running') {
          // eslint-disable-next-line homey-app/global-timers -- a web page, not the app
          timer = setTimeout(() => poll(run), 1000);
        } else if (status.state === 'done') {
          text('m-report-status', t('report.preview_loading'));
          loadPreview(run);
        } else if (status.state === 'cancelled') {
          reportFailed(t('report.cancelled'));
        } else {
          reportFailed(message(status.error || t('report.failed')));
        }
      });
    }

    function generate() {
      const item = current();
      if (!item) return;
      const built = buildRequest(readForm(), state.today, lastDone(item));
      if (built.error) {
        text('m-report-status', t(`problem.${built.error}`, { max: built.error === 'window' ? MAX_WINDOW_DAYS : MAX_PERIOD_DAYS }));
        return;
      }
      dropReport();
      const run = reportRun;
      setRunning(true);
      progress(0);
      text('m-report-status', t('report.generating'));
      call('POST', '/report', built.request, (err, result) => {
        if (run !== reportRun) {
          // cancelled before the app answered
          if (result && result.job) call('DELETE', `/report?job=${encodeURIComponent(result.job)}`, null, () => {});
          return;
        }
        if (err) {
          reportFailed(message(err));
          return;
        }
        job = result.job;
        poll(run);
      });
    }

    function cancel() {
      dropReport();
      text('m-report-status', t('report.cancelled'));
    }

    // fetch first: sharing and saving need a tap of their own
    function prepareFile(format) {
      if (!job) return;
      forgetFile();
      const run = fileRun;
      text('m-file-status', t('file.preparing'));
      call('GET', `/report/file?job=${encodeURIComponent(job)}&format=${format}`, null, (err, result) => {
        if (run !== fileRun) return;
        if (err) {
          text('m-file-status', message(err));
          return;
        }
        const bytes = Uint8Array.from(atob(result.base64), (char) => char.charCodeAt(0));
        const blob = new Blob([bytes], { type: result.mime });
        fileUrl = URL.createObjectURL(blob);
        const link = $('m-file-link');
        link.href = fileUrl;
        link.download = result.filename;
        shared = typeof File === 'function' ? new File([blob], result.filename, { type: result.mime }) : null;
        show('m-share', Boolean(shared) && canShareFile(navigator, shared));
        show('m-file', true);
        text('m-file-status', t('file.ready', { name: result.filename }));
      });
    }

    function share() {
      if (!shared) return;
      navigator.share({ files: [shared], title: shared.name }).catch((err) => {
        if (err && err.name !== 'AbortError') text('m-file-status', t('file.share_failed'));
      });
    }

    // ---- events

    function eventItem(entry) {
      const item = element('li', null, 'm-item');
      const level = element('p', null, 'm-level');
      // a shape and words, never a colour alone
      const mark = element('span', ['▲▲', '▲', '■', '○'][entry.level - 1] || '○', 'm-mark');
      mark.setAttribute('aria-hidden', 'true');
      level.appendChild(mark);
      level.appendChild(element('span', t('events.level', { level: entry.level, name: Homey.__(`monitoring.level.${entry.level}`) })));
      item.appendChild(level);
      item.appendChild(element('h4', entry.title));
      item.appendChild(element('p', t('events.state', { state: entry.stateLabel })));
      item.appendChild(element('p', t('events.dates', {
        first: timeText(entry.firstSeen), last: timeText(entry.lastSeen), count: entry.occurrences,
      })));
      if (entry.details && entry.details.length) {
        const more = element('details');
        more.appendChild(element('summary', t('events.details')));
        const lines = element('dl');
        entry.details.forEach((detail) => {
          lines.appendChild(element('dt', detail.key));
          lines.appendChild(element('dd', detail.value));
        });
        more.appendChild(lines);
        item.appendChild(more);
      }
      const status = element('p', null, 'm-message');
      status.setAttribute('role', 'status');
      const send = (path, body, done, control) => {
        const tapped = control;
        const asked = unit;
        tapped.disabled = true;
        call('POST', path, body, (err) => {
          tapped.disabled = false;
          if (err) {
            status.textContent = message(err);
            return;
          }
          if (asked !== unit) return;
          done();
        });
      };
      if (entry.state === 'ACTIVE') {
        const acknowledge = button(t('events.acknowledge'), 'homey-button-secondary-full', () => {
          send('/events/acknowledge', { unit, id: entry.id }, () => loadEvents(t('events.acknowledged')), acknowledge);
        });
        item.appendChild(acknowledge);
      }
      // a candidate may still be dropped: nothing is written on it
      if (entry.state === 'CANDIDATE') return item;
      const label = element('label', null, 'homey-form-label');
      label.appendChild(element('span', t('events.comment')));
      const area = element('textarea', null, 'homey-form-input');
      area.rows = 2;
      area.maxLength = MAX_COMMENT;
      area.value = drafts.has(entry.id) ? drafts.get(entry.id) : entry.comment || '';
      area.addEventListener('input', () => drafts.set(entry.id, area.value));
      label.appendChild(area);
      item.appendChild(label);
      const save = button(t('events.save_comment'), 'homey-button-secondary-full', () => {
        send('/events/comment', { unit, id: entry.id, comment: area.value }, () => {
          drafts.delete(entry.id);
          status.textContent = t('saved');
        }, save);
      });
      item.appendChild(save);
      item.appendChild(status);
      return item;
    }

    function loadEvents(done) {
      const asked = unit;
      text('m-events-status', t('loading'));
      call('GET', `/events?unit=${encodeURIComponent(asked)}`, null, (err, events) => {
        if (asked !== unit) return;
        const list = $('m-events');
        list.textContent = '';
        recorded = err ? [] : events;
        renderEventChoices();
        renderInterventions();
        if (err) {
          text('m-events-status', message(err));
          return;
        }
        text('m-events-count', t('count', { count: events.length }));
        // the app's order: what is open first
        events.forEach((entry) => list.appendChild(eventItem(entry)));
        text('m-events-status', done || (events.length ? '' : t('events.none')));
      });
    }

    // ---- interventions

    const eventLabel = (event) => t('interventions.choice', { type: event.title, when: timeText(event.firstSeen) });

    /** The events an intervention can be linked to, those of `checked` ticked. */
    function renderEventChoices(checked) {
      const box = $('m-i-events');
      const ticked = new Set(checked || linkedChoice());
      box.textContent = '';
      const linkable = recorded.filter((event) => event.state !== 'CANDIDATE');
      linkable.forEach((event) => {
        const label = element('label', null, 'm-check');
        const input = element('input');
        input.type = 'checkbox';
        input.value = event.id;
        input.checked = ticked.has(event.id);
        label.appendChild(input);
        label.appendChild(element('span', eventLabel(event)));
        box.appendChild(label);
      });
      show('m-i-no-events', !linkable.length);
    }

    const linkedChoice = () => Array.from($('m-i-events').querySelectorAll('input'))
      .filter((input) => input.checked).map((input) => input.value);

    function interventionItem(entry) {
      const item = element('li', null, 'm-item');
      item.appendChild(element('h4', typeName(entry.type)));
      item.appendChild(element('p', whenText(entry.time)));
      if (entry.description) item.appendChild(element('p', entry.description));
      if (entry.oldValue || entry.newValue) {
        item.appendChild(element('p', t('interventions.values', {
          old: entry.oldValue || t('interventions.not_given'), new: entry.newValue || t('interventions.not_given'),
        })));
      }
      if (entry.comment) item.appendChild(element('p', t('interventions.comment_line', { comment: entry.comment })));
      const linked = recorded.filter((event) => (entry.events || []).includes(event.id));
      if (linked.length) item.appendChild(element('p', t('interventions.linked', { events: linked.map(eventLabel).join('; ') })));
      item.appendChild(button(t('interventions.edit'), 'homey-button-secondary-full', () => editIntervention(entry)));
      const remove = button(t('interventions.delete'), 'homey-button-danger-full', () => {
        const asked = unit;
        Homey.confirm(t('interventions.delete_confirm'), 'warning', (cancelled, yes) => {
          if (cancelled || !yes) return;
          call('DELETE', `/interventions?unit=${encodeURIComponent(asked)}&id=${encodeURIComponent(entry.id)}`, null, (err) => {
            if (err) text('m-interventions-status', message(err));
            else if (asked === unit) {
              if (editing === entry.id) clearIntervention();
              loadInterventions(t('interventions.deleted'));
            }
          });
        });
      });
      item.appendChild(remove);
      return item;
    }

    function renderInterventions() {
      const list = $('m-interventions');
      list.textContent = '';
      [...interventions].sort((a, b) => b.time - a.time).forEach((entry) => list.appendChild(interventionItem(entry)));
    }

    function loadInterventions(done) {
      const asked = unit;
      call('GET', `/interventions?unit=${encodeURIComponent(asked)}`, null, (err, result) => {
        if (asked !== unit) return;
        interventions = err ? [] : result;
        renderComparisonChoices();
        renderInterventions();
        // the period since the last maintenance follows the interventions
        if ($('m-preset').value === 'maintenance') loadAvailability();
        if (err) {
          text('m-interventions-status', message(err));
          return;
        }
        text('m-interventions-count', t('count', { count: interventions.length }));
        text('m-interventions-status', done || (interventions.length ? '' : t('interventions.none')));
      });
      loadChanges();
    }

    /** The setting changes the app saw by itself. */
    function loadChanges() {
      const asked = unit;
      call('GET', `/changes?unit=${encodeURIComponent(asked)}`, null, (err, changes) => {
        if (asked !== unit) return;
        const list = $('m-changes');
        list.textContent = '';
        (err ? [] : changes).forEach((change) => list.appendChild(element('li', `${timeText(change.time)} — ${change.text}`)));
        if (err) text('m-changes-status', message(err));
        else text('m-changes-status', changes.length ? '' : t('changes.none'));
      });
    }

    function clearIntervention() {
      editing = null;
      ['m-i-time', 'm-i-description', 'm-i-old', 'm-i-new', 'm-i-comment'].forEach((id) => {
        $(id).value = '';
      });
      renderEventChoices([]);
      text('m-i-add', t('interventions.add'));
      show('m-i-cancel', false);
    }

    function editIntervention(entry) {
      editing = entry.id;
      // an intervention given without a time is kept at noon UTC
      const dateOnly = entry.time % 86400000 === 43200000;
      $('m-i-type').value = entry.type;
      $('m-i-date').value = dateOnly ? new Date(entry.time).toISOString().slice(0, 10) : localDay(entry.time);
      const at = new Date(entry.time);
      $('m-i-time').value = dateOnly ? '' : `${two(at.getHours())}:${two(at.getMinutes())}`;
      $('m-i-description').value = entry.description || '';
      $('m-i-old').value = entry.oldValue || '';
      $('m-i-new').value = entry.newValue || '';
      $('m-i-comment').value = entry.comment || '';
      renderEventChoices(entry.events || []);
      text('m-i-add', t('interventions.save'));
      show('m-i-cancel', true);
      text('m-interventions-status', t('interventions.editing'));
      $('m-i-type').focus();
    }

    function addIntervention() {
      const date = $('m-i-date').value;
      const time = $('m-i-time').value;
      if (!isDay(date) || date > state.today) {
        text('m-interventions-status', t('problem.intervention_date'));
        return;
      }
      const input = {
        unit,
        type: $('m-i-type').value,
        description: $('m-i-description').value,
        oldValue: $('m-i-old').value,
        newValue: $('m-i-new').value,
        comment: $('m-i-comment').value,
        events: linkedChoice(),
      };
      if (editing) input.id = editing;
      if (time) input.time = new Date(`${date}T${time}`).getTime();
      else input.date = date;
      const asked = unit;
      const changed = Boolean(editing);
      $('m-i-add').disabled = true;
      call('POST', '/interventions', input, (err) => {
        $('m-i-add').disabled = false;
        if (err) {
          text('m-interventions-status', message(err));
          return;
        }
        if (asked !== unit) return;
        clearIntervention();
        loadInterventions(changed ? t('interventions.saved') : t('interventions.added'));
      });
    }

    // ---- data kept on Homey

    function renderData() {
      const size = (bytes) => t('data.size', { mb: (bytes / 1048576).toLocaleString(locale(), { maximumFractionDigits: 1 }) });
      text('m-used', size(state.storage.used));
      text('m-estimated', size(state.storage.estimated));
      // the size limit keeps fewer days than asked for
      show('m-capped', state.storage.capped === true);
      $('m-journal-days').value = state.retention.journalDays;
      $('m-history-days').value = state.retention.historyDays;
      $('m-intervention-days').value = state.retention.interventionDays || '';
    }

    function saveRetention() {
      const values = { journalDays: Number($('m-journal-days').value), historyDays: Number($('m-history-days').value) };
      const within = (n, { min, max }) => Number.isInteger(n) && n >= min && n <= max;
      if (!Object.values(values).every((n) => within(n, RETENTION))) {
        text('m-data-status', t('problem.retention', RETENTION));
        return;
      }
      // empty: every intervention is kept (0)
      const interventionDays = Number($('m-intervention-days').value);
      if (interventionDays !== 0 && !within(interventionDays, INTERVENTION_RETENTION)) {
        text('m-data-status', t('problem.intervention_retention', INTERVENTION_RETENTION));
        return;
      }
      text('m-data-status', t('saving'));
      Homey.set(RETENTION_SETTINGS.journalDays, values.journalDays, (err) => {
        if (err) {
          text('m-data-status', message(err));
          return;
        }
        Homey.set(RETENTION_SETTINGS.historyDays, values.historyDays, (error) => {
          if (error) {
            text('m-data-status', message(error));
            return;
          }
          Homey.set(RETENTION_SETTINGS.interventionDays, interventionDays, (failed) => {
            if (failed) {
              text('m-data-status', message(failed));
              return;
            }
            state.retention = { ...values, interventionDays: interventionDays || null };
            // the estimate follows the new settings
            load(false, () => {
              loadInterventions();
              text('m-data-status', t('saved'));
            });
          });
        });
      });
    }

    function deleteData() {
      Homey.confirm(t('data.delete_confirm'), 'warning', (cancelled, yes) => {
        if (cancelled || !yes) return;
        $('m-delete-data').disabled = true;
        call('DELETE', '/data', null, (err) => {
          $('m-delete-data').disabled = false;
          if (err) {
            text('m-data-status', message(err));
            return;
          }
          drafts.clear();
          dropReport();
          if (hooks.onDataDeleted) hooks.onDataDeleted();
          load(true, () => text('m-data-status', t('data.deleted')));
        });
      });
    }

    // ---- the whole section

    function selectUnit(id) {
      dropReport();
      unit = id;
      interventions = [];
      recorded = [];
      drafts.clear();
      $('m-events').textContent = '';
      $('m-interventions').textContent = '';
      $('m-changes').textContent = '';
      clearIntervention();
      text('m-events-count', '');
      text('m-interventions-count', '');
      renderComparisonChoices();
      renderProfile();
      loadEvents();
      loadInterventions();
      loadAvailability();
    }

    /** `full`: the forms of the unit too, not only what the app may have changed. */
    function load(full, done) {
      text('m-status', state ? '' : t('loading'));
      show('m-retry', false);
      call('GET', '/maintenance', null, (err, result) => {
        if (err) {
          text('m-status', message(err));
          show('m-retry', true);
          return;
        }
        state = result;
        if (!state.units.length) {
          text('m-status', t('no_unit'));
          show('m-body', false);
          return;
        }
        text('m-status', '');
        show('m-body', true);
        renderData();
        ['m-from', 'm-to', 'm-before-from', 'm-before-to', 'm-after-from', 'm-after-to', 'm-i-date'].forEach((id) => {
          $(id).max = state.today;
        });
        if (!datesSet) {
          datesSet = true;
          $('m-to').value = state.today;
          $('m-from').value = addDays(state.today, -29);
          $('m-after-to').value = state.today;
          $('m-after-from').value = addDays(state.today, -29);
          $('m-before-to').value = addDays(state.today, -30);
          $('m-before-from').value = addDays(state.today, -59);
          $('m-i-date').value = state.today;
        }
        const select = $('m-unit');
        select.textContent = '';
        state.units.forEach((entry) => select.appendChild(option(String(entry.id), entry.name)));
        const known = state.units.some((entry) => entry.id === unit);
        if (!known) {
          selectUnit(state.units[0].id);
          select.value = String(unit);
        } else {
          select.value = String(unit);
          if (full) selectUnit(unit);
          else {
            renderStatus();
            loadAvailability();
          }
        }
        if (done) done();
      });
    }

    SECTIONS.forEach((id) => {
      const label = element('label', null, 'm-check');
      const box = element('input');
      box.type = 'checkbox';
      box.id = `m-section-${id}`;
      box.checked = true;
      label.appendChild(box);
      label.appendChild(element('span', t(`section.${id}`)));
      $('m-section-list').appendChild(label);
    });
    $('m-preview').title = t('report.preview');
    INTERVENTION_TYPES.forEach((type) => $('m-i-type').appendChild(option(type, typeName(type))));
    ['m-note', 'm-technician'].forEach((id) => {
      $(id).maxLength = MAX_NOTE;
    });

    const on = (id, type, listener) => $(id).addEventListener(type, listener);
    on('m-retry', 'click', () => load(true));
    on('m-unit', 'change', () => selectUnit(Number($('m-unit').value)));
    on('m-model', 'change', syncConfirm);
    on('m-use-suggestion', 'click', () => {
      $('m-model').value = current().suggestion.profileId;
      // another model: the nameplate is to be checked again
      $('m-confirmed').checked = false;
      syncConfirm();
      text('m-profile-status', t('profile.suggestion_chosen'));
    });
    on('m-profile-save', 'click', saveProfile);
    ['m-preset', 'm-from', 'm-to'].forEach((id) => on(id, 'change', () => {
      text('m-journal-status', '');
      loadAvailability();
    }));
    on('m-journal-on', 'click', enableJournal);
    on('m-kind-summary', 'change', syncKind);
    on('m-kind-detailed', 'change', syncKind);
    on('m-comparison', 'change', syncComparison);
    on('m-generate', 'click', generate);
    on('m-cancel', 'click', cancel);
    on('m-get-pdf', 'click', () => prepareFile('pdf'));
    on('m-get-events', 'click', () => prepareFile('events_csv'));
    on('m-get-data', 'click', () => prepareFile('data_csv'));
    on('m-share', 'click', share);
    on('m-i-add', 'click', addIntervention);
    on('m-i-cancel', 'click', () => {
      clearIntervention();
      text('m-interventions-status', '');
    });
    on('m-retention-save', 'click', saveRetention);
    on('m-delete-data', 'click', deleteData);

    syncKind();
    syncComparison();
    load(true);

    return {
      /** After a change elsewhere on the page (the journal). */
      refresh: () => load(false),
    };
  }

  window.CsnetMaintenance = {
    init,
    SECTIONS,
    INTERVENTION_TYPES,
    SETTING_CHANGES,
    STATUSES,
    RESOLUTIONS,
    PRESETS,
    MAX_PERIOD_DAYS,
    MAX_NOTE,
    MAX_COMMENT,
    RETENTION,
    INTERVENTION_RETENTION,
    RETENTION_SETTINGS,
    periodFor,
    latestMaintenance,
    buildRequest,
    statusFor,
    canShareFile,
  };
})();
