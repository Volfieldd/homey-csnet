/*
 * The daily summaries, built from the minute journal as each day ends, so that a report
 * made months later still has the starts, run times and energy of days the journal no
 * longer holds. One day in memory at a time, the event loop running in between.
 *
 * Worked out and stored as the report does (lib/report/collect.ts), which reads them back.
 */
import { parseCsv } from '../history/schema.js';
import type { HistoryStore } from '../history/store.js';
import type { Sample } from '../history/types.js';
import type { Journal } from '../journal.js';
import type { UnitProfile } from '../manufacturer/types.js';
import { zoneOf } from '../report/chartData.js';
import {
  limitsOf, reportDigest, shortCyclingConfig, storedForm,
} from '../report/collect.js';
import type { ReportSources } from '../report/request.js';
import { addDays } from './days.js';

/** Readings of the day before kept so that nothing is lost at midnight. */
const CONTEXT = 200;

export interface DigestSources {
  journal: Journal;
  history: HistoryStore;
  timeZone: string;
  profileOf(unit: number): UnitProfile;
  shortCyclingOf?(unit: number): ReportSources['shortCycling'];
  /** False once the data was deleted. */
  keep(): boolean;
  error(message: string, err: unknown): void;
}

async function samplesOf(journal: Journal, day: string): Promise<Sample[]> {
  const csv = await journal.read(day);
  return csv === null ? [] : parseCsv(csv);
}

/**
 * Sum up the journal's days after `after` and before `today` that have no summary yet,
 * oldest first; `done` is told each day finished. Stops at the first write that fails.
 */
export async function digestJournalDays(
  sources: DigestSources,
  after: string,
  today: string,
  done: (day: string) => void,
): Promise<void> {
  const {
    journal, history, profileOf, shortCyclingOf, keep, error,
  } = sources;
  const zone = zoneOf(sources.timeZone);
  const days = (await journal.days()).filter((day) => day > after && day < today).reverse();
  let previous: { day: string; samples: Sample[] } = { day: '', samples: [] };
  for (const day of days) {
    const samples = await samplesOf(journal, day);
    const before = addDays(day, -1);
    for (const unit of new Set(samples.map((sample) => sample.unit))) {
      if (await history.readDigest(unit, day) !== null) continue;
      const context = previous.day === before ? previous.samples : (await samplesOf(journal, before)).slice(-CONTEXT * 4);
      let digest: unknown;
      try {
        const limits = limitsOf({ unitProfile: profileOf(unit) } as ReportSources);
        const { pressureRange, flowRange, flowMinLpm } = limits;
        digest = storedForm(reportDigest(samples.filter((sample) => sample.unit === unit), {
          day,
          dayEnd: zone.startOf(addDays(day, 1)),
          context: context.filter((sample) => sample.unit === unit).slice(-CONTEXT),
          pressureRange,
          flowRange,
          flowMinLpm,
          shortCycling: shortCyclingConfig(shortCyclingOf?.(unit)),
        }, limits), limits);
      } catch (err) {
        error(`Could not sum up ${day}`, err);
        continue;
      }
      if (!keep() || !await history.saveDigest(unit, day, digest)) return;
    }
    if (!keep()) return;
    done(day);
    previous = { day, samples: samples.slice(-CONTEXT * 4) };
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}
