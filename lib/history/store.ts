/*
 * The long history: per heat pump, the 15 minute buckets (one file per UTC day) and one
 * daily digest per day (any JSON, computed elsewhere; the day is the caller's).
 *
 * Files are replaced atomically (temporary file, then rename), an unreadable one is left
 * out, and nothing here throws while recording: a full disk must not stop the
 * monitoring. The folder must be as hard to guess as the journal's (/userdata/ is served
 * without signing in).
 */
import { join } from 'node:path';
import {
  addSample, bucketOf, buildQuarters, storedQuarterState, type QuarterState,
} from './quarters.js';
import {
  DEFAULT_RETENTION, filesToDelete, isDay, NODE_FS, type DatedFile, type FileOps, type Retention,
} from './retention.js';
import { parseCsv } from './schema.js';
import type { QuarterBucket, Sample } from './types.js';

const FILE = /^([qd])-(\d{4}-\d{2}-\d{2})\.json$/;
const UNIT_FOLDER = /^u(\d+)$/;
/** The bucket in progress, kept over a restart. */
const PENDING = 'pending.json';
/** Closed buckets kept in memory while they cannot be written (two days of one unit). */
const MAX_WAITING = 192;

export interface HistoryOptions {
  retention?: Retention;
  fs?: Partial<FileOps>;
  /** Told of what could not be done; the history never throws while recording. */
  error?: (message: string, err: unknown) => void;
}

/** What the journal offers to rebuild the buckets from. */
export interface DaySource {
  days(): Promise<string[]>;
  read(day: string): Promise<string | null>;
}

export interface HistoryUsage {
  quarters: number;
  digests: number;
  total: number;
  files: number;
}

interface StoredFile {
  path: string;
  kind: 'q' | 'd';
  day: string;
}

interface UnitMemory {
  state: QuarterState | null;
  /** Closed buckets not yet on the disk. */
  waiting: QuarterBucket[];
}

const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const missing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOENT';
const validUnit = (unit: number) => Number.isSafeInteger(unit) && unit >= 0;

function isBucket(value: unknown): value is QuarterBucket {
  const bucket = value as QuarterBucket | null;
  return typeof bucket === 'object' && bucket !== null && Number.isFinite(bucket.time) && Number.isFinite(bucket.n)
    && typeof bucket.metrics === 'object' && bucket.metrics !== null;
}

export class HistoryStore {

  private readonly folder: string;
  private readonly fs: FileOps;
  private readonly error: (message: string, err: unknown) => void;
  private retention: Retention;
  /** Writes one at a time: a day file is read, then replaced. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly memory = new Map<number, UnitMemory>();
  private purgedOn = '';

  constructor(folder: string, options: HistoryOptions = {}) {
    this.folder = folder;
    this.fs = { ...NODE_FS, ...options.fs };
    this.error = options.error ?? (() => undefined);
    this.retention = options.retention ?? { ...DEFAULT_RETENTION };
  }

  configure(retention: Retention): void {
    this.retention = retention;
    this.purgedOn = '';
  }

  /** Count a sample; write the bucket it ends, and purge once a day. Never throws. */
  record(sample: Sample): Promise<void> {
    return this.enqueue(async () => {
      if (!validUnit(sample.unit)) return;
      const memory = await this.unitMemory(sample.unit);
      const { state, closed } = addSample(memory.state, sample);
      memory.state = state;
      if (!closed) return;
      memory.waiting.push(closed);
      if (memory.waiting.length > MAX_WAITING) memory.waiting.shift();
      // make room first: the disk may be full of days past their time
      await this.purgeOnce(utcDay(sample.time));
      await this.writeWaiting(sample.unit, memory);
    }, undefined, 'Could not record the history');
  }

  /** Write what is in memory, the bucket in progress included: call before the app stops. */
  flush(): Promise<void> {
    return this.enqueue(async () => {
      for (const [unit, memory] of this.memory) {
        try {
          if (memory.state) {
            await this.replace(this.path(unit, PENDING), JSON.stringify(memory.state));
            await this.writeBuckets(unit, [bucketOf(memory.state)]);
          }
          await this.writeWaiting(unit, memory);
        } catch (err) {
          this.error('Could not save the history', err);
        }
      }
    }, undefined, 'Could not save the history');
  }

