/*
 * A heating curve as the journal or the device noted it ("C1 gradient eco 2"), in words.
 */
import { sanitizeText } from '../monitoring/events.js';
import type { Format } from './comments.js';

const TYPE = '(none|points|gradient|fixed)';
const VALUE = '(-?\\d+(?:\\.\\d+)?)';
/** The journal's: every circuit in one text. */
const JOURNAL = new RegExp(`^C([12]) ${TYPE}(?: ${VALUE})?(?: eco ${VALUE})?$`);
/** The device's: one circuit, an unknown value left empty. */
const DEVICE = new RegExp(`^${TYPE} ${VALUE}? ${VALUE}?$`);

function circuitText(format: Format, circuit: number, type: string, fixed: string | undefined, eco: string | undefined): string {
  const curve = [
    format.t(`curve.${type}`),
    fixed ? format.value(Number(fixed), 'temperature') : null,
    Number(eco) ? format.t('curve.eco', { offset: format.value(Number(eco), 'temperature_delta')! }) : null,
  ].filter(Boolean).join(', ');
  return format.tr('thermal.circuit', { n: circuit, curve });
}

/** `key`: the circuit ('c1', 'c2') of a text of the device. A text in another form is kept as it is. */
export function curveWords(format: Format, text: string, key: string | null = null): string {
  const device = key === 'c1' || key === 'c2' ? DEVICE.exec(text) : null;
  if (device) return circuitText(format, Number(key![1]), device[1]!, device[2], device[3]);
  const parts = text.split(', ').map((part) => JOURNAL.exec(part));
  if (parts.some((part) => part === null)) return sanitizeText(text, 80) ?? '';
  return parts.map((part) => circuitText(format, Number(part![1]), part![2]!, part![3], part![4])).join(' · ');
}
