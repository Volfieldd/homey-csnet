import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  checkHealth, DEFAULT_HEALTH_SETTINGS, emptyHealthState, HEALTH_CHECKS, type HealthSample, type HealthState,
} from '../lib/health.js';
import {
  acknowledgeEvent, applyAlarm, applyHealth, commentEvent, DATA_LOSS_MS, emptyEventStore, EVENT_MAX_AGE_MS,
  eventDurations, eventMedian, eventTexts, linkIntervention, markDataLoss, markNotified, MAX_COMMENT, MAX_EPISODES,
  MAX_EVENT_SAMPLES, MAX_EVENTS_PER_UNIT, notificationFor, observeEvent, openEvent, pruneEvents, resolveEvent, sanitizeText,
  storedEvents, type EventStore, type Observation,
} from '../lib/monitoring/events.js';
import {
  detectChanges, emptyObservedState, MAX_INTERVENTIONS, parseIntervention, pruneInterventions, removeIntervention,
  saveIntervention, storedInterventions, type Intervention, type ObservedSample, type ObservedState,
} from '../lib/monitoring/interventions.js';
import { bucketCoverage, coverageRating, metricCoverage } from '../lib/monitoring/quality.js';
import { QUARTER_MS, type Sample } from '../lib/history/types.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 16, 8, 0);

/** A synthetic observation of a low pressure. */
const seen = (minute: number, change: Partial<Observation> = {}): Observation => ({
  unit: 1,
  code: 'pressure_low',
  time: START + minute * MINUTE,
  level: 2,
  confidence: 'high',
  origin: 'APPLICATION_HEURISTIC',
  value: 0.8,
  extremum: 'min',
  ...change,
});

function observeAll(observations: Observation[], store: EventStore = emptyEventStore()): EventStore {
  return observations.reduce((current, observation) => observeEvent(current, observation).store, store);
}

