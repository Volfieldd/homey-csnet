import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  checkHealth, DEFAULT_HEALTH_SETTINGS, emptyHealthState, type HealthIssue, type HealthSample,
} from '../lib/health.js';
import { flowCards, storedFlowCards, type FlowCards } from '../lib/monitoring/flowCards.js';

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 16, 0, 0);

/** Poll the monitoring a minute at a time, and note when each card runs. */
function follow(minutes: number, pressure: (minute: number) => number) {
  let state = emptyHealthState();
  let cards: FlowCards = {};
  const run: [number, 'problem' | 'over', string][] = [];
  for (let minute = 0; minute < minutes; minute += 1) {
    const time = START + minute * MINUTE;
    const sample: HealthSample = {
      time,
      lastContact: time,
      pressure: pressure(minute),
      flow: 18.3,
      pumpRunning: true,
      compressorRunning: false,
      defrosting: false,
      cooling: false,
      waterOut: 39,
      waterIn: 32,
      waterTarget: 36,
      maxGapMs: 95_000,
    };
    const result = checkHealth(state, sample, DEFAULT_HEALTH_SETTINGS);
    state = result.state;
    const flows = flowCards(cards, time, {
      raised: result.raised, aggravated: result.aggravated, resolved: result.resolved, active: state.active, enabled: DEFAULT_HEALTH_SETTINGS.enabled,
    });
    // as after a restart of the app, the state comes back from the store
    cards = storedFlowCards(JSON.parse(JSON.stringify(flows.cards)));
    for (const issue of flows.problems) run.push([minute, 'problem', issue.check]);
    for (const issue of flows.over) run.push([minute, 'over', issue.check]);
  }
  return run;
}

const low = (run: ReturnType<typeof follow>) => run.filter((item) => item[2] === 'pressure_low').map(([minute, card]) => [minute, card]);

describe('problem Flow cards', () => {
  it('run once for a pressure hovering around its threshold, and once when it is over', () => {
    // 3 h of 2 minutes at 0.98 bar and 6 at 1.08, then refilled
    const run = follow(220, (minute) => {
      if (minute >= 180) return 1.5;
      return minute % 8 < 2 ? 0.98 : 1.08;
    });
    assert.deepEqual(low(run).map((item) => item[1]), ['problem', 'over']);
    assert.ok((low(run)[1]![0] as number) >= 180 + 15 - 6);
  });

  it('end a problem a quarter of an hour after it is resolved', () => {
    assert.deepEqual(low(follow(60, (minute) => (minute < 10 ? 0.8 : 1.5))), [[1, 'problem'], [30, 'over']]);
  });

  it('run again for what was told over and comes back for an hour', () => {
    const run = follow(200, (minute) => (minute < 10 || minute >= 60 ? 0.8 : 1.5));
    assert.deepEqual(low(run), [[1, 'problem'], [30, 'over'], [121, 'problem']]);
  });

  const issue = (level: 2 | 3): HealthIssue => ({
    check: 'circulation', severity: level === 2 ? 'problem' : 'warning', since: START, values: {}, level,
  });
  const poll = (change: Partial<Parameters<typeof flowCards>[2]>) => ({
    raised: [], aggravated: [], resolved: [], active: {}, enabled: DEFAULT_HEALTH_SETTINGS.enabled, ...change,
  });

  it('run again for a problem that got worse, and tell the end of one from an earlier version', () => {
    const first = flowCards({}, START, poll({ raised: [issue(3)], active: { circulation: issue(3) } }));
    assert.equal(first.problems.length, 1);
    const worse = flowCards(first.cards, START + MINUTE, poll({ aggravated: [issue(2)], active: { circulation: issue(2) } }));
    assert.equal(worse.problems.length, 1);
    const unknown = flowCards({}, START, poll({ resolved: [issue(2)] }));
    assert.equal(flowCards(unknown.cards, START + 15 * MINUTE, poll({})).over.length, 1);
  });

  it('forget a check turned off, and survive a corrupt state', () => {
    const { cards } = flowCards({}, START, poll({ raised: [issue(2)], active: { circulation: issue(2) } }));
    const off = { ...DEFAULT_HEALTH_SETTINGS.enabled, circulation: false };
    assert.deepEqual(flowCards(cards, START + MINUTE, poll({ enabled: off })).cards, {});
    for (const value of [null, 3, 'x', { circulation: { level: 9 } }]) assert.deepEqual(storedFlowCards(value), {});
  });
});
