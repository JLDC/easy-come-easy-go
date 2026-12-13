import { useMemo, useRef, useState } from 'react';
import { chf, compact, pct } from '../lib/format.ts';
import type { YearLine } from '../lib/series.ts';
import { yAxis } from './StackChart.tsx';
import { Tooltip } from './Tooltip.tsx';
import { useWidth } from './useSize.ts';

const TOP = 12;
const BOTTOM = 26;
const LEFT = 48;
const RIGHT = 64;
const DAYS = 366;
const MONTH_STARTS = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "5 Mar" for a day of a leap year. */
export const dayLabel = (doy: number) => {
  const d = new Date(Date.UTC(2024, 0, 1 + doy));
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};

/**
 * The year in progress in ink, so it stands apart from the past; past years in steps of one hue spread over
 * the ramp, the older the lighter (darker on a dark page).
 */
const yearColor = (k: number, count: number) => {
  if (k === count - 1) return 'var(--ink)';
  const past = count - 1;
  return `var(--yr-${past === 1 ? 4 : 1 + Math.round((k * 3) / (past - 1))})`;
};

/** Each year's running total from 1 January, one line per year, on one calendar. */
export function YearChart({ lines, height, label }: { lines: YearLine[]; height: number; label: string }) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  // Five steps of the ramp: older years than that are left off.
  const shown = lines.slice(-5);

  const geo = useMemo(() => {
    if (!width || !shown.length) return null;
    const max = Math.max(1, ...shown.flatMap((l) => l.values));
    const min = Math.min(0, ...shown.flatMap((l) => l.values));
    const { top, bottom, ticks: yTicks } = yAxis(min, max);
    const plot = height - TOP - BOTTOM;
    const inner = width - LEFT - RIGHT;
    const x = (i: number) => LEFT + (i / (DAYS - 1)) * inner;
    const y = (v: number) => TOP + ((top - v) / (top - bottom)) * plot;
    return { x, y, yTicks, inner };
  }, [shown, width, height]);

  if (!shown.length) return <p className="empty">No calendar year starts in the data yet.</p>;

  const at = (clientX: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(DAYS - 1, Math.round(((clientX - r.left - LEFT) / geo!.inner) * (DAYS - 1))));
  };

  // End labels, nudged apart so that close years stay readable.
  const ends = geo
    ? shown
        .map((l, k) => ({ k, y: geo.y(l.values[l.values.length - 1] ?? 0), x: geo.x(l.values.length - 1) }))
        .sort((a, b) => a.y - b.y)
    : [];
  for (let j = 1; j < ends.length; j++) if (ends[j].y - ends[j - 1].y < 13) ends[j].y = ends[j - 1].y + 13;

  return (
    <div ref={wrap} className="stack-chart">
      {geo && (
        <svg
          ref={svgRef}
          width={width}
          height={height}
          role="img"
          aria-label={label}
          style={{ cursor: 'crosshair' }}
          onPointerMove={(e) => setHover({ i: at(e.clientX), x: e.clientX, y: e.clientY })}
          onPointerLeave={() => setHover(null)}
        >
          {geo.yTicks.map((v) => (
            <g key={v}>
              <line x1={LEFT} x2={width - RIGHT} y1={geo.y(v)} y2={geo.y(v)} stroke={v === 0 ? 'var(--axis)' : 'var(--grid)'} />
              <text x={LEFT - 6} y={geo.y(v)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--ink-2)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {compact(v)}
              </text>
            </g>
          ))}
          {MONTH_STARTS.map((d, m) => (
            <text key={d} x={geo.x(d)} y={height - 8} fontSize={11} fill="var(--ink-3)">
              {MONTHS[m]}
            </text>
          ))}
          {shown.map((l, k) => (
            <path
              key={l.year}
              d={l.values.map((v, i) => `${i ? 'L' : 'M'}${geo.x(i).toFixed(1)},${geo.y(v).toFixed(1)}`).join('')}
              fill="none"
              stroke={yearColor(k, shown.length)}
              strokeWidth={k === shown.length - 1 ? 2.5 : 2}
              strokeLinejoin="round"
            />
          ))}
          {ends.map((e) => (
            <text key={e.k} x={e.x + 6} y={e.y} dy="0.32em" fontSize={11.5} fontWeight={e.k === shown.length - 1 ? 650 : 500} fill="var(--ink)">
              {shown[e.k].year}
            </text>
          ))}
          {hover && (
            <>
              <line x1={geo.x(hover.i)} x2={geo.x(hover.i)} y1={TOP} y2={height - BOTTOM} stroke="var(--ink-3)" strokeDasharray="3 3" />
              {shown.map((l, k) =>
                hover.i < l.values.length ? (
                  <circle key={l.year} cx={geo.x(hover.i)} cy={geo.y(l.values[hover.i])} r={4} fill={yearColor(k, shown.length)} stroke="var(--surface)" strokeWidth={2} />
                ) : null,
              )}
            </>
          )}
        </svg>
      )}
      {hover && (
        <Tooltip x={hover.x} y={hover.y}>
          <div className="tl" style={{ marginBottom: 4 }}>
            Up to {dayLabel(hover.i)} <span className="muted">· change on the year before</span>
          </div>
          {[...shown].reverse().map((l, j, rev) => {
            const v = l.values[hover.i];
            const prev = rev[j + 1]?.values[hover.i];
            const k = shown.length - 1 - j;
            return (
              <div className="row" key={l.year}>
                <span>
                  <i className="key" style={{ background: yearColor(k, shown.length) }} />
                  {l.year}
                </span>
                <b>
                  {v === undefined ? '–' : chf(v)}
                  {v !== undefined && prev !== undefined && prev > 0 && <small className="delta"> {signedPct(v / prev - 1)}</small>}
                </b>
              </div>
            );
          })}
        </Tooltip>
      )}
    </div>
  );
}

export const signedPct = (v: number) => `${v >= 0 ? '+' : '−'}${pct(Math.abs(v))}`;