describe('event store', () => {
  it('keeps one record per unit and code, with durations, extreme and median', () => {
    const store = observeAll([seen(0, { value: 0.9 }), seen(1, { value: 0.7 }), seen(2, { value: 0.8 }), seen(60)]);
    assert.equal(store.events.length, 1);
    const [event] = store.events;
    assert.equal(event!.state, 'ACTIVE');
    assert.equal(event!.extreme, 0.7);
    assert.equal(eventMedian(event!), 0.8);
    assert.deepEqual(eventDurations(event!), { observedMs: 2 * MINUTE, calendarMs: 60 * MINUTE });
    assert.equal(observeAll([seen(0, { unit: 2 })], store).events.length, 2, 'units are kept apart');
  });

  it('turns a candidate into an active event, and drops one never confirmed', () => {
    let update = observeEvent(emptyEventStore(), seen(0, { candidate: true }));
    assert.equal(update.event!.state, 'CANDIDATE');
    assert.equal(resolveEvent(update.store, 1, 'pressure_low', START, 'recovered').store.events.length, 0);
    update = observeEvent(update.store, seen(1));
    assert.equal(update.event!.state, 'ACTIVE');
  });

  it('reports a worse level as an aggravation, and a return within a week as an occurrence', () => {
    let { store } = observeEvent(emptyEventStore(), seen(0, { level: 3 }));
    store = acknowledgeEvent(store, store.events[0]!.id);
    assert.equal(store.events[0]!.state, 'ACKNOWLEDGED');
    let update = observeEvent(store, seen(1, { level: 2 }));
    assert.equal(update.change, 'aggravated');
    assert.equal(update.event!.state, 'ACTIVE');
    update = resolveEvent(update.store, 1, 'pressure_low', START + 2 * MINUTE, 'recovered');
    assert.equal(update.change, 'resolved');
    assert.equal(update.event!.resolution, 'recovered');
    assert.equal(update.event!.resolvedAt, START + 2 * MINUTE);
    update = observeEvent(update.store, seen(60));
    assert.equal(update.change, 'opened');
    assert.equal(update.event!.occurrences, 2);
    assert.equal(update.event!.episodes.length, 2);
    assert.equal(update.store.events.length, 1);
    const later = resolveEvent(update.store, 1, 'pressure_low', START + 61 * MINUTE, 'recovered').store;
    assert.equal(observeEvent(later, seen(30 * 24 * 60)).store.events.length, 2, 'much later: a new record');
  });

  it('makes an open event inconclusive, not resolved, after a long loss of data', () => {
    const store = observeAll([seen(0), seen(0, { code: 'unit_silent', origin: 'DATA_QUALITY' })]);
    assert.deepEqual(markDataLoss(store, 1, START + DATA_LOSS_MS - 1, START).changed, []);
    const { store: next, changed } = markDataLoss(store, 1, START + DATA_LOSS_MS, START);
    assert.deepEqual(changed.map((event) => [event.code, event.state, event.resolvedAt]), [['pressure_low', 'INCONCLUSIVE', null]]);
    assert.ok(openEvent(next, 1, 'unit_silent'));
    const back = observeEvent(next, seen(7 * 60));
    assert.equal(back.change, 'updated');
    assert.equal(back.event!.occurrences, 1);
    assert.equal(back.event!.observedMs, 0);
  });

  it('bounds episodes, samples, records and age', () => {
    let store = emptyEventStore();
    for (let index = 0; index < 30; index += 1) {
      store = observeAll([seen(index * 120)], store);
      store = resolveEvent(store, 1, 'pressure_low', START + (index * 120 + 1) * MINUTE, 'recovered').store;
    }
    assert.equal(store.events[0]!.episodes.length, MAX_EPISODES);
    store = observeAll(Array.from({ length: 500 }, (_, index) => seen(index)));
    assert.ok(store.events[0]!.samples.length <= MAX_EVENT_SAMPLES);

    store = observeAll(Array.from({ length: MAX_EVENTS_PER_UNIT + 5 }, (_, index) => seen(index, { code: `alarm:${index + 1}` })));
    assert.equal(pruneEvents(store, START + 400 * MINUTE).events.length, MAX_EVENTS_PER_UNIT);
    const old = resolveEvent(observeAll([seen(0), seen(0, { code: 'no_heat' })]), 1, 'pressure_low', START, 'recovered').store;
    assert.deepEqual(pruneEvents(old, START + EVENT_MAX_AGE_MS + 1).events.map((event) => event.code), ['no_heat'], 'open ones stay');
  });

  it('cleans comments and links interventions', () => {
    let store = observeAll([seen(0)]);
    const { id } = store.events[0]!;
    store = commentEvent(store, id, `  <b>Refilled</b>\u0000\n today ${'x'.repeat(900)}`);
    assert.ok(store.events[0]!.comment!.startsWith('<b>Refilled</b> today x'));
    assert.equal(store.events[0]!.comment!.length, MAX_COMMENT);
    store = linkIntervention(linkIntervention(store, id, 'i1'), id, 'i1');
    assert.deepEqual(store.events[0]!.interventions, ['i1']);
    assert.equal(sanitizeText('  \n '), null);
    assert.equal(sanitizeText(12), null);
  });

  it('reads back what was stored, and survives anything corrupt', () => {
    const store = observeAll([seen(0), seen(1)]);
    assert.deepEqual(storedEvents(JSON.stringify(store)), store);
    assert.deepEqual(storedEvents(JSON.parse(JSON.stringify(store))), store);
    for (const value of ['{', null, 3, [], { events: 'x' }, { events: [null, { id: 'a' }, 7] }]) {
      assert.deepEqual(storedEvents(value), emptyEventStore());
    }
  });

  it('notifies levels 1 and 2, level 3 only if asked, level 4 never, and ends only what was told', () => {
    for (const [level, plain, maintenance] of [[1, 'opened', 'opened'], [2, 'opened', 'opened'], [3, null, 'opened'], [4, null, null]] as const) {
      const { event } = observeEvent(emptyEventStore(), seen(0, { level }));
      assert.equal(notificationFor('opened', event!), plain);
      assert.equal(notificationFor('opened', event!, { maintenance: true }), maintenance);
      assert.equal(notificationFor('resolved', event!), null, 'never told');
    }
    let { store } = observeEvent(emptyEventStore(), seen(0, { level: 4 }));
    const update = observeEvent(store, seen(1, { level: 2 }));
    assert.equal(notificationFor(update.change, update.event!), 'aggravated');
    store = markNotified(update.store, update.event!.id);
    assert.equal(notificationFor('resolved', store.events[0]!), 'resolved');
    assert.equal(notificationFor('updated', store.events[0]!), null);
  });
});

