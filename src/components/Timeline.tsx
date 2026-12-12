import { useMemo, useRef, useState } from 'react';
import type { MonthPoint, Period, Role } from '../lib/aggregate.ts';
import { chf, compact, monthLabel, monthShort } from '../lib/format.ts';
import { roleVar, Tooltip } from './Tooltip.tsx';
import { useWidth } from './useSize.ts';

interface Props {
  points: MonthPoint[];
  period: Period;
  /** Role of the selected node when it is a part of income, spending or saving (null: show the plain totals). */
  emphasis: { role: Role; label: string } | null;
  onPick: (fromMonth: string, toMonth: string) => void;
}

const H = 200;
const TOP = 16;
const BOTTOM = 38;
const LEFT = 44;
const BAR_MAX = 18;

/** Round a bar's outer end (4px), keep the baseline end square. */
function bar(x: number, w: number, y0: number, y1: number): string {
  const h = Math.abs(y1 - y0);
  if (h < 0.5) return '';
  const r = Math.min(3, h, w / 2);
  const up = y1 < y0;
  const yEnd = y1;
  if (up) {
    return `M${x},${y0}V${yEnd + r}Q${x},${yEnd} ${x + r},${yEnd}H${x + w - r}Q${x + w},${yEnd} ${x + w},${yEnd + r}V${y0}Z`;
  }
  return `M${x},${y0}V${yEnd - r}Q${x},${yEnd} ${x + r},${yEnd}H${x + w - r}Q${x + w},${yEnd} ${x + w},${yEnd - r}V${y0}Z`;
}

export function Timeline({ points, period, emphasis, onPick }: Props) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const geo = useMemo(() => {
    if (!width || !points.length) return null;
    const inner = width - LEFT - 12;
    const band = inner / points.length;
    const bw = Math.max(2, Math.min(BAR_MAX, band * 0.62));
    const out = points.map((p) => p.spent + p.saved);
    const mags = [...points.map((p) => p.income), ...out].filter((v) => v > 0).sort((a, b) => a - b);
    const q = mags.length ? mags[Math.floor(mags.length * 0.9)] : 1;
    const cap = q * 1.6;
    const maxUp = Math.max(1, ...points.map((p) => p.income));
    const maxDown = Math.max(1, ...out);
    const up = Math.min(maxUp, cap);
    const down = Math.min(maxDown, cap);
    const plot = H - TOP - BOTTOM;
    const k = plot / (up + down);
    const zero = TOP + up * k;
    const y = (v: number) => zero - v * k;
    const step = niceStep(Math.max(up, down) / 2);
    const ticks: number[] = [];
    for (let v = step; v <= up; v += step) ticks.push(v);
    for (let v = -step; v >= -down; v -= step) ticks.push(v);
    return { band, bw, y, zero, up, down, ticks, x: (i: number) => LEFT + i * band + (band - bw) / 2 };
  }, [points, width]);

  const inside = (m: string) => m >= period.from.slice(0, 7) && m <= period.to.slice(0, 7);
  const indexAt = (clientX: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(points.length - 1, Math.floor((clientX - r.left - LEFT) / geo!.band)));
  };

  return (
    <div className="card timeline">
      <div className="card-head">
        <h2>Month by month</h2>
        <span className="sub">Drag across months to choose a period; click a year to select it.</span>
        <span className="spacer" />
        <div className="legend">
          {emphasis ? (
            <>
              <span>
                <i className="sw" style={{ background: emphasis.role === 'unknown' ? 'var(--ink-2)' : roleVar(emphasis.role) }} />
                {emphasis.label}
              </span>
              <span>
                <i className="sw" style={{ background: 'var(--muted-mark)' }} />
                Everything else
              </span>
            </>
          ) : (
            <>
              <span>
                <i className="sw" style={{ background: 'var(--income)' }} />
                Income
              </span>
              <span>
                <i className="sw" style={{ background: 'var(--expense)' }} />
                Spent
              </span>
              <span>
                <i className="sw" style={{ background: 'var(--savings)' }} />
                Saved & invested
              </span>
            </>
          )}
        </div>
      </div>
      <div ref={wrap} style={{ padding: '4px 6px 8px 0' }}>
        {geo && (
          <svg
            ref={svgRef}
            width={width}
            height={H}
            role="img"
            aria-label="Monthly income above the axis, spending and saving below"
            onPointerDown={(e) => {
              const i = indexAt(e.clientX);
              (e.target as Element).setPointerCapture?.(e.pointerId);
              setDrag({ a: i, b: i });
            }}
            onPointerMove={(e) => {
              const i = indexAt(e.clientX);
              if (drag) setDrag({ ...drag, b: i });
              setHover({ i, x: e.clientX, y: e.clientY });
            }}
            onPointerUp={() => {
              if (drag) {
                const a = Math.min(drag.a, drag.b);
                const b = Math.max(drag.a, drag.b);
                onPick(points[a].month, points[b].month);
              }
              setDrag(null);
            }}
            onPointerLeave={() => setHover(null)}
          >
            {geo.ticks.map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={width - 8} y1={geo.y(v)} y2={geo.y(v)} stroke="var(--grid)" />
                <text x={LEFT - 6} y={geo.y(v)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--ink-2)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {compact(Math.abs(v))}
                </text>
              </g>
            ))}
            {points.map((p, i) => {
              const x = geo.x(i);
              const dim = !inside(p.month);
              const clipUp = p.income > geo.up + 0.5;
              const out = p.spent + p.saved;
              const clipDown = out > geo.down + 0.5;
              const inc = Math.min(p.income, geo.up);
              const sp = Math.min(p.spent, geo.down);
              const sv = Math.max(0, Math.min(out, geo.down) - sp);
              const muted = 'var(--muted-mark)';
              const sel = Math.max(0, p.selected);
              const selColor = emphasis ? (emphasis.role === 'unknown' ? 'var(--ink-2)' : roleVar(emphasis.role)) : '';
              return (
                <g key={p.month} opacity={dim ? 0.32 : 1}>
                  <path d={bar(x, geo.bw, geo.zero - 1, geo.y(inc))} fill={emphasis ? muted : 'var(--income)'} />
                  <path d={bar(x, geo.bw, geo.zero + 1, geo.y(-sp))} fill={emphasis ? muted : 'var(--expense)'} />
                  {sv > 0.5 && <path d={bar(x, geo.bw, geo.y(-sp) + 2, geo.y(-(sp + sv)))} fill={emphasis ? muted : 'var(--savings)'} />}
                  {emphasis && sel > 0 && emphasis.role === 'income' && <path d={bar(x, geo.bw, geo.zero - 1, geo.y(Math.min(sel, geo.up)))} fill={selColor} />}
                  {emphasis && sel > 0 && (emphasis.role === 'expense' || emphasis.role === 'unknown') && (
                    <path d={bar(x, geo.bw, geo.zero + 1, geo.y(-Math.min(sel, geo.down)))} fill={selColor} />
                  )}
                  {emphasis && sel > 0 && emphasis.role === 'savings' && (
                    <path d={bar(x, geo.bw, geo.y(-sp) + 2, geo.y(-Math.min(sp + sel, geo.down)))} fill={selColor} />
                  )}
                  {clipUp && <Clip x={x} w={geo.bw} y={geo.y(geo.up)} label={compact(p.income)} above />}
                  {clipDown && <Clip x={x} w={geo.bw} y={geo.y(-geo.down)} label={compact(out)} />}
                </g>
              );
            })}
            <line x1={LEFT} x2={width - 8} y1={geo.zero} y2={geo.zero} stroke="var(--axis)" />
            {points.map((p, i) =>
              p.month.endsWith('-01') || i === 0 ? (
                <text
                  key={`y${p.month}`}
                  x={geo.x(i)}
                  y={H - 6}
                  fontSize={11.5}
                  fill="var(--ink-2)"
                  fontWeight={600}
                  style={{ cursor: 'pointer' }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onPick(`${p.month.slice(0, 4)}-01`, `${p.month.slice(0, 4)}-12`)}
                >
                  {p.month.endsWith('-01') ? p.month.slice(0, 4) : monthShort(p.month)}
                </text>
              ) : null,
            )}
            {drag && (
              <rect
                x={LEFT + Math.min(drag.a, drag.b) * geo.band}
                width={(Math.abs(drag.b - drag.a) + 1) * geo.band}
                y={TOP - 8}
                height={H - TOP - BOTTOM + 16}
                fill="var(--accent)"
                opacity={0.12}
                pointerEvents="none"
              />
            )}
            {hover && !drag && (
              <rect
                x={LEFT + hover.i * geo.band}
                width={geo.band}
                y={TOP - 8}
                height={H - TOP - BOTTOM + 16}
                fill="var(--hover)"
                pointerEvents="none"
              />
            )}
          </svg>
        )}
      </div>
      {hover && !drag && points[hover.i] && (
        <Tooltip x={hover.x} y={hover.y}>
          <MonthTip p={points[hover.i]} emphasis={emphasis} />
        </Tooltip>
      )}
    </div>
  );
}

