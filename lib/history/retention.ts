/*
 * How long the history is kept and how much room it may take: the limits, which days go
 * (too old first, then the oldest until the size cap is met, never today's), and a size
 * estimate from measured figures.
 */
import {
  appendFile, mkdir, open, readdir, readFile, rename, rm, stat, writeFile,
} from 'node:fs/promises';

/** The file operations of the journal and the store; tests inject failures through it. */
export const NODE_FS = {
  appendFile, mkdir, open, readdir, readFile, rename, rm, stat, writeFile,
};
export type FileOps = typeof NODE_FS;

const MB = 1024 * 1024;
const DAY_MS = 86_400_000;

export interface Retention {
  /** Days of minute rows. */
  journalDays: number;
  /** Days of 15 minute buckets. */
  quarterDays: number;
  /** Days of daily digests. */
  digestDays: number;
  journalMaxBytes: number;
  /** Buckets and digests together. */
  historyMaxBytes: number;
}

export const RETENTION_DAYS = { min: 7, max: 400 } as const;
export const RETENTION_BYTES = { min: 10 * MB, max: 1024 * MB } as const;

export const DEFAULT_RETENTION: Readonly<Retention> = {
  journalDays: 90,
  quarterDays: 400,
  digestDays: 400,
  journalMaxBytes: 256 * MB,
  historyMaxBytes: 200 * MB,
};

function bound(value: unknown, fallback: number, { min, max }: { min: number; max: number }): number {
  const n = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

/** Settings as the user typed them, brought within the limits; unreadable ones give the default. */
export function resolveRetention(input: Partial<Record<keyof Retention, unknown>> = {}): Retention {
  return {
    journalDays: bound(input.journalDays, DEFAULT_RETENTION.journalDays, RETENTION_DAYS),
    quarterDays: bound(input.quarterDays, DEFAULT_RETENTION.quarterDays, RETENTION_DAYS),
    digestDays: bound(input.digestDays, DEFAULT_RETENTION.digestDays, RETENTION_DAYS),
    journalMaxBytes: bound(input.journalMaxBytes, DEFAULT_RETENTION.journalMaxBytes, RETENTION_BYTES),
    historyMaxBytes: bound(input.historyMaxBytes, DEFAULT_RETENTION.historyMaxBytes, RETENTION_BYTES),
  };
}

/** The day `days` before this one (YYYY-MM-DD). */
export function daysBefore(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

export function isDay(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export interface DatedFile {
  path: string;
  /** YYYY-MM-DD */
  day: string;
  bytes: number;
  /** Retention of this kind of file, in days, today included. */
  keepDays: number;
}

/**
 * The files to delete: those past their retention, then whole days, oldest first, until
 * the rest fits in `maxBytes`. Today's files (and later ones) are never taken for room.
 */
export function filesToDelete(files: readonly DatedFile[], today: string, maxBytes: number): DatedFile[] {
  const expired = files.filter((file) => file.day < daysBefore(today, file.keepDays - 1));
  const gone = new Set(expired);
  const kept = files.filter((file) => !gone.has(file)).sort((a, b) => a.day.localeCompare(b.day));
  let total = kept.reduce((sum, file) => sum + file.bytes, 0);
  const over: DatedFile[] = [];
  let day = '';
  for (const file of kept) {
    // a day goes entirely once one of its files must go
    if (file.day >= today || (total <= maxBytes && file.day !== day)) break;
    day = file.day;
    total -= file.bytes;
    over.push(file);
  }
  return [...expired, ...over];
}

/**
 * Bytes per unit and per day, measured on synthetic readings (a row a minute, every
 * column filled; see test/history.test.ts). A digest (lib/analytics/digest.ts) grows with
 * the runs and events of its day.
 */
export const BYTES_PER_UNIT_DAY = {
  journal: 600_000,
  quarters: 85_000,
  digest: 20_000,
} as const;

export interface SizeEstimate {
  /** Bytes the chosen durations would take, before any cap. */
  journal: number;
  quarters: number;
  digests: number;
  total: number;
  /** A cap is reached: the oldest days will go before the end of their retention. */
  capped: boolean;
}

export function estimateSize(retention: Retention, units = 1, pollIntervalMs = 60_000): SizeEstimate {
  const perMinute = 60_000 / Math.max(60_000, pollIntervalMs);
  const journal = Math.round(retention.journalDays * units * BYTES_PER_UNIT_DAY.journal * perMinute);
  const quarters = retention.quarterDays * units * BYTES_PER_UNIT_DAY.quarters;
  const digests = retention.digestDays * units * BYTES_PER_UNIT_DAY.digest;
  return {
    journal,
    quarters,
    digests,
    total: journal + quarters + digests,
    capped: journal > retention.journalMaxBytes || quarters + digests > retention.historyMaxBytes,
  };
}
