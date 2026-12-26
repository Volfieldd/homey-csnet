/*
 * The CSV exports of a report: semicolons, a byte order mark for spreadsheets, and no
 * cell a spreadsheet would run as a formula.
 */

export type CsvValue = string | number | null;

const SEPARATOR = ';';

/** One cell: a number as it is, a text quoted when needed and never a formula. */
export function csvCell(value: CsvValue): string {
  if (value === null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  // eslint-disable-next-line no-control-regex
  let text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ');
  // a tab, a line break or a full width sign at the start is read as a formula too
  if (/^[\t\r\n]|^\s*[=+\-@\uff1d\uff0b\uff0d\uff20]/.test(text)) text = `'${text}`;
  return /[;"\r\n\t]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One line, ended. */
export const csvRow = (row: readonly CsvValue[]): string => `${row.map(csvCell).join(SEPARATOR)}\r\n`;

export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  return `\uFEFF${[header, ...rows].map(csvRow).join('')}`;
}
