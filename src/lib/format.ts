import type { Rate } from './aggregate.ts';

/** "CHF", "CHF / month" or "CHF / week". */
export const unitOf = (rate: Rate) => (rate === 'total' ? 'CHF' : `CHF / ${rate}`);

/** How averaged figures were made: "per month over 12 months", "per week over 52.2 weeks". */
export const averagedOver = (rate: Rate, per: number) =>
  rate === 'total' ? '' : `per ${rate} over ${rate === 'week' ? Number(per.toFixed(1)) : Math.round(per)} ${rate}s`;

const whole = new Intl.NumberFormat('de-CH', { maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 12'345 */
export const chf = (v: number) => whole.format(Math.round(v)).replace(/’/g, "'");
/** 12'345.60 */
export const chf2 = (v: number) => cents.format(v).replace(/’/g, "'");
/** +12'345.60 / −12'345.60 */
export const signedChf2 = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${chf2(Math.abs(v))}`;

/** 950 · 9.5k · 95k · 1.2M */
export function compact(v: number): string {
  const a = Math.abs(v);
  const s = v < 0 ? '−' : '';
  if (a >= 1e6) return `${s}${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${s}${Math.round(a / 1e3)}k`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}k`;
  return `${s}${Math.round(a)}`;
}

export const pct = (v: number) =>
  Math.abs(v) >= 0.095 || v === 0
    ? `${Math.round(v * 100)}%`
    : Math.abs(v) < 0.0005
      ? `<0.1%`
      : `${(v * 100).toFixed(1)}%`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-03" → "Mar 2026" */
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const monthShort = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1];
/** "2026-03-05" → "5 Mar 2026" */
export const dateLabel = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/** Last day of a YYYY-MM month. */
export function monthEnd(m: string): string {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0));
  return d.toISOString().slice(0, 10);
}
