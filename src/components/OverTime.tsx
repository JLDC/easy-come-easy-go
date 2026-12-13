import { useMemo, type ReactNode } from 'react';
import { coveredMonths, dataRange, WEEKS_PER_MONTH, wholeMonths, type Period, type Rate } from '../lib/aggregate.ts';
import { chf, dateLabel, monthLabel, monthShort, pct } from '../lib/format.ts';
import type { NodeRef } from '../lib/nodes.ts';
import { cumulative, dailyOf, dayRange, monthlyOf, REST, sharesOf, trailing12, yearByYear, type SeriesInfo } from '../lib/series.ts';
import type { Categorized, Taxonomy } from '../lib/types.ts';
import { StackChart, type Layer, type Tick } from './StackChart.tsx';
import { dayLabel, signedPct, YearChart } from './YearChart.tsx';

export type TimeMode = 'cum' | 'month' | 'r12' | 'yoy';

export const TIME_MODES: [TimeMode, string, string][] = [
  ['cum', 'Cumulative', 'Follow the running total from the start of the selected period.'],
  ['month', 'Month by month', 'Compare individual months across your full history. The selected period is highlighted.'],
  ['r12', 'Rolling 12 months', 'Each point covers the 12 months ending in that month.'],
  ['yoy', 'Year against year', 'Compare running totals from 1 January on the same calendar.'],
];

interface Props {
  /** The node whose parts are stacked. */
  root: NodeRef;
  txns: Categorized[];
  taxonomy: Taxonomy;
  netShared: boolean;
  period: Period;
  rate: Rate;
  mode: TimeMode;
  onMode: (m: TimeMode) => void;
  hidden: Set<string>;
  onToggle: (id: string) => void;
  onShowAll: () => void;
  onPick: (id: string) => void;
  /** Each part as its share of the parts shown, instead of in francs. */
  share: boolean;
  onShare: (share: boolean) => void;
}

const H = 380;

const wholePct = (v: number) => `${Math.round(v * 100)}%`;
const points = (d: number) => `${d >= 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(1)} pts`;

const signedChf = (v: number) => `${v >= 0 ? '+' : '−'}${chf(Math.abs(v))}`;

export const seriesColor = (s: SeriesInfo) => (s.slot === null ? 'var(--unknown)' : `var(--s${s.slot + 1})`);

/** What the chart stacks, in words: "Spending by group", "Eating out by category". */
export function titleOf(root: NodeRef): string {
  switch (root.kind) {
    case 'spent':
      return 'Spending by group';
    case 'saved':
      return 'Saving by kind';
    case 'group':
      return root.type === 'expense' ? `${root.label} by category` : `${root.label} by payee`;
    case 'category':
      return `${root.label} by merchant`;
    case 'income':
      return `${root.label} by payer`;
    case 'more':
      return `${root.label}, one by one`;
    default:
      return root.label;
  }
}

/** Labels for the x axis: every month when few, else quarters, else years. */
export function monthTicks(dates: string[]): Tick[] {
  const starts = dates.flatMap((d, i) => (d.length === 7 || d.endsWith('-01') ? [i] : []));
  const every = starts.length <= 14 ? 1 : starts.length <= 60 ? 3 : 12;
  return starts
    .filter((i) => (Number(dates[i].slice(5, 7)) - 1) % every === 0)
    .map((i) => {
      const m = dates[i].slice(0, 7);
      return m.endsWith('-01') ? { i, label: m.slice(0, 4), strong: true } : { i, label: monthShort(m) };
    });
}

