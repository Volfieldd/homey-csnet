/*
 * A reading a minute of the heat pump, kept on Homey to check the cycle counts and to
 * compare settings afterwards: one CSV file a day, for JOURNAL_DAYS days by default.
 *
 * The first 28 columns are those of the first format; newer ones are only ever added
 * after them. A day file whose header differs from the current columns (the app was
 * updated during the day) is neither extended nor rewritten: the rest of the day goes to
 * YYYY-MM-DD.v2.csv, and read() gives back one CSV, mapped by column name.
 *
 * Not recorded, because CSNet Manager does not give them: pump_requested (no pump order),
 * pump_configured_speed (only the reported speed), protection_code (no protection field),
 * a source time for each value (last_contact is the only source time).
 *
 * Homey serves /userdata/ to anyone who knows a file's address, without signing in. The
 * files are therefore in a folder whose name cannot be guessed; they are exported
 * through the app's own API, which asks for a signed-in user.
 */
import { join } from 'node:path';
import {
  DEFAULT_RETENTION, daysBefore, filesToDelete, isDay, NODE_FS, type DatedFile, type FileOps,
} from './history/retention.js';

export { daysBefore };

export const JOURNAL_DAYS = DEFAULT_RETENTION.journalDays;

/** Value of the schema_version column of the rows written now. */
export const JOURNAL_SCHEMA_VERSION = 2;

export const JOURNAL_COLUMNS = [
  'time', 'unit', 'last_contact', 'phase', 'compressor', 'compressor_hz', 'compressor_a', 'water_out', 'water_in',
  'water_target', 'flow_l_min', 'pump_speed', 'outdoor', 'defrost', 'heat_kw', 'backup_heater', 'dhw_heater',
  'c1_status', 'c1_temperature', 'c1_target', 'c2_status', 'c2_temperature', 'c2_target',
  'dhw_status', 'dhw_temperature', 'dhw_target', 'dhw_boost', 'alarm_code',
  // schema 2
  'schema_version', 'water_pressure_bar', 'exchanger_out', 'discharge_temperature', 'evaporator_temperature',
  'gas_temperature', 'liquid_temperature', 'discharge_pressure_bar', 'suction_pressure_bar', 'pump_running', 'cooling',
  'electric_power_kw', 'electric_power_source', 'heat_power_source', 'electricity_total_kwh', 'heat_total_kwh',
  'electricity_today_kwh', 'heat_today_kwh', 'electricity_month_kwh', 'heat_month_kwh', 'cop_month', 'cop_year',
  'outdoor_average', 'dhw_temperature_top', 'dhw_temperature_bottom', 'dhw_antilegionella', 'heating_curve',
  'operating_mode', 'alarm_text', 'data_quality', 'acquisition_timestamp',
] as const;

export type JournalColumn = typeof JOURNAL_COLUMNS[number];
export type JournalRow = Partial<Record<JournalColumn, string | number | boolean | null>>;

const SEPARATOR = ';';
export const JOURNAL_HEADER = JOURNAL_COLUMNS.join(SEPARATOR);
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})(?:\.v([2-9]|[1-9]\d))?\.csv$/;
const MAX_VERSION = 99;
/** Enough to hold any header line. */
const HEADER_BYTES = 8192;

/**
 * Free text made safe for the file and for a spreadsheet: no separator, line break or
 * quote, and no leading = + - @ that would be run as a formula. A number is left alone.
 */
