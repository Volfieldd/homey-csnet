/*
 * Helvetica and Helvetica-Bold, the two standard PDF fonts the report uses: the glyph
 * widths of Adobe's Core 14 metrics in WinAnsiEncoding (cp1252), so that wrapping and
 * right alignment are exact, and the mapping of everything else to something printable.
 */

/** Widths (1/1000 of the size) of the bytes 32..255; 0: no glyph at that code. */
const REGULAR: readonly number[] = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // 32
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, // 48
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, // 64
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, // 80
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // 96
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0, // 112
  556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, // 128
  0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 500, // 144
  278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, // 160
  400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, // 176
  667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, // 192
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, // 208
  556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, // 224
  556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500, // 240
];

const BOLD: readonly number[] = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, // 32
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, // 48
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, // 64
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, // 80
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, // 96
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0, // 112
  556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, // 128
  0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 556, // 144
  278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, // 160
  400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, // 176
  722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, // 192
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, // 208
  556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, // 224
  611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556, // 240
];

/** The cp1252 characters between 128 and 159. */
const HIGH: ReadonlyMap<string, number> = new Map([
  ['€', 128], ['‚', 130], ['ƒ', 131], ['„', 132], ['…', 133], ['†', 134], ['‡', 135], ['ˆ', 136],
  ['‰', 137], ['Š', 138], ['‹', 139], ['Œ', 140], ['Ž', 142], ['‘', 145], ['’', 146], ['“', 147],
  ['”', 148], ['•', 149], ['–', 150], ['—', 151], ['˜', 152], ['™', 153], ['š', 154], ['›', 155],
  ['œ', 156], ['ž', 158], ['Ÿ', 159],
]);

/** Characters cp1252 does not have, written with ones it has. */
const SUBSTITUTES: ReadonlyMap<string, string> = new Map([
  ['≥', '>='], ['≤', '<='], ['→', '->'], ['←', '<-'], ['↔', '<->'], ['⇒', '=>'], ['↑', '^'], ['↓', 'v'],
  ['Δ', 'delta '], ['∆', 'delta '], ['≈', '~'], ['≠', '!='], ['\u2212', '-'], ['\u2010', '-'], ['\u2011', '-'],
  ['\u2012', '-'], ['\u2015', '—'], ['\u2044', '/'], ['\u202f', '\u00a0'], ['\u2007', '\u00a0'],
  ['\u2002', ' '], ['\u2003', ' '], ['\u2004', ' '], ['\u2005', ' '], ['\u2006', ' '], ['\u2008', ' '],
  ['\u2009', ' '], ['\u200a', ' '], ['\u200b', ''], ['\u200c', ''], ['\u200d', ''], ['\ufe0f', ''], ['\ufeff', ''],
  ['ł', 'l'], ['Ł', 'L'], ['đ', 'd'], ['ı', 'i'], ['✓', 'v'], ['✔', 'v'], ['✗', 'x'], ['✘', 'x'], ['⚠', '!'],
  ['∑', 'sum'], ['√', 'sqrt'], ['∞', 'inf'], ['μ', 'µ'],
]);

const isNative = (char: string): boolean => {
  const code = char.codePointAt(0)!;
  return (code >= 32 && code <= 126) || (code >= 160 && code <= 255) || HIGH.has(char);
};

function printable(char: string): string {
  if (isNative(char) || char === '\n') return char;
  if (char === '\t') return ' ';
  const substitute = SUBSTITUTES.get(char);
  if (substitute !== undefined) return substitute;
  if (/[\p{Cc}\p{Cf}\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u20e3]/u.test(char)) return '';
  const plain = char.normalize('NFKD').replace(/\p{M}/gu, '');
  if (plain === '') return '';
  return [...plain].every(isNative) ? plain : '?';
}

/** The text with only characters the fonts can print ('\n' is kept for wrapping). */
export function toPrintable(text: string): string {
  let out = '';
  let dropped = false;
  for (const char of text.normalize('NFC')) {
    const written = printable(char);
    if (written === '' && char !== '\r') dropped = true;
    out += written;
  }
  // A removed emoji leaves the spaces around it behind.
  return dropped ? out.replace(/ {2,}/g, ' ').trim() : out;
}

/** The cp1252 bytes of a text. */
export function encodeWinAnsi(text: string): number[] {
  return [...toPrintable(text).replace(/\n/g, ' ')].map((char) => HIGH.get(char) ?? char.codePointAt(0)!);
}

/** Width in points of one line of text. */
export function textWidth(text: string, size: number, bold = false): number {
  const widths = bold ? BOLD : REGULAR;
  return (encodeWinAnsi(text).reduce((sum, byte) => sum + (widths[byte - 32] ?? 0), 0) * size) / 1000;
}

/**
 * The lines of a text no wider than `maxWidth`, broken at spaces (never at a non-breaking
 * one) and at new lines; a word wider than the line is cut. Always at least one line.
 */
export function wrapText(text: string, maxWidth: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  for (const paragraph of toPrintable(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ').filter((part) => part !== '')) {
      const joined = line === '' ? word : `${line} ${word}`;
      if (textWidth(joined, size, bold) <= maxWidth) {
        line = joined;
        continue;
      }
      if (line !== '') lines.push(line);
      line = '';
      for (const char of word) {
        if (line !== '' && textWidth(line + char, size, bold) > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** One line no wider than `maxWidth`, cut with an ellipsis if need be. */
export function fitText(text: string, maxWidth: number, size: number, bold = false): string {
  let line = toPrintable(text).replace(/\n/g, ' ');
  if (textWidth(line, size, bold) <= maxWidth) return line;
  while (line !== '' && textWidth(`${line}…`, size, bold) > maxWidth) line = line.slice(0, -1);
  return `${line.trimEnd()}…`;
}
