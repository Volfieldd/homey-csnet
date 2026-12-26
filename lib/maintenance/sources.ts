/*
 * What a report is built from (lib/report/request.ts): the journal, the history, the event
 * log and the interventions of one unit.
 */
import { parseCsv } from '../history/schema.js';
import type { HistoryStore } from '../history/store.js';
import type { QuarterBucket } from '../history/types.js';
import type { Journal } from '../journal.js';
import type { ObservedChange } from '../monitoring/interventions.js';
import type { ReportSources } from '../report/request.js';
import { addDays, dayStart, localDay } from './days.js';
import type { MaintenanceData } from './data.js';

export interface SourceContext extends Pick<ReportSources,
'unit' | 'unitName' | 'appVersion' | 'language' | 'timeZone' | 'units' | 't' | 'now' | 'journalEnabled' | 'pollIntervalMs' | 'unitProfile' | 'shortCycling'> {
  journal: Journal;
  history: HistoryStore;
  data: MaintenanceData;
  /** False once the data was deleted: what a report still running works out is dropped. */
  keep(): boolean;
}

/** `observedChanges`: the settings changes seen, kept longer than the minute journal. */
export function createSources(context: SourceContext): ReportSources & { observedChanges(): ObservedChange[] } {
  const {
    journal, history, data, keep, ...facts
  } = context;
  const { unit, timeZone } = facts;
  return {
    ...facts,
    journalDays: () => journal.days(),
    async readDay(day) {
      const csv = await journal.read(day);
      return csv === null ? [] : parseCsv(csv, unit);
    },
    async* quarterDays(from, to) {
      // the files are UTC days, the report's days are local
      let day = '';
      let buckets: QuarterBucket[] = [];
      for await (const chunk of history.eachQuarterDay(unit, dayStart(from, timeZone), dayStart(addDays(to, 1), timeZone))) {
        for (const bucket of chunk) {
          const local = localDay(bucket.time, timeZone);
          if (local !== day && buckets.length > 0) {
            yield { day, buckets };
            buckets = [];
          }
          day = local;
          buckets.push(bucket);
        }
      }
      if (buckets.length > 0) yield { day, buckets };
    },
    async readDigest(day) {
      const digest = await history.readDigest(unit, day);
      return digest === null ? null : JSON.stringify(digest);
    },
    async writeDigest(day, json) {
      if (!keep()) return;
      let digest: unknown;
      try {
        digest = JSON.parse(json);
      } catch {
        return;
      }
      await history.saveDigest(unit, day, digest);
    },
    digestDays: () => history.digestDays(unit),
    events: () => data.eventsOf(unit),
    interventions: () => data.interventionsOf(unit),
    observedChanges: () => data.observedChanges(unit),
  };
}