  /**
   * Add buckets; of two of the same quarter, the one with more readings is kept (the
   * newer when equal). False when they could not all be written.
   */
  saveQuarters(unit: number, buckets: readonly QuarterBucket[]): Promise<boolean> {
    return this.enqueue(async () => {
      if (!validUnit(unit)) return false;
      await this.writeBuckets(unit, buckets);
      return true;
    }, false, 'Could not write the history');
  }

  /** Rebuild the buckets from the journal, one day of rows at a time. Returns the days read. */
  async importJournal(journal: DaySource): Promise<number> {
    let read = 0;
    for (const day of (await journal.days()).reverse()) {
      const csv = await journal.read(day);
      if (csv === null) continue;
      const samples = parseCsv(csv);
      for (const unit of new Set(samples.map((sample) => sample.unit))) {
        await this.saveQuarters(unit, buildQuarters(samples, unit));
      }
      read++;
    }
    return read;
  }

  /** The buckets of [from, to[, one UTC day at a time, oldest first. */
  async* eachQuarterDay(unit: number, from: number, to: number): AsyncGenerator<QuarterBucket[]> {
    if (!validUnit(unit) || !(to > from)) return;
    for (const day of await this.daysOf(unit, 'q')) {
      // the times of a day are compared as numbers: from and to may be infinite
      const start = Date.parse(`${day}T00:00:00Z`);
      if (start >= to || start + 86_400_000 <= from) continue;
      const buckets = (await this.buckets(unit, day).catch(() => [])).filter((bucket) => bucket.time >= from && bucket.time < to);
      if (buckets.length > 0) yield buckets;
    }
  }

  async readQuarters(unit: number, from: number, to: number): Promise<QuarterBucket[]> {
    const buckets: QuarterBucket[] = [];
    for await (const day of this.eachQuarterDay(unit, from, to)) buckets.push(...day);
    return buckets;
  }

  /** Keep a day's digest, replacing an earlier one. False when it could not be written. */
  saveDigest(unit: number, day: string, digest: unknown): Promise<boolean> {
    return this.enqueue(async () => {
      const text = JSON.stringify(digest) as string | undefined;
      if (!validUnit(unit) || !isDay(day) || text === undefined) return false;
      await this.replace(this.path(unit, `d-${day}.json`), text);
      return true;
    }, false, 'Could not write the daily digest');
  }

  /** A day's digest, or null without a readable one. */
  async readDigest(unit: number, day: string): Promise<unknown> {
    if (!validUnit(unit) || !isDay(day)) return null;
    try {
      return JSON.parse(String(await this.fs.readFile(this.path(unit, `d-${day}.json`), 'utf8'))) as unknown;
    } catch {
      return null;
    }
  }

  /** The days with a digest, oldest first. */
  digestDays(unit: number): Promise<string[]> {
    return this.daysOf(unit, 'd');
  }

  /** The units with a history. */
  async units(): Promise<number[]> {
    const names = await this.fs.readdir(this.folder).catch(() => [] as string[]);
    return names.flatMap((name) => {
      const match = UNIT_FOLDER.exec(name);
      return match ? [Number(match[1])] : [];
    }).sort((a, b) => a - b);
  }

  /** Remove what is past its retention, then the oldest days over the size cap. */
  purge(today: string): Promise<void> {
    return this.enqueue(() => this.purgeNow(today), undefined, 'Could not purge the history');
  }

  async usage(): Promise<HistoryUsage> {
    const usage = {
      quarters: 0, digests: 0, total: 0, files: 0,
    };
    for (const unit of await this.units()) {
      for (const file of await this.filesOf(unit)) {
        const bytes = await this.sizeOf(file.path);
        usage[file.kind === 'q' ? 'quarters' : 'digests'] += bytes;
        usage.total += bytes;
        usage.files++;
      }
    }
    return usage;
  }

