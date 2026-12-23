/*
 * A reading a minute of the heat pump, kept on Homey to check the cycle counts and to
 * compare settings afterwards: one CSV file a day, for JOURNAL_DAYS days.
 *
 * Homey serves /userdata/ to anyone who knows a file's address, without signing in. The
 * files are therefore in a folder whose name cannot be guessed; they are exported
 * through the app's own API, which asks for a signed-in user.
 */
import {
  appendFile, mkdir, readdir, readFile, rm, stat,
} from 'node:fs/promises';
import { join } from 'node:path';

export const JOURNAL_DAYS = 90;

export const JOURNAL_COLUMNS = [
  'time', 'unit', 'last_contact', 'phase', 'compressor', 'compressor_hz', 'compressor_a', 'water_out', 'water_in',
  'water_target', 'flow_l_min', 'pump_speed', 'outdoor', 'defrost', 'heat_kw', 'backup_heater', 'dhw_heater',
  'c1_status', 'c1_temperature', 'c1_target', 'c2_status', 'c2_temperature', 'c2_target',
  'dhw_status', 'dhw_temperature', 'dhw_target', 'dhw_boost', 'alarm_code',
] as const;

export type JournalRow = Partial<Record<typeof JOURNAL_COLUMNS[number], string | number | boolean | null>>;

const SEPARATOR = ';';
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.csv$/;

/** One line: an unknown value is left empty (never 0), a boolean is 1 or 0. */
export function journalLine(row: JournalRow): string {
  return JOURNAL_COLUMNS.map((column) => {
    const value = row[column];
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? '1' : '0';
    return String(value).replace(/[;\r\n]/g, ' ');
  }).join(SEPARATOR);
}

/** The day `days` before this one (YYYY-MM-DD). */
export function daysBefore(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

/** The daily files in one folder. */
export class Journal {

  private purgedOn = '';
  /** Writes one at a time: two heat pumps must not both write a new day's header. */
  private queue: Promise<void> = Promise.resolve();

  private readonly folder: string;

  constructor(folder: string) {
    this.folder = folder;
  }

  /** Add a reading to its day's file, and drop the days now too old. */
  append(day: string, row: JournalRow): Promise<void> {
    const run = this.queue.then(async () => {
      await mkdir(this.folder, { recursive: true });
      await this.purge(day);
      const path = this.path(day);
      const exists = await stat(path).then(() => true, () => false);
      const header = exists ? '' : `${JOURNAL_COLUMNS.join(SEPARATOR)}\n`;
      await appendFile(path, `${header}${journalLine(row)}\n`, 'utf8');
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Remove the files older than JOURNAL_DAYS before `today` (once a day). */
  async purge(today: string): Promise<void> {
    if (this.purgedOn === today) return;
    const oldest = daysBefore(today, JOURNAL_DAYS - 1);
    for (const day of await this.days()) {
      if (day < oldest) await rm(this.path(day), { force: true });
    }
    this.purgedOn = today;
  }

  /** The days recorded, newest first. */
  async days(): Promise<string[]> {
    const files = await readdir(this.folder).catch(() => [] as string[]);
    return files.flatMap((file) => DAY_FILE.exec(file)?.[1] ?? []).sort().reverse();
  }

  /** A day's file, or null when there is none. The day is checked: it names a file. */
  async read(day: unknown): Promise<string | null> {
    if (typeof day !== 'string' || !DAY_FILE.test(`${day}.csv`)) return null;
    return readFile(this.path(day), 'utf8').catch(() => null);
  }

  /** Delete everything recorded. */
  clear(): Promise<void> {
    const run = this.queue.then(() => rm(this.folder, { recursive: true, force: true }));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private path(day: string): string {
    return join(this.folder, `${day}.csv`);
  }

}