function cleanText(value: string): string {
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[;\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/"/g, '\'');
  return /^\s*[=+\-@]/.test(text) && !Number.isFinite(Number(text)) ? `'${text}` : text;
}

/** One line: an unknown value is left empty (never 0), a boolean is 1 or 0. */
export function journalLine(row: JournalRow): string {
  return JOURNAL_COLUMNS.map((column) => {
    const value = row[column];
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? '1' : '0';
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
    return cleanText(value);
  }).join(SEPARATOR);
}

/**
 * Day files of any format as one CSV with the current columns, rows mapped by the names
 * of their own header. A line that does not fit its header (cut short) is left out.
 */
export function mergeCsv(texts: readonly string[]): string {
  const rows: string[][] = [];
  for (const text of texts) {
    const lines = text.split('\n');
    // what follows the last line break is nothing, or a line cut while being written
    lines.pop();
    let columns: string[] | null = null;
    for (const raw of lines) {
      const line = raw.replace(/\r$/, '');
      if (line.startsWith(`time${SEPARATOR}`)) {
        columns = line.split(SEPARATOR);
        continue;
      }
      const cells = line.split(SEPARATOR);
      if (!columns || cells.length !== columns.length || line.includes('\u0000')) continue;
      const names = columns;
      rows.push(JOURNAL_COLUMNS.map((column) => {
        const index = names.indexOf(column);
        return index < 0 ? '' : cells[index] ?? '';
      }));
    }
  }
  // ISO times sort as text
  rows.sort((a, b) => (a[0]! < b[0]! ? -1 : Number(a[0]! > b[0]!)));
  return [JOURNAL_HEADER, ...rows.map((cells) => cells.join(SEPARATOR))].map((line) => `${line}\n`).join('');
}

export interface JournalOptions {
  /** Days kept, today included. */
  days?: number;
  /** Past this, the oldest days go (never today). */
  maxBytes?: number;
  fs?: Partial<FileOps>;
}

interface DayFile {
  name: string;
  day: string;
  version: number;
}

/** The daily files in one folder. */
export class Journal {

  private purgedOn = '';
  /** Writes one at a time: two heat pumps must not both write a new day's header. */
  private queue: Promise<void> = Promise.resolve();
  /** The file already checked to end a line and to have the current header. */
  private checked: string | null = null;
  private keepDays: number;
  private maxBytes: number;

  private readonly folder: string;
  private readonly fs: FileOps;

  constructor(folder: string, options: JournalOptions = {}) {
    this.folder = folder;
    this.fs = { ...NODE_FS, ...options.fs };
    this.keepDays = options.days ?? JOURNAL_DAYS;
    this.maxBytes = options.maxBytes ?? DEFAULT_RETENTION.journalMaxBytes;
  }

  /** Keep another duration or size; applied at the next purge. */
  configure({ days, maxBytes }: { days?: number; maxBytes?: number }): void {
    this.keepDays = days ?? this.keepDays;
    this.maxBytes = maxBytes ?? this.maxBytes;
    this.purgedOn = '';
  }

  /** Add a reading to its day's file, and drop the days now too old. */
  append(day: string, row: JournalRow): Promise<void> {
    const run = this.queue.then(async () => {
      await this.fs.mkdir(this.folder, { recursive: true });
      // a purge that fails must not lose the reading
      await this.purge(day).catch(() => undefined);
      const { path, prefix } = await this.target(day);
      try {
        await this.fs.appendFile(path, `${prefix}${journalLine(row)}\n`, 'utf8');
        this.checked = path;
      } catch (err) {
        // part of the line may have been written: look again next time
        this.checked = null;
        throw err;
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Remove the days past the retention, then the oldest over the size cap (once a day). */
  async purge(today: string): Promise<void> {
    if (this.purgedOn === today) return;
    for (const file of filesToDelete(await this.files(), today, this.maxBytes)) {
      await this.fs.rm(file.path, { force: true });
    }
    this.purgedOn = today;
  }

  /** The days recorded, newest first. */
  async days(): Promise<string[]> {
    return [...new Set((await this.list()).map((file) => file.day))].sort().reverse();
  }

  /** A day's readings as one CSV, or null when there is none. The day is checked: it names files. */
  async read(day: unknown): Promise<string | null> {
    if (!isDay(day)) return null;
    const files = (await this.list()).filter((file) => file.day === day).sort((a, b) => a.version - b.version);
    const texts: string[] = [];
    for (const file of files) {
      const text = await this.fs.readFile(join(this.folder, file.name), 'utf8').catch(() => null);
      if (text !== null) texts.push(String(text));
    }
    if (texts.length === 0) return null;
    return texts.length === 1 && texts[0]!.startsWith(`${JOURNAL_HEADER}\n`) ? texts[0]! : mergeCsv(texts);
  }

  /** Bytes taken on the disk. */
  async size(): Promise<number> {
    return (await this.files()).reduce((sum, file) => sum + file.bytes, 0);
  }

  /** Delete everything recorded. */
  clear(): Promise<void> {
    const run = this.queue.then(async () => {
      await this.fs.rm(this.folder, { recursive: true, force: true });
      this.checked = null;
      this.purgedOn = '';
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async list(): Promise<DayFile[]> {
    const names = await this.fs.readdir(this.folder).catch(() => [] as string[]);
    return names.flatMap((name) => {
      const match = DAY_FILE.exec(name);
      return match ? [{ name, day: match[1]!, version: Number(match[2] ?? 1) }] : [];
    });
  }

  private async files(): Promise<DatedFile[]> {
    const files: DatedFile[] = [];
    for (const { name, day } of await this.list()) {
      const path = join(this.folder, name);
      const bytes = await this.fs.stat(path).then((info) => Number(info.size), () => 0);
      files.push({
        path, day, bytes, keepDays: this.keepDays,
      });
    }
    return files;
  }

  /** The day's file to add to, and what to write before the row (header or line break). */
  private async target(day: string): Promise<{ path: string; prefix: string }> {
    for (let version = 1; version <= MAX_VERSION; version++) {
      const path = join(this.folder, version === 1 ? `${day}.csv` : `${day}.v${version}.csv`);
      const size = await this.fs.stat(path).then((info) => Number(info.size), (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return 0;
        throw err;
      });
      if (size === 0) return { path, prefix: `${JOURNAL_HEADER}\n` };
      if (path === this.checked) return { path, prefix: '' };
      const handle = await this.fs.open(path, 'r');
      try {
        const head = Buffer.alloc(Math.min(size, HEADER_BYTES));
        await handle.read(head, 0, head.length, 0);
        if (head.toString('utf8').startsWith(`${JOURNAL_HEADER}\n`)) {
          const last = Buffer.alloc(1);
          await handle.read(last, 0, 1, size - 1);
          return { path, prefix: last[0] === 0x0a ? '' : '\n' };
        }
      } finally {
        await handle.close();
      }
    }
    throw new Error(`No journal file can take the readings of ${day}`);
  }

}
