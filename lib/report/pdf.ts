/* eslint-disable max-classes-per-file -- a page only exists within its document */
/*
 * A small PDF 1.4 writer for the maintenance report: A4 portrait pages, the standard
 * fonts Helvetica and Helvetica-Bold, vector shapes, dashes and clipping. No dependency
 * beyond node:zlib. Coordinates are in points from the top left corner of the page.
 */
import { deflateSync } from 'node:zlib';

import { encodeWinAnsi, textWidth } from './fonts.js';

export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;

export type Point = [number, number];

/** What can be drawn; colours are '#rrggbb'. The charts draw the same shapes into SVG. */
export type Shape =
  | {
    type: 'path'; points: Point[]; close?: boolean;
    fill?: string; stroke?: string; width?: number; dash?: number[];
  }
  | {
    type: 'rect'; x: number; y: number; w: number; h: number;
    fill?: string; stroke?: string; width?: number; dash?: number[];
  }
  | {
    type: 'circle'; cx: number; cy: number; r: number;
    fill?: string; stroke?: string; width?: number;
  }
  | {
    type: 'text'; x: number; y: number; text: string; size: number;
    bold?: boolean; colour?: string; anchor?: 'start' | 'middle' | 'end';
  }
  | { type: 'clip'; x: number; y: number; w: number; h: number; shapes: Shape[] };

/** What the document says about itself; the caller puts no personal data in it. */
export interface PdfInfo {
  title: string;
  language?: string;
  created?: Date;
}

const num = (value: number): string => {
  const rounded = Math.round(value * 100) / 100;
  return Number.isFinite(rounded) ? String(rounded === 0 ? 0 : rounded) : '0';
};

const channels = (colour: string): string => [1, 3, 5]
  .map((at) => num(Math.round((parseInt(colour.slice(at, at + 2), 16) / 255) * 1000) / 1000))
  .join(' ');

/** The bytes of a text as a PDF literal string. */
function literal(text: string): string {
  const escaped = encodeWinAnsi(text).map((byte) => {
    const char = String.fromCharCode(byte);
    return char === '(' || char === ')' || char === '\\' ? `\\${char}` : char;
  });
  return `(${escaped.join('')})`;
}

/** A text of the document information, in UTF-16 so that any language reads. */
function utf16(text: string): string {
  const units = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0'));
  return `<FEFF${units.join('').toUpperCase()}>`;
}

export class PdfPage {

  private readonly operators: string[] = [];

  draw(shapes: readonly Shape[]): void {
    for (const shape of shapes) this.shape(shape);
  }

  /** The page's content stream. */
  content(): string {
    return this.operators.join('\n');
  }

  private shape(shape: Shape): void {
    const y = (value: number) => num(PAGE_HEIGHT - value);
    if (shape.type === 'text') {
      const width = shape.anchor && shape.anchor !== 'start' ? textWidth(shape.text, shape.size, shape.bold) : 0;
      const x = shape.x - (shape.anchor === 'middle' ? width / 2 : width);
      this.operators.push(
        `BT /${shape.bold ? 'F2' : 'F1'} ${num(shape.size)} Tf ${channels(shape.colour ?? '#000000')} rg`
        + ` ${num(x)} ${y(shape.y)} Td ${literal(shape.text)} Tj ET`,
      );
      return;
    }
    if (shape.type === 'clip') {
      this.operators.push(`q ${num(shape.x)} ${y(shape.y + shape.h)} ${num(shape.w)} ${num(shape.h)} re W n`);
      this.draw(shape.shapes);
      this.operators.push('Q');
      return;
    }
    if (!shape.fill && !shape.stroke) return;
    const state: string[] = [];
    if (shape.fill) state.push(`${channels(shape.fill)} rg`);
    if (shape.stroke) {
      const dash = shape.type !== 'circle' && shape.dash ? shape.dash.map(num).join(' ') : '';
      state.push(`${channels(shape.stroke)} RG ${num(shape.width ?? 1)} w [${dash}] 0 d 1 j`);
    }
    let path: string;
    let close = false;
    if (shape.type === 'rect') {
      path = `${num(shape.x)} ${y(shape.y + shape.h)} ${num(shape.w)} ${num(shape.h)} re`;
    } else if (shape.type === 'circle') {
      const { cx, cy, r } = shape;
      const k = r * 0.5523;
      path = [
        `${num(cx + r)} ${y(cy)} m`,
        `${num(cx + r)} ${y(cy - k)} ${num(cx + k)} ${y(cy - r)} ${num(cx)} ${y(cy - r)} c`,
        `${num(cx - k)} ${y(cy - r)} ${num(cx - r)} ${y(cy - k)} ${num(cx - r)} ${y(cy)} c`,
        `${num(cx - r)} ${y(cy + k)} ${num(cx - k)} ${y(cy + r)} ${num(cx)} ${y(cy + r)} c`,
        `${num(cx + k)} ${y(cy + r)} ${num(cx + r)} ${y(cy + k)} ${num(cx + r)} ${y(cy)} c`,
      ].join(' ');
      close = true;
    } else {
      if (shape.points.length < 2) return;
      path = shape.points.map(([px, py], i) => `${num(px)} ${y(py)} ${i === 0 ? 'm' : 'l'}`).join('\n');
      close = shape.close === true;
    }
    let paint = 'S';
    if (shape.fill) paint = shape.stroke ? 'B' : 'f';
    this.operators.push(`q ${state.join(' ')}\n${path}${close ? ' h' : ''} ${paint}\nQ`);
  }

}

export class PdfDocument {

  private readonly pages: PdfPage[] = [];
  private readonly info: PdfInfo;

  constructor(info: PdfInfo) {
    this.info = info;
  }

  addPage(): PdfPage {
    const page = new PdfPage();
    this.pages.push(page);
    return page;
  }

  get pageCount(): number {
    return this.pages.length;
  }

  toBytes(): Uint8Array {
    // 1 catalog, 2 page tree, 3 and 4 fonts, 5 information, then two objects per page.
    const pageId = (index: number) => 6 + index * 2;
    const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
    const language = (this.info.language ?? '').replace(/[^A-Za-z-]/g, '');
    const created = this.info.created
      ? ` /CreationDate (D:${this.info.created.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z)`
      : '';
    const objects: Buffer[] = [
      `<< /Type /Catalog /Pages 2 0 R${language ? ` /Lang (${language})` : ''} /ViewerPreferences << /DisplayDocTitle true >> >>`,
      `<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`,
      font('Helvetica'),
      font('Helvetica-Bold'),
      `<< /Title ${utf16(this.info.title)} /Producer (CSNet Home)${created} >>`,
    ].map((body) => Buffer.from(body, 'latin1'));
    this.pages.forEach((page, i) => {
      objects.push(Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}]`
        + ` /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId(i) + 1} 0 R >>`,
        'latin1',
      ));
      const stream = deflateSync(Buffer.from(page.content(), 'latin1'));
      objects.push(Buffer.concat([
        Buffer.from(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
        stream,
        Buffer.from('\nendstream', 'latin1'),
      ]));
    });

    // The second line's high bytes tell transfer tools the file is binary.
    const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
    const offsets: number[] = [];
    let { length } = parts[0]!;
    objects.forEach((body, i) => {
      const object = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
      offsets.push(length);
      parts.push(object);
      length += object.length;
    });
    const entries = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
    parts.push(Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}`
      + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${length}\n%%EOF\n`,
      'latin1',
    ));
    return new Uint8Array(Buffer.concat(parts));
  }

}
