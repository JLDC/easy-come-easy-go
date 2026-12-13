import { addMonths, dataRange, matches, type Period } from './aggregate.ts';
import { partsOf, refFromId, type NodeRef } from './nodes.ts';
import type { Categorized, Taxonomy } from './types.ts';

/** Colours a chart gives its series; beyond them the smallest fold into one. */
export const SLOTS = 8;

export interface SeriesInfo {
  id: string;
  label: string;
  /** Palette slot by size over all time, so a series keeps its colour in every period; null for the fold. */
  slot: number | null;
  /** Total over all time, in the node's direction. */
  total: number;
}

/** A node's parts, day by day over the whole data range. */
export interface Daily {
  days: string[];
  /** Largest first, the fold ("Everything else") last. */
  series: SeriesInfo[];
  /** [series][day] */
  values: number[][];
}

export const REST = 'rest';

/** Every day from `from` to `to`, inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (const d = new Date(`${from}T00:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
    const s = d.toISOString().slice(0, 10);
    if (s > to) return out;
    out.push(s);
  }
}

/** The node an over-time chart breaks down: Spent stands in for Total and the balance blocks, a refund for its block. */
export function seriesRoot(ref: NodeRef, taxonomy: Taxonomy): NodeRef {
  if (!ref.filter || ref.kind === 'total') return refFromId('spent', taxonomy)!;
  if (ref.id.endsWith('|refund')) return refFromId(ref.id.slice(0, -'|refund'.length), taxonomy) ?? ref;
  return ref;
}

/**
 * The node's parts (as the detail panel lists them) day by day, on the day the money moved. A merchant is
 * its own single part. Past SLOTS parts, the smallest over all time fold into "Everything else", less one
 * for each of the largest that is `hidden`.
 */
export function dailyOf(ref: NodeRef, txns: Categorized[], taxonomy: Taxonomy, netShared: boolean, hidden: Set<string> = new Set()): Daily {
  const { from, to } = dataRange(txns);
  const days = from <= to ? daysBetween(from, to) : [];
  const index = new Map(days.map((d, i) => [d, i]));
  const filter = ref.filter;
  if (!filter) return { days, series: [], values: [] };
  const leaf = filter.merchant !== undefined;
  const partOf = partsOf(ref, taxonomy, netShared);
  const parts = new Map<string, { label: string; total: number; values: number[] }>();
  for (const t of txns) {
    if (!matches(t, filter, taxonomy, netShared)) continue;
    const p = partOf(t);
    if (!p) continue;
    const id = leaf ? ref.id : p.id;
    let s = parts.get(id);
    if (!s) parts.set(id, (s = { label: leaf ? ref.label : p.label, total: 0, values: new Array(days.length).fill(0) }));
    s.values[index.get(t.date)!] += p.value;
    s.total += p.value;
  }
  const ranked = [...parts].filter(([, s]) => s.values.some((v) => Math.abs(v) > 0.005)).sort((a, b) => b[1].total - a[1].total);
  // The largest SLOTS keep their colours whatever is hidden. A hidden one hands its colour to the next
  // largest past them, so hiding Home brings a part out of "Everything else" instead of leaving a gap.
  const top = ranked.length > SLOTS ? ranked.slice(0, SLOTS) : ranked;
  const beyond = ranked.slice(top.length);
  const freed = top.flatMap(([id], i) => (hidden.has(id) ? [i] : []));
  const promoted = beyond.filter(([id]) => !hidden.has(id)).slice(0, freed.length);
  const named = [
    ...top.map((e, i) => ({ e, slot: i as number | null })),
    ...promoted.map((e, j) => ({ e, slot: freed[j] as number | null })),
    // Hidden past the top: listed, so they can be shown again.
    ...beyond.filter(([id]) => hidden.has(id)).map((e) => ({ e, slot: null })),
  ];
  const series: SeriesInfo[] = named.map(({ e: [id, s], slot }) => ({ id, label: s.label, slot, total: s.total }));
  const values = named.map(({ e: [, s] }) => s.values);
  const rest = beyond.filter((e) => !hidden.has(e[0]) && !promoted.includes(e));
  if (rest.length) {
    series.push({ id: REST, label: `Everything else (${rest.length})`, slot: null, total: rest.reduce((s, [, r]) => s + r.total, 0) });
    values.push(days.map((_, d) => rest.reduce((s, [, r]) => s + r.values[d], 0)));
  }
  return { days, series, values };
}