describe('unit alarms', () => {
  it('keeps the unit code, until the unit itself reports none', () => {
    let update = applyAlarm(emptyEventStore(), 1, START, 70, { description: 'Synthetic description' });
    assert.equal(update.changes[0]?.event.code, 'alarm:70');
    assert.equal(update.changes[0]?.event.nativeCode, 70);
    assert.equal(update.changes[0]?.event.origin, 'MANUFACTURER_ALARM');
    assert.equal(update.changes[0]?.event.level, 1, 'a protection stop');
    update = applyAlarm(update.store, 1, START + MINUTE, null);
    assert.deepEqual(update.changes, [], 'not known: nothing changes');
    update = applyAlarm(update.store, 1, START + 2 * MINUTE, 11);
    assert.deepEqual(update.changes.map((item) => [item.change, item.event.code]), [['resolved', 'alarm:70'], ['opened', 'alarm:11']]);
    assert.equal(update.changes[1]?.event.level, 2);
    update = applyAlarm(update.store, 1, START + 3 * MINUTE, 0);
    assert.equal(update.changes[0]?.event.resolution, 'alarm_cleared');
  });

  it('treats the lost cloud connection as data quality', () => {
    const { changes } = applyAlarm(emptyEventStore(), 1, START, -1);
    assert.equal(changes[0]?.event.origin, 'DATA_QUALITY');
    assert.equal(changes[0]?.event.level, 4);
    assert.equal(changes[0]?.event.nativeCode, -1);
    const fault = applyAlarm(emptyEventStore(), 1, START, 70).store;
    const lost = applyAlarm(fault, 1, START + MINUTE, -1);
    assert.ok(openEvent(lost.store, 1, 'alarm:70'), 'an alarm is not over because the cloud is lost');
  });
});

describe('history of the monitoring', () => {
  const sample = (minute: number, change: Partial<HealthSample> = {}): HealthSample => ({
    time: START + minute * MINUTE,
    lastContact: START + minute * MINUTE,
    pressure: 1.5,
    flow: 20,
    pumpRunning: true,
    compressorRunning: true,
    defrosting: false,
    cooling: false,
    waterOut: 39,
    waterIn: 32,
    waterTarget: 36,
    maxGapMs: 95_000,
    ...change,
  });

  function follow(from: number, to: number, change: Partial<HealthSample>, start: { state: HealthState; store: EventStore }) {
    let { state, store } = start;
    const changes: string[] = [];
    for (let minute = from; minute <= to; minute += 1) {
      const result = checkHealth(state, sample(minute, change), DEFAULT_HEALTH_SETTINGS);
      state = result.state;
      const update = applyHealth(store, 1, START + minute * MINUTE, result, { maxGapMs: 95_000, context: { mode: 'heating' } });
      store = update.store;
      changes.push(...update.changes.map((item) => `${item.change}:${item.event.code}`));
    }
    return { state, store, changes };
  }

  const fresh = () => ({ state: emptyHealthState(), store: emptyEventStore() });

  it('opens, follows and resolves a problem', () => {
    let run = follow(0, 10, { pressure: 0.8 }, fresh());
    assert.deepEqual(run.changes, ['opened:pressure_low']);
    const event = run.store.events[0]!;
    // from the first reading that showed it, confirmation included
    assert.equal(event.observedMs, 10 * MINUTE);
    assert.equal(event.firstSeen, START);
    assert.equal(event.extreme, 0.8);
    assert.equal(event.cause, 'monitoring.cause.pressure_low');
    assert.deepEqual(event.context, { mode: 'heating' });
    run = follow(11, 20, { pressure: 1.4 }, run);
    assert.deepEqual(run.changes, ['resolved:pressure_low']);
  });

  it('adds nothing while no reading comes, then calls it inconclusive', () => {
    let run = follow(0, 10, { pressure: 0.8 }, fresh());
    const { observedMs, lastSeen } = run.store.events[0]!;
    run = follow(11, 100, { pressure: null }, run);
    assert.equal(run.store.events[0]!.observedMs, observedMs);
    assert.equal(run.store.events[0]!.lastSeen, lastSeen);
    run = follow(101, 101 + 7 * 60, { pressure: 0.8, lastContact: START + 100 * MINUTE }, run);
    assert.ok(run.changes.includes('inconclusive:pressure_low'));
    assert.ok(run.changes.includes('opened:unit_silent'));
    assert.equal(run.store.events.find((item) => item.code === 'pressure_low')!.state, 'INCONCLUSIVE');
    assert.ok(run.state.active.pressure_low, 'still raised');
  });

  it('keeps observations as level 4 entries', () => {
    let run = follow(0, 90, {}, fresh());
    run = follow(91, 100, { pressure: 1.2 }, run);
    assert.equal(run.store.events[0]!.level, 4);
    assert.equal(run.store.events[0]!.state, 'ACTIVE');
    run = follow(101, 115, { pressure: 1.5 }, run);
    assert.equal(run.store.events[0]!.resolution, 'recovered');
  });

  it('closes the records of a check turned off without resolving them', () => {
    const run = follow(0, 3, { pressure: 0.8 }, fresh());
    const result = checkHealth(run.state, sample(4, { pressure: 0.8 }), DEFAULT_HEALTH_SETTINGS);
    const enabled = Object.fromEntries(HEALTH_CHECKS.map((check) => [check, check !== 'pressure_low'])) as Record<typeof HEALTH_CHECKS[number], boolean>;
    const update = applyHealth(run.store, 1, START + 4 * MINUTE, { ...result, measured: [], state: { ...result.state, active: {} } }, { enabled });
    assert.equal(update.store.events[0]!.state, 'INCONCLUSIVE');
    assert.equal(update.store.events[0]!.resolution, 'disabled');
  });

  it('has texts keys for every check', () => {
    for (const check of HEALTH_CHECKS) assert.ok(eventTexts(check).checks.length > 0);
    assert.equal(eventTexts('circulation', 'flow_high').cause, 'monitoring.cause.flow_high');
  });
});

