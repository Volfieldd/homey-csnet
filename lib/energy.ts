/*
 * Derived from CSNet Home for Home Assistant
 *   https://github.com/mmornati/home-assistant-csnet-home
 *   Copyright Marco Mornati (mmornati) and the project's contributors
 *   Licensed under the Apache License, Version 2.0
 * Upstream: custom_components/csnet_home/server_energy.py
 * Modified for Homey: the energy records summed into totals, today, month, 12 months and COP.
 * See CREDITS.md and NOTICE.
 */
/*
 * Energy the CSNet server records per indoor unit (/data/power/indoors): hourly, daily
 * and monthly lists of the electricity taken (`input`) and the heat produced
 * (`capacity`), in whole kWh, per use.
 *
 * The first record of each list holds everything before the list starts, so the sum of
 * a list is the total since the unit was installed (checked on a real unit: the three
 * lists add up to the same totals).
 */
import { isObject, num } from './csnet/parse.js';

const USES = ['spaceHeating', 'spaceCooling', 'dhw', 'swp'] as const;
type Use = typeof USES[number];

/** Below this much electricity a COP says nothing (the server counts whole kWh). */
export const MIN_ELECTRICITY_FOR_COP_KWH = 1;

export interface EnergyAmounts {
  /** kWh of electricity taken */
  electricity: number;
  /** kWh of heat produced */
  heat: number;
}

export interface EnergySummary {
  total: EnergyAmounts;
  today: EnergyAmounts | null;
  /** Today, space heating alone: no hot water, cooling or pool. */
  todayHeating: EnergyAmounts | null;
  month: EnergyAmounts | null;
  /** The current month and the 11 before it. */
  year: EnergyAmounts | null;
}

export interface DateParts {
  year: number;
  month: number;
  day: number;
}

/** Year, month and day of a moment in a time zone (Homey's). */
export function dateParts(date: Date, timeZone: string): DateParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(date);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  return { year: part('year'), month: part('month'), day: part('day') };
}

function amount(record: unknown, kind: 'input' | 'capacity', uses: readonly Use[]): number {
  const block = isObject(record) ? record[kind] : null;
  if (!isObject(block)) return 0;
  return uses.reduce((sum, use) => {
    const value = num(block[use]);
    return value !== null && value > 0 ? sum + value : sum;
  }, 0);
}

function add(records: readonly unknown[], uses: readonly Use[] = USES): EnergyAmounts {
  return records.reduce<EnergyAmounts>(
    (sum, record) => ({
      electricity: sum.electricity + amount(record, 'input', uses),
      heat: sum.heat + amount(record, 'capacity', uses),
    }),
    { electricity: 0, heat: 0 },
  );
}

function when(record: unknown): DateParts | null {
  const time = isObject(record) && isObject(record.time) ? record.time : null;
  const year = num(time?.year);
  const month = num(time?.month);
  const day = num(time?.day);
  return year === null || month === null || day === null ? null : { year, month, day };
}

function list(unit: Record<string, unknown>, period: string): unknown[] {
  const records = unit[period];
  return Array.isArray(records) ? records : [];
}

/** The records of one unit: the one with this indoor id, or the only one. */
export function unitRecords(energy: readonly unknown[] | null, indoorId: number): Record<string, unknown> | null {
  if (!energy) return null;
  const units = energy.filter(isObject);
  return units.find((unit) => num(unit.indoorId) === indoorId) ?? (units.length === 1 ? units[0] ?? null : null);
}

export function energySummary(energy: readonly unknown[] | null, indoorId: number, today: DateParts): EnergySummary | null {
  const unit = unitRecords(energy, indoorId);
  if (!unit) return null;
  const monthly = list(unit, 'monthly');
  const daily = list(unit, 'daily');
  if (monthly.length === 0) return null;

  // past the first record, which holds what came before the list
  const months = monthly.slice(1);
  const days = daily.slice(1);
  const monthIndex = (parts: DateParts) => parts.year * 12 + parts.month - 1;
  const current = monthIndex(today);

  const inMonth = months.filter((record) => {
    const parts = when(record);
    return parts !== null && monthIndex(parts) === current;
  });
  const inYear = months.filter((record) => {
    const parts = when(record);
    return parts !== null && monthIndex(parts) > current - 12 && monthIndex(parts) <= current;
  });
  const inDay = days.filter((record) => {
    const parts = when(record);
    return parts !== null && parts.year === today.year && parts.month === today.month && parts.day === today.day;
  });

  return {
    total: add(monthly),
    today: inDay.length > 0 ? add(inDay) : null,
    todayHeating: inDay.length > 0 ? add(inDay, ['spaceHeating']) : null,
    month: inMonth.length > 0 ? add(inMonth) : null,
    year: inYear.length > 0 ? add(inYear) : null,
  };
}

/** Heat produced per kWh of electricity, one decimal; null when too little electricity. */
export function cop(amounts: EnergyAmounts | null): number | null {
  if (!amounts || amounts.electricity < MIN_ELECTRICITY_FOR_COP_KWH) return null;
  return Math.round((amounts.heat / amounts.electricity) * 10) / 10;
}
