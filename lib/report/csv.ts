/*
 * The CSV exports of a report, as a spreadsheet of the reader's language opens them:
 * semicolons and decimal commas, or commas and decimal points in English; a byte order
 * mark, and no cell a spreadsheet would run as a formula.
 */
import { decimalOf } from './comments.js';

export type CsvValue = string | number | null;

export interface CsvDialect {
  separator: ';' | ',';
  decimal: '.' | ',';
}

export function csvDialect(language: string): CsvDialect {
  const decimal = decimalOf(language);
  return { separator: decimal === ',' ? ';' : ',', decimal };
}

const ENGLISH = csvDialect('en');

/** One cell: a number with the dialect's decimal mark, a text quoted when needed and never a formula. */
export function csvCell(value: CsvValue, dialect: CsvDialect = ENGLISH): string {
  if (value === null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value).replace('.', dialect.decimal) : '';
  // eslint-disable-next-line no-control-regex
  let text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ');
  // a tab, a line break or a full width sign at the start is read as a formula too
  if (/^[\t\r\n]|^\s*[=+\-@\uff1d\uff0b\uff0d\uff20]/.test(text)) text = `'${text}`;
  return text.includes(dialect.separator) || /["\r\n\t]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One line, ended. */
export const csvRow = (row: readonly CsvValue[], dialect: CsvDialect = ENGLISH): string => (
  `${row.map((value) => csvCell(value, dialect)).join(dialect.separator)}\r\n`);

export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[], dialect: CsvDialect = ENGLISH): string {
  return `\uFEFF${[header, ...rows].map((row) => csvRow(row, dialect)).join('')}`;
}
