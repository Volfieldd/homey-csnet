/*
 * When the "problem detected" and "problem over" Flow cards run. A value hovering around a
 * threshold raises and resolves the same problem again and again: the cards follow the
 * same rule as the notifications. An end is run once it has lasted, and what comes back
 * within a day runs nothing, unless it gets worse, or had been told over and lasts. A
 * problem that falls back to a repetition for the next visit has ended its episode too.
 *
 * Everything here is pure: the device keeps the state in its store.
 */

import {
  HEALTH_CHECKS, levelOf, type HealthCheck, type HealthIssue, type HealthLevel, type HealthState,
} from '../health.js';
import { PERSISTENT_MS, RENOTIFY_MS, RESOLVED_QUIET_MS } from './events.js';

/** What was run for one check. */
export interface FlowCard {
  /** The level and time of the last "problem detected". */
  level: HealthLevel;
  at: number;
  /** An end waiting to last; null when none is. */
  over: { time: number; issue: HealthIssue } | null;
  /** "Problem over" has run since `at`. */
  told: boolean;
  /** Its episode ended without "problem over": the check holds a repetition at a lower level. */
  ended?: boolean;
}

export type FlowCards = Partial<Record<HealthCheck, FlowCard>>;

export interface FlowPoll {
  raised: readonly HealthIssue[];
  aggravated: readonly HealthIssue[];
  resolved: readonly HealthIssue[];
  active: HealthState['active'];
  enabled: Readonly<Record<HealthCheck, boolean>>;
}

/** Take one poll: the problems to run each card for. */
export function flowCards(
  previous: FlowCards,
  time: number,
  poll: FlowPoll,
): { cards: FlowCards; problems: HealthIssue[]; over: HealthIssue[] } {
  const cards: FlowCards = { ...previous };
  const problems: HealthIssue[] = [];
  const over: HealthIssue[] = [];
  const run = (issue: HealthIssue) => {
    cards[issue.check] = {
      level: levelOf(issue), at: time, over: null, told: false,
    };
    problems.push(issue);
  };

  for (const issue of [...poll.raised, ...poll.aggravated]) {
    const card = cards[issue.check];
    const over24h = card !== undefined && (card.told || card.ended === true) && time - card.at >= RENOTIFY_MS;
    if (!card || levelOf(issue) < card.level || over24h) run(issue);
    else cards[issue.check] = { ...card, over: null };
  }
  for (const issue of poll.resolved) {
    // without a card: a problem raised by an earlier version, whose end is still news
    const card = cards[issue.check] ?? {
      level: levelOf(issue), at: 0, over: null, told: false,
    };
    if (!card.told) cards[issue.check] = { ...card, over: { time, issue } };
  }
  for (const check of HEALTH_CHECKS) {
    const card = cards[check];
    if (!card) continue;
    const active = poll.active[check];
    if (!poll.enabled[check]) {
      delete cards[check];
    } else if (card.over && !active && time - card.over.time >= RESOLVED_QUIET_MS) {
      over.push(card.over.issue);
      cards[check] = { ...card, over: null, told: true };
    } else if (active && active.values.recurrence !== undefined && levelOf(active) > card.level) {
      cards[check] = { ...card, ended: true };
    } else if (card.told && active && time - active.since >= PERSISTENT_MS) {
      run(active);
    }
  }
  return { cards, problems, over };
}

const record = (value: unknown): Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The state read back from the device store; anything malformed is left out. */
export function storedFlowCards(value: unknown): FlowCards {
  const cards: FlowCards = {};
  for (const check of HEALTH_CHECKS) {
    const {
      level, at, over, told, ended,
    } = record(record(value)[check]);
    if (!(level === 1 || level === 2 || level === 3 || level === 4) || !finite(at)) continue;
    const { time, issue } = record(over);
    const kept = record(issue);
    cards[check] = {
      level,
      at,
      over: finite(time) && kept.check === check && finite(kept.since) ? { time, issue: issue as HealthIssue } : null,
      told: told === true,
      ...(ended === true ? { ended } : {}),
    };
  }
  return cards;
}