/** Inclusive bounds of a selection on a sorted chart axis. */
export function indexRange<T extends string | number>(axis: T[], from: T, to: T): [number, number] | null {
  const first = axis.findIndex((value) => value >= from);
  if (first < 0 || axis[first] > to) return null;
  let last = axis.length - 1;
  while (axis[last] > to) last--;
  return [first, last];
}

export function dayRange(days: string[], period: Period): [number, number] | null {
  return indexRange(days, period.from, period.to);
}

/** Running totals of each series from day i0 to day i1, inclusive. */
export function cumulative(values: number[][], i0: number, i1: number): number[][] {
  return values.map((v) => {
    let s = 0;
    return v.slice(i0, i1 + 1).map((x) => (s += x));
  });
}

/**
 * Each series' share at every point of what the series in `keep` sent out there: a series that nets to
 * money coming back has no share (0), so the kept shares add up to 1 wherever anything went out at all,
 * and never swing past it when a refund lands early.
 */
export function sharesOf(values: number[][], keep: number[]): number[][] {
  const n = values[0]?.length ?? 0;
  const sums = Array.from({ length: n }, (_, i) => keep.reduce((s, k) => s + Math.max(0, values[k][i]), 0));
  return values.map((v) => v.map((x, i) => (sums[i] > 0.005 ? Math.max(0, x) / sums[i] : 0)));
}

export interface Monthly {
  months: string[];
  /** [series][month] */
  values: number[][];
}

/** Each series summed by calendar month, over every month the days touch. */
export function monthlyOf(days: string[], values: number[][]): Monthly {
  if (!days.length) return { months: [], values: values.map(() => []) };
  const months: string[] = [];
  for (let m = days[0].slice(0, 7); m <= days[days.length - 1].slice(0, 7); m = addMonths(m, 1)) months.push(m);
  const at = new Map(months.map((m, i) => [m, i]));
  const out = values.map(() => new Array(months.length).fill(0));
  for (let d = 0; d < days.length; d++) {
    const i = at.get(days[d].slice(0, 7))!;
    for (let s = 0; s < values.length; s++) out[s][i] += values[s][d];
  }
  return { months, values: out };
}

/**
 * Each series summed over the twelve months to each month, from the twelfth whole month on (a part month
 * at either end would make the year look cheap).
 */
export function trailing12(m: Monthly, whole: { first: string; last: string }): Monthly {
  const start = m.months.indexOf(addMonths(whole.first, 11));
  const end = m.months.indexOf(whole.last);
  if (start < 11 || end < start) return { months: [], values: m.values.map(() => []) };
  const months = m.months.slice(start, end + 1);
  const values = m.values.map((v) =>
    months.map((_, k) => {
      let s = 0;
      for (let j = start + k - 11; j <= start + k; j++) s += v[j];
      return s;
    }),
  );
  return { months, values };
}

/** Day of the year on a leap-year calendar, so 1 March falls on the same day every year. */
export function dayOfYear(date: string): number {
  return (Date.UTC(2024, Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) - Date.UTC(2024, 0, 1)) / 864e5;
}

export interface YearLine {
  year: string;
  /** Running total from 1 January, per day of a leap year, up to the last day with data. */
  values: number[];
}

/**
 * Each calendar year's running total from 1 January. A year the data starts after its first three days is
 * left out, since its line would start low; the year in progress ends on the last day with data.
 */
export function yearByYear(days: string[], perDay: number[]): { lines: YearLine[]; skipped: string[] } {
  const lines: YearLine[] = [];
  const skipped: string[] = [];
  let i = 0;
  while (i < days.length) {
    const year = days[i].slice(0, 4);
    if (days[i] > `${year}-01-03`) {
      skipped.push(year);
      while (i < days.length && days[i].startsWith(year)) i++;
      continue;
    }
    const values: number[] = [];
    let sum = 0;
    for (; i < days.length && days[i].startsWith(year); i++) {
      const at = dayOfYear(days[i]);
      // Days before the data starts hold nothing yet; 29 February in other years holds the day before.
      while (values.length < at) values.push(sum);
      sum += perDay[i];
      values[at] = sum;
    }
    lines.push({ year, values });
  }
  return { lines, skipped };
}