function Clip({ x, w, y, label, above }: { x: number; w: number; y: number; label: string; above?: boolean }) {
  // Two surface-coloured slashes mark a bar cut short to keep the other months readable.
  const m = above ? y + 7 : y - 7;
  return (
    <g pointerEvents="none">
      <path d={`M${x - 1},${m + 2}L${x + w + 1},${m - 2}M${x - 1},${m + 5}L${x + w + 1},${m + 1}`} stroke="var(--surface)" strokeWidth={2} />
      <text x={x + w / 2} y={above ? y - 4 : y + 12} fontSize={10.5} textAnchor="middle" fill="var(--ink-2)" fontWeight={600}>
        {label}
      </text>
    </g>
  );
}

function MonthTip({ p, emphasis }: { p: MonthPoint; emphasis: Props['emphasis'] }) {
  const net = p.income - p.spent - p.saved;
  return (
    <>
      <div className="tl" style={{ marginBottom: 4 }}>
        {monthLabel(p.month)}
      </div>
      {emphasis && (
        <>
          <div className="row">
            <span>
              <i className="key" style={{ background: emphasis.role === 'unknown' ? 'var(--ink-2)' : roleVar(emphasis.role) }} />
              {emphasis.label}
            </span>
            <b>{chf(p.selected)}</b>
          </div>
          <hr />
        </>
      )}
      <div className="row">
        <span>
          <i className="key" style={{ background: 'var(--income)' }} />
          Income
        </span>
        <b>{chf(p.income)}</b>
      </div>
      <div className="row">
        <span>
          <i className="key" style={{ background: 'var(--expense)' }} />
          Spent
        </span>
        <b>{chf(p.spent)}</b>
      </div>
      <div className="row">
        <span>
          <i className="key" style={{ background: 'var(--savings)' }} />
          Saved & invested
        </span>
        <b>{chf(p.saved)}</b>
      </div>
      <hr />
      <div className="row">
        <span>{net >= 0 ? 'Kept' : 'From balance'}</span>
        <b>{chf(Math.abs(net))}</b>
      </div>
    </>
  );
}

function niceStep(v: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(1, v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