export function OverTime({ root, txns, taxonomy, netShared, period, rate, mode, onMode, hidden, onToggle, onShowAll, onPick, share, onShare }: Props) {
  const daily = useMemo(() => dailyOf(root, txns, taxonomy, netShared, hidden), [root, txns, taxonomy, netShared, hidden]);
  const monthly = useMemo(() => monthlyOf(daily.days, daily.values), [daily]);
  const whole = useMemo(() => wholeMonths(dataRange(txns)), [txns]);
  const visible = daily.series.map((s, k) => ({ s, k })).filter(({ s }) => !hidden.has(s.id));
  const hiddenHere = daily.series.filter((s) => hidden.has(s.id));
  const single = daily.series.length <= 1;
  // Shares need more than one part, and a stack to split: not the year lines.
  const asShare = share && !single && mode !== 'yoy';
  const pickable = (s: SeriesInfo) => s.id !== REST && s.id !== root.id;
  const layersFrom = (values: number[][], scale = 1): Layer[] => {
    const shown = asShare ? sharesOf(values, visible.map(({ k }) => k)) : values;
    return visible.map(({ s, k }) => ({
      id: s.id,
      label: s.label,
      color: seriesColor(s),
      values: scale === 1 || asShare ? shown[k] : shown[k].map((v) => v * scale),
      pickable: pickable(s),
    }));
  };

  /**
   * The largest parts shown and their shares of everything shown at `end`, with the change in
   * percentage points from `before` when given.
   */
  const shareFacts = (end: (k: number) => number, before?: (k: number) => number): [string, ReactNode][] => {
    const out = (f: (k: number) => number) => visible.reduce((s, { k }) => s + Math.max(0, f(k)), 0);
    const total = out(end);
    const was = before ? out(before) : 0;
    if (total <= 0.005) return [];
    const of = (f: (k: number) => number, k: number, sum: number) => Math.max(0, f(k)) / sum;
    return [...visible]
      .sort((x, y) => end(y.k) - end(x.k))
      .slice(0, 5)
      .map(({ s, k }) => [s.label, `${pct(of(end, k, total))}${before && was > 0.005 ? ` · ${points(of(end, k, total) - of(before, k, was))}` : ''}`]);
  };

  /** Tooltip rows: the visible parts top of the stack first, their sum, and what the hidden ones add. */
  const rows = (at: (k: number) => number, hoveredId: string | null, fmt = chf) => {
    const sum = visible.reduce((s, { k }) => s + at(k), 0);
    // Shares as the chart draws them (sharesOf): of what went out, a part with money back counting 0.
    const out = visible.reduce((s, { k }) => s + Math.max(0, at(k)), 0);
    const off = hiddenHere.reduce((s, h) => s + at(daily.series.indexOf(h)), 0);
    return (
      <>
        {[...visible]
          .reverse()
          .filter(({ k }) => Math.abs(at(k)) >= 0.5)
          .map(({ s, k }) => (
          <div className={`row${s.id === hoveredId ? ' on' : ''}`} key={s.id}>
            <span>
              <i className="key sq" style={{ background: seriesColor(s) }} />
              {s.label}
            </span>
            {asShare ? (
              <b>
                {out > 0.005 ? pct(Math.max(0, at(k)) / out) : '–'}
                <small className="share"> {fmt(at(k))}</small>
              </b>
            ) : (
              <b>
                {fmt(at(k))}
                {visible.length > 1 && sum > 0 && <small className="share"> {pct(at(k) / sum)}</small>}
              </b>
            )}
          </div>
        ))}
        {visible.length > 1 && (
          <>
            <hr />
            <div className="row">
              <span>Together</span>
              <b>{fmt(sum)}</b>
            </div>
          </>
        )}
        {hiddenHere.length > 0 && (
          <div className="row muted">
            <span>With the hidden {hiddenHere.length === 1 ? hiddenHere[0].label : `${hiddenHere.length}`}</span>
            <b>{fmt(sum + off)}</b>
          </div>
        )}
      </>
    );
  };

  let facts: [string, ReactNode][] = [];
  let chart: ReactNode = null;
  let unit = '';

  if (mode === 'cum') {
    const range = dayRange(daily.days, period);
    unit = asShare ? `share of the running total, day by day · ${period.label}` : `running total in CHF · ${period.label}`;
    if (!range) chart = <p className="empty">No lines in this period.</p>;
    else {
      const [i0, i1] = range;
      const cum = cumulative(daily.values, i0, i1);
      const end = (k: number) => cum[k][cum[k].length - 1];
      const shown = visible.reduce((s, { k }) => s + end(k), 0);
      const all = daily.series.reduce((s, _, k) => s + end(k), 0);
      const months = coveredMonths(period, dataRange(txns));
      facts = [[hiddenHere.length ? 'Shown, in all' : 'In all', chf(shown)]];
      if (asShare) facts.push(...shareFacts(end));
      else facts.push(['A month on average', chf(shown / months)]);
      if (hiddenHere.length) facts.push([`Hidden: ${hiddenHere.map((h) => h.label).join(', ')}`, `${chf(all - shown)} · ${all > 0 ? pct((all - shown) / all) : '–'} of ${chf(all)}`]);
      chart = (
        <StackChart
          layers={layersFrom(cum)}
          n={i1 - i0 + 1}
          height={H}
          ticks={monthTicks(daily.days.slice(i0, i1 + 1))}
          total={!asShare && visible.length > 1}
          format={asShare ? wholePct : undefined}
          label={`${titleOf(root)}: ${unit}`}
          onPick={onPick}
          tip={(i, id) => (
            <>
              <div className="tl" style={{ marginBottom: 4 }}>
                Up to {dateLabel(daily.days[i0 + i])}
              </div>
              {rows((k) => cum[k][i], id)}
            </>
          )}
        />
      );
    }
  } else if (mode === 'month' || mode === 'r12') {
    const r12 = mode === 'r12';
    const data = r12 ? trailing12(monthly, whole) : monthly;
    const scale = r12 ? (rate === 'month' ? 1 / 12 : rate === 'week' ? 1 / (12 * WEEKS_PER_MONTH) : 1) : rate === 'week' ? 1 / WEEKS_PER_MONTH : 1;
    unit = asShare
      ? r12
        ? 'share of the twelve months to each month'
        : 'share of each month'
      : r12
        ? rate === 'total'
          ? 'CHF over the twelve months to each month'
          : `CHF a ${rate}, averaged over the twelve months to each month`
        : rate === 'week'
          ? 'CHF a week, averaged over each month'
          : 'CHF a month';
    const n = data.months.length;
    if (!n) chart = <p className="empty">This needs twelve whole months of data.</p>;
    else {
      const from = period.from.slice(0, 7);
      const to = period.to.slice(0, 7);
      const a = data.months.findIndex((m) => m >= from);
      const b = data.months.findLastIndex((m) => m <= to);
      const shade: [number, number] | null = a >= 0 && b >= a ? [a, b] : null;
      const sumAt = (i: number) => visible.reduce((s, { k }) => s + data.values[k][i], 0) * scale;
      const part = (m: string) => m < whole.first || m > whole.last;
      if (r12) {
        const last = n - 1;
        const prev = last - 12;
        facts = [[`Twelve months to ${monthLabel(data.months[last])}`, chf(sumAt(last))]];
        if (asShare) facts.push(...shareFacts((k) => data.values[k][last], prev >= 0 ? (k) => data.values[k][prev] : undefined));
        else if (prev >= 0) {
          const was = sumAt(prev);
          facts.push([`A year before, to ${monthLabel(data.months[prev])}`, `${chf(was)} · ${was > 0 ? signedPct(sumAt(last) / was - 1) : '–'}`]);
          const moves = visible
            .filter(({ s }) => s.id !== REST)
            .map(({ s, k }) => ({ s, d: (data.values[k][last] - data.values[k][prev]) * scale }))
            .sort((x, y) => y.d - x.d);
          const up = moves[0];
          const down = moves[moves.length - 1];
          if (up && up.d > 0) facts.push(['Grew most', `${up.s.label} +${chf(up.d)}`]);
          if (down && down.d < 0 && moves.length > 1) facts.push(['Shrank most', `${down.s.label} −${chf(-down.d)}`]);
        }
      } else if (shade) {
        const inPeriod = data.months.slice(shade[0], shade[1] + 1).map((m, j) => ({ m, v: sumAt(shade[0] + j) })).filter((x) => !part(x.m));
        if (asShare) {
          // Shares of the whole period: the months shown, added up.
          const over = (k: number) => data.values[k].slice(shade[0], shade[1] + 1).reduce((s, v) => s + v, 0);
          facts = [[`In all, ${period.label}`, chf(visible.reduce((s, { k }) => s + over(k), 0) * scale)], ...shareFacts(over)];
        } else if (inPeriod.length) {
          const top = inPeriod.reduce((x, y) => (y.v > x.v ? y : x));
          const low = inPeriod.reduce((x, y) => (y.v < x.v ? y : x));
          facts = [
            [`Average whole month, ${period.label}`, chf(inPeriod.reduce((s, x) => s + x.v, 0) / inPeriod.length)],
            ['Highest', `${chf(top.v)} · ${monthLabel(top.m)}`],
            ['Lowest', `${chf(low.v)} · ${monthLabel(low.m)}`],
          ];
        }
      }
      chart = (
        <StackChart
          layers={layersFrom(data.values, scale)}
          n={n}
          bars={!r12}
          height={H}
          ticks={monthTicks(data.months)}
          shade={shade}
          total={!asShare && r12 && visible.length > 1}
          format={asShare ? wholePct : undefined}
          label={`${titleOf(root)}: ${unit}`}
          onPick={onPick}
          tip={(i, id) => (
            <>
              <div className="tl" style={{ marginBottom: 4 }}>
                {r12 ? `Twelve months to ${monthLabel(data.months[i])}` : monthLabel(data.months[i])}
                {!r12 && part(data.months[i]) && <span className="muted"> · part month</span>}
              </div>
              {rows((k) => data.values[k][i] * scale, id)}
              {r12 && i >= 12 && sumAt(i - 12) > 0 && (
                <div className="row muted">
                  <span>Against a year before</span>
                  <b>{signedPct(sumAt(i) / sumAt(i - 12) - 1)}</b>
                </div>
              )}
            </>
          )}
        />
      );
    }
  } else {
    unit = 'running total in CHF from 1 January';
    const perDay = daily.days.map((_, d) => visible.reduce((s, { k }) => s + daily.values[k][d], 0));
    const { lines, skipped } = yearByYear(daily.days, perDay);
    const cur = lines[lines.length - 1];
    const prev = lines[lines.length - 2];
    if (cur) {
      const day = cur.values.length - 1;
      facts = [[`${cur.year} up to ${dayLabel(day)}`, chf(cur.values[day])]];
      if (prev && prev.values[day] !== undefined) {
        const was = prev.values[day];
        facts.push([`${prev.year} up to ${dayLabel(day)}`, chf(was)]);
        if (was > 0) facts.push([`${cur.year} against ${prev.year}`, `${signedPct(cur.values[day] / was - 1)} · ${signedChf(cur.values[day] - was)}`]);
      }
      if (skipped.length) facts.push(['Left out', `${skipped.join(', ')}: the data starts after January`]);
    }
    chart = <YearChart lines={lines} height={H} label={`${titleOf(root)}: running total from 1 January, one line per year`} />;
  }

  return (
    <div className="over-time">
      <div className="view-head">
        <div className="seg modes" role="group" aria-label="How to show it">
          {TIME_MODES.map(([m, label, help]) => (
            <button key={m} aria-pressed={mode === m} onClick={() => onMode(m)} title={help}>
              {label}
            </button>
          ))}
        </div>
        {!single && mode !== 'yoy' && (
          <div className="seg" role="group" aria-label="Amounts or shares">
            <button aria-pressed={!share} onClick={() => onShare(false)} title="Each part in francs">
              CHF
            </button>
            <button aria-pressed={share} onClick={() => onShare(true)} title="Each part as its share of the parts shown: they add up to 100%">
              %
            </button>
          </div>
        )}
        <span className="sub">
          <b>{titleOf(root)}</b> · {unit}
        </span>
      </div>
      {facts.length > 0 && (
        <div className="facts">
          {facts.map(([k, v]) => (
            <div key={k}>
              <span>{k}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      )}
      {!single && (
        <div className="chips" role="group" aria-label="Show or hide parts">
          {daily.series.map((s) => (
            <button key={s.id} className="chip" aria-pressed={!hidden.has(s.id)} onClick={() => onToggle(s.id)} title={hidden.has(s.id) ? 'Show it again' : 'Hide it: the chart and figures redo without it'}>
              <i className="sw" style={{ background: seriesColor(s) }} />
              {s.label}
            </button>
          ))}
          {hiddenHere.length > 0 && (
            <button className="link-btn" onClick={onShowAll}>
              Show all
            </button>
          )}
        </div>
      )}
      {chart}
      <p className="note">
        {mode === 'yoy'
          ? 'Each line adds up the parts shown above; hide one to compare the years without it.'
          : single
            ? 'Click a part in the detail panel or the flow to see it here.'
            : 'Click a part of the chart to open it; click a name above to hide or show it.'}
        {asShare && ' Shares are of the parts shown, so hiding one shares everything out among the rest.'}
        {asShare && mode === 'cum' && ' The first days swing: little has been spent yet, so one payment moves the shares a lot.'}
      </p>
    </div>
  );
}