describe('interventions', () => {
  const now = START;
  const input = {
    unit: 1, type: 'refill', date: '2026-12-10', description: 'Synthetic <i>refill</i>', oldValue: 1.2, newValue: '1.8 bar', events: ['1:pressure_low:5', 3],
  };
  const made = (id: string, change: Record<string, unknown> = {}): Intervention => {
    const parsed = parseIntervention({ ...input, ...change }, now, id);
    assert.ok(parsed.ok);
    return parsed.intervention;
  };

  it('reads and cleans what the API gives', () => {
    assert.deepEqual(made('a'), {
      id: 'a',
      unit: 1,
      type: 'refill',
      time: Date.parse('2026-12-10T12:00:00Z'),
      description: 'Synthetic <i>refill</i>',
      oldValue: '1.2',
      newValue: '1.8 bar',
      comment: null,
      events: ['1:pressure_low:5'],
      createdAt: now,
    });
    assert.deepEqual(parseIntervention({ type: 'magic', date: '2026-02-30' }, now, 'b'), {
      ok: false, errors: ['interventions.error.unit', 'interventions.error.type', 'interventions.error.date'],
    });
    for (const time of [now + 2 * DAY, 0, Number.NaN, undefined]) {
      assert.equal(parseIntervention({ unit: 1, type: 'other', time }, now, 'c').ok, false);
    }
    assert.equal(parseIntervention(null, now, 'd').ok, false);
  });

  it('deletes only on request or by the retention asked for', () => {
    let list = saveIntervention([], made('b'))!;
    list = saveIntervention(list, made('a', { date: '2025-01-05' }))!;
    assert.deepEqual(list.map((item) => item.id), ['a', 'b']);
    assert.equal(saveIntervention(list, made('a'))!.length, 2);
    assert.equal(pruneInterventions(list, now, null).length, 2);
    assert.deepEqual(pruneInterventions(list, now, 365).map((item) => item.id), ['b']);
    assert.deepEqual(removeIntervention(list, 'b').map((item) => item.id), ['a']);
    const full = Array.from({ length: MAX_INTERVENTIONS }, (_, index) => made(String(index)));
    assert.equal(saveIntervention(full, made('new')), null);
    assert.deepEqual(storedInterventions(JSON.parse(JSON.stringify(list))), list);
    assert.deepEqual(storedInterventions('x'), []);
    assert.deepEqual(storedInterventions([{ id: 1 }, null]), []);
  });

  it('notes pump speed levels, curve texts and thresholds as observed only', () => {
    let state: ObservedState = emptyObservedState();
    const changes: ReturnType<typeof detectChanges>['changes'] = [];
    const feed = (minute: number, change: Partial<ObservedSample>) => {
      const result = detectChanges(state, {
        time: START + minute * MINUTE, pumpSpeed: 40, pumpRunning: true, ...change,
      });
      state = result.state;
      changes.push(...result.changes);
    };
    for (let minute = 0; minute <= 60; minute += 1) feed(minute, { curves: { c1: 'curve A' }, thresholds: { health_flow_min: 5 } });
    // a short burst is not a level
    for (let minute = 61; minute <= 70; minute += 1) feed(minute, { pumpSpeed: 90, curves: { c1: null } });
    assert.equal(changes.length, 0);
    for (let minute = 71; minute <= 120; minute += 1) feed(minute, { pumpSpeed: 70, curves: { c1: 'curve B' }, thresholds: { health_flow_min: 12 } });
    assert.deepEqual(changes.map((item) => [item.kind, item.from, item.to, item.source]), [
      ['heating_curve', 'curve A', 'curve B', 'observed'],
      ['app_threshold', 5, 12, 'observed'],
      ['pump_speed', 40, 70, 'observed'],
    ]);
  });
});