  /** Delete the whole history. */
  clear(): Promise<void> {
    const run = this.queue.then(async () => {
      this.memory.clear();
      this.purgedOn = '';
      await this.fs.rm(this.folder, { recursive: true, force: true });
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private enqueue<T>(task: () => Promise<T>, otherwise: T, message: string): Promise<T> {
    const run = this.queue.then(task).catch((err) => {
      this.error(message, err);
      return otherwise;
    });
    this.queue = run;
    return run;
  }

  private path(unit: number, name: string): string {
    return join(this.folder, `u${unit}`, name);
  }

  private async unitMemory(unit: number): Promise<UnitMemory> {
    let memory = this.memory.get(unit);
    if (!memory) {
      let state: QuarterState | null = null;
      try {
        state = storedQuarterState(JSON.parse(String(await this.fs.readFile(this.path(unit, PENDING), 'utf8'))));
      } catch {
        // none, or unreadable: start a new bucket
      }
      memory = { state: state?.unit === unit ? state : null, waiting: [] };
      this.memory.set(unit, memory);
    }
    return memory;
  }

  private async writeWaiting(unit: number, memory: UnitMemory): Promise<void> {
    if (memory.waiting.length === 0) return;
    await this.writeBuckets(unit, memory.waiting);
    memory.waiting = [];
  }

  /** A day's buckets; none without a file or with a corrupted one. Throws on a disk error. */
  private async buckets(unit: number, day: string): Promise<QuarterBucket[]> {
    let text: string;
    try {
      text = String(await this.fs.readFile(this.path(unit, `q-${day}.json`), 'utf8'));
    } catch (err) {
      if (missing(err)) return [];
      throw err;
    }
    try {
      const { buckets } = JSON.parse(text) as { buckets?: unknown };
      return Array.isArray(buckets) ? buckets.filter(isBucket) : [];
    } catch {
      return [];
    }
  }

  private async writeBuckets(unit: number, buckets: readonly QuarterBucket[]): Promise<void> {
    const days = new Map<string, QuarterBucket[]>();
    for (const bucket of buckets) {
      const day = utcDay(bucket.time);
      days.set(day, [...days.get(day) ?? [], bucket]);
    }
    for (const [day, added] of days) {
      const byTime = new Map((await this.buckets(unit, day)).map((bucket) => [bucket.time, bucket]));
      for (const bucket of added) {
        const previous = byTime.get(bucket.time);
        if (!previous || bucket.n >= previous.n) byTime.set(bucket.time, bucket);
      }
      const sorted = [...byTime.values()].sort((a, b) => a.time - b.time);
      await this.replace(this.path(unit, `q-${day}.json`), JSON.stringify({ version: 1, buckets: sorted }));
    }
  }

  /** Write a file whole, or leave the previous one. */
  private async replace(path: string, text: string): Promise<void> {
    await this.fs.mkdir(join(path, '..'), { recursive: true });
    const temporary = `${path}.tmp`;
    try {
      await this.fs.writeFile(temporary, text, { encoding: 'utf8', flush: true });
      await this.fs.rename(temporary, path);
    } catch (err) {
      await this.fs.rm(temporary, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  private async filesOf(unit: number): Promise<StoredFile[]> {
    const names = await this.fs.readdir(join(this.folder, `u${unit}`)).catch(() => [] as string[]);
    return names.flatMap((name) => {
      const match = FILE.exec(name);
      return match ? [{ path: this.path(unit, name), kind: match[1] as 'q' | 'd', day: match[2]! }] : [];
    });
  }

  private async daysOf(unit: number, kind: 'q' | 'd'): Promise<string[]> {
    if (!validUnit(unit)) return [];
    return (await this.filesOf(unit)).filter((file) => file.kind === kind).map((file) => file.day).sort();
  }

  private sizeOf(path: string): Promise<number> {
    return this.fs.stat(path).then((info) => Number(info.size), () => 0);
  }

  private async purgeOnce(today: string): Promise<void> {
    if (this.purgedOn === today) return;
    await this.purgeNow(today).catch((err) => this.error('Could not purge the history', err));
  }

  private async purgeNow(today: string): Promise<void> {
    const files: DatedFile[] = [];
    for (const unit of await this.units()) {
      // a temporary file left by a stop in the middle of a write
      for (const name of await this.fs.readdir(join(this.folder, `u${unit}`)).catch(() => [] as string[])) {
        if (name.endsWith('.tmp')) await this.fs.rm(this.path(unit, name), { force: true });
      }
      for (const file of await this.filesOf(unit)) {
        files.push({
          path: file.path,
          day: file.day,
          bytes: await this.sizeOf(file.path),
          keepDays: file.kind === 'q' ? this.retention.quarterDays : this.retention.digestDays,
        });
      }
    }
    for (const file of filesToDelete(files, today, this.retention.historyMaxBytes)) {
      await this.fs.rm(file.path, { force: true });
    }
    this.purgedOn = today;
  }

}