describe('data coverage', () => {
  const reading = (minute: number, change: Partial<Sample> = {}) => ({
    time: START + minute * MINUTE, lastContact: START + minute * MINUTE, dataQuality: 'ok', pressure: 1.5, ...change,
  }) as Sample;
  const cover = (samples: Sample[]) => metricCoverage(samples, 'pressure', START, START + 100 * MINUTE, MINUTE);

  it('counts expected, received, valid and stale slots, and the gaps', () => {
    const samples = Array.from({ length: 100 }, (_, minute) => minute).flatMap((minute) => {
      if (minute >= 20 && minute < 30) return [];
      if (minute >= 50 && minute < 55) return [reading(minute, { dataQuality: 'carried_over' })];
      if (minute === 60) return [reading(minute, { pressure: null })];
      // an extra poll in the same minute counts once
      return minute === 70 ? [reading(minute), reading(minute + 0.5)] : [reading(minute)];
    });
    const result = cover(samples);
    assert.deepEqual([result.expected, result.received, result.valid, result.stale], [100, 90, 84, 5]);
    assert.equal(result.ratio, 0.84);
    assert.equal(result.rating, 'partial');
    assert.deepEqual(result.gaps, [
      { from: START + 20 * MINUTE, to: START + 30 * MINUTE },
      { from: START + 50 * MINUTE, to: START + 55 * MINUTE },
      // one reading without a value: two minutes without one
      { from: START + 60 * MINUTE, to: START + 61 * MINUTE },
    ]);
    assert.equal(result.longestGapMs, 10 * MINUTE);
    assert.equal(result.gapMs, 16 * MINUTE);
  });

  it('rates from high to unavailable', () => {
    assert.equal(cover(Array.from({ length: 100 }, (_, minute) => reading(minute))).rating, 'high');
    assert.equal(cover([reading(1)]).rating, 'insufficient');
    const none = cover([]);
    assert.equal(none.rating, 'unavailable');
    assert.deepEqual(none.gaps, [{ from: START, to: START + 100 * MINUTE }]);
    assert.equal(coverageRating(0, 0), 'unavailable');
    assert.equal(cover([reading(1, { lastContact: START - 60 * MINUTE })]).valid, 0);
  });

  it('works on the 15 minute summaries', () => {
    const bucket = (index: number) => ({
      time: START + index * QUARTER_MS, n: 15, metrics: { pressure: [1.4, 1.5, 1.6] as [number, number, number] }, compressorOn: null, defrost: null, dhw: null,
    });
    const result = bucketCoverage([bucket(0), bucket(1), bucket(3)], 'pressure', START, START + 4 * QUARTER_MS);
    assert.deepEqual([result.expected, result.valid, result.rating], [4, 3, 'partial']);
    assert.deepEqual(result.gaps, [{ from: START + 2 * QUARTER_MS, to: START + 3 * QUARTER_MS }]);
  });
});

describe('what an event observed', () => {
  const POLL = 95_000;

  /** One poll a minute of the monitoring into the history. */
  function poll(length: number, change: (minute: number) => Partial<HealthSample>, start = { state: emptyHealthState(), store: emptyEventStore() }, from = 0) {
    let { state, store } = start;
    for (let minute = from; minute < from + length; minute += 1) {
      const time = START + minute * MINUTE;
      const result = checkHealth(state, {
        time,
        lastContact: time,
        pressure: 1.8,
        flow: 18.3,
        pumpRunning: true,
        compressorRunning: false,
        defrosting: false,
        cooling: false,
        waterOut: 39,
        waterIn: 32,
        waterTarget: 36,
        maxGapMs: POLL,
        ...change(minute),
      }, DEFAULT_HEALTH_SETTINGS);
      state = result.state;
      store = applyHealth(store, 1, time, result, { maxGapMs: POLL }).store;
    }
    return { state, store };
  }

  it('leaves the clear delay out of the duration and the median', () => {
    const { store } = poll(30, (minute) => ({ pressure: minute === 2 ? 3.2 : 1.8 }));
    const event = store.events.find((item) => item.code === 'pressure_high')!;
    assert.equal(event.state, 'RESOLVED');
    assert.equal(event.observedMs, 0, 'one reading');
    assert.equal(eventMedian(event), 3.2);
    assert.equal(event.extreme, 3.2);
  });

  it('leaves the hysteresis out: only the readings under the minimum count', () => {
    const { store } = poll(30, (minute) => ({ pressure: minute < 5 ? 0.8 : 1.02 }));
    const event = openEvent(store, 1, 'pressure_low')!;
    assert.equal(event.observedMs, 4 * MINUTE);
    assert.equal(eventMedian(event), 0.8);
  });

  it('does not count the calm days of a rule over several days', () => {
    let { state, store } = poll(1, () => ({}));
    state = { ...state, cycleDays: ['2026-12-14', '2026-12-15', '2026-12-16'] };
    ({ state, store } = poll(180, () => ({ today: '2026-12-16' }), { state, store }, 1));
    const event = openEvent(store, 1, 'short_cycling')!;
    assert.equal(event.variant, 'short_cycle_days');
    assert.equal(event.observedMs, 0);
    assert.equal(eventMedian(event), null);
  });

  it('records an anomaly in its confirmation delay as a candidate, dropped when it does not last', () => {
    let run = poll(3, () => ({ flow: 2 }));
    assert.deepEqual(run.store.events.map((event) => [event.code, event.state]), [['circulation', 'CANDIDATE']]);
    run = poll(1, () => ({}), run, 3);
    assert.deepEqual(run.store.events, []);
  });

  it('turns a confirmed candidate into the problem, from its first reading, and tells it once', () => {
    const { state, store } = poll(5, () => ({ flow: 2 }));
    const time = START + 5 * MINUTE;
    const result = checkHealth(state, {
      time, lastContact: time, pressure: 1.8, flow: 2, pumpRunning: true, compressorRunning: false, defrosting: false, cooling: false, waterOut: 39, waterIn: 32, waterTarget: 36, maxGapMs: POLL,
    }, DEFAULT_HEALTH_SETTINGS);
    const update = applyHealth(store, 1, time, result, { maxGapMs: POLL });
    assert.deepEqual(update.changes.map((item) => [item.change, item.event.state]), [['opened', 'ACTIVE']]);
    assert.equal(update.changes[0]!.event.firstSeen, START);
    assert.equal(notificationFor('opened', update.changes[0]!.event), 'opened');
  });

  it('keeps a closed record when a candidate comes to nothing, and comes back to it when confirmed', () => {
    let run = poll(10, () => ({ flow: 2 }));
    run = poll(5, () => ({}), run, 10);
    const closed = () => run.store.events.filter((event) => event.state === 'RESOLVED');
    assert.equal(closed().length, 1);
    run = poll(2, () => ({ flow: 2 }), run, 15);
    run = poll(1, () => ({}), run, 17);
    assert.equal(run.store.events.length, 1);
    assert.equal(closed().length, 1);
    run = poll(10, () => ({ flow: 2 }), run, 18);
    assert.equal(run.store.events.length, 1);
    assert.equal(run.store.events[0]!.occurrences, 2);
    assert.equal(run.store.events[0]!.state, 'ACTIVE');
  });

  it('puts the protection trips of the catalogue at level 1', () => {
    for (const code of [2, 45, 47, 48, 70, 72, 75, 76, 83]) {
      assert.equal(applyAlarm(emptyEventStore(), 1, START, code).store.events[0]!.level, 1, `alarm ${code}`);
    }
    assert.equal(applyAlarm(emptyEventStore(), 1, START, 11).store.events[0]!.level, 2);
  });
});
