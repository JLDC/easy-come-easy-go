import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { compact } from '../lib/format.ts';
import { Tooltip } from './Tooltip.tsx';
import { useWidth } from './useSize.ts';

export interface Layer {
  id: string;
  label: string;
  color: string;
  /** One value per point. */
  values: ArrayLike<number>;
  /** Drawn with a texture: an estimate rather than a booked amount. */
  hatch?: boolean;
  /** Clicking it opens its block. */
  pickable?: boolean;
}

export interface Tick {
  i: number;
  label: string;
  strong?: boolean;
}

interface Props {
  /** Bottom first. Positive values stack up from zero, negative ones down from it. */
  layers: Layer[];
  n: number;
  bars?: boolean;
  height: number;
  ticks: Tick[];
  /** Points of the selected period; the rest is dimmed. */
  shade?: [number, number] | null;
  /** A line at the sum of the layers. */
  total?: boolean;
  label: string;
  tip: (i: number, layer: string | null) => ReactNode;
  onPick?: (id: string) => void;
  /** Y axis labels; amounts by default. */
  format?: (v: number) => string;
}

const TOP = 10;
const BOTTOM = 26;
const LEFT = 48;
const RIGHT = 10;

/** Stacked areas (or bars) over time, with a crosshair tooltip and a pick on click. */
export function StackChart({ layers, n, bars, height, ticks, shade, total, label, tip, onPick, format = compact }: Props) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ i: number; layer: string | null; x: number; y: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const hatch = `hatch${useId().replace(/:/g, '')}`;

  const geo = useMemo(() => {
    if (!width || n < 1) return null;
    const lo = layers.map(() => new Float64Array(n));
    const hi = layers.map(() => new Float64Array(n));
    const sum = new Float64Array(n);
    let max = 0;
    let min = 0;
    for (let i = 0; i < n; i++) {
      let pos = 0;
      let neg = 0;
      layers.forEach((l, k) => {
        const v = l.values[i] || 0;
        if (v >= 0) {
          lo[k][i] = pos;
          hi[k][i] = pos += v;
        } else {
          hi[k][i] = neg;
          lo[k][i] = neg += v;
        }
        sum[i] += v;
      });
      max = Math.max(max, pos, sum[i]);
      min = Math.min(min, neg, sum[i]);
    }
    const plot = height - TOP - BOTTOM;
    const { top, bottom, ticks: yTicks } = yAxis(min, max);
    const y = (v: number) => TOP + ((top - v) / (top - bottom)) * plot;
    const inner = width - LEFT - RIGHT;
    const band = inner / n;
    const x = bars ? (i: number) => LEFT + (i + 0.5) * band : (i: number) => LEFT + (n > 1 ? (i * inner) / (n - 1) : inner / 2);
    return { lo, hi, sum, y, x, band, yTicks, inner };
  }, [layers, n, bars, height, width]);

  const pointAt = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    const px = clientX - r.left - LEFT;
    const i = bars ? Math.floor(px / geo!.band) : Math.round((px / geo!.inner) * (n - 1));
    const at = Math.max(0, Math.min(n - 1, i));
    const py = clientY - r.top;
    // The layer under the pointer: the one whose band at this point spans it.
    const k = layers.findIndex((_, k) => py <= geo!.y(geo!.lo[k][at]) + 0.5 && py >= geo!.y(geo!.hi[k][at]) - 0.5 && geo!.hi[k][at] !== geo!.lo[k][at]);
    return { i: at, layer: k >= 0 ? layers[k].id : null };
  };

  const area = (k: number) => {
    const { lo, hi, x, y } = geo!;
    let d = '';
    for (let i = 0; i < n; i++) d += `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(hi[k][i]).toFixed(1)}`;
    for (let i = n - 1; i >= 0; i--) d += `L${x(i).toFixed(1)},${y(lo[k][i]).toFixed(1)}`;
    return `${d}Z`;
  };

  const hovered = hover?.layer ?? null;
  const picking = hovered && onPick && layers.find((l) => l.id === hovered)?.pickable;

  return (
    <div ref={wrap} className="stack-chart">
      {geo && (
        <svg
          ref={svgRef}
          width={width}
          height={height}
          role="img"
          aria-label={label}
          style={{ cursor: picking ? 'pointer' : 'crosshair' }}
          onPointerMove={(e) => setHover({ ...pointAt(e.clientX, e.clientY), x: e.clientX, y: e.clientY })}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => {
            const p = pointAt(e.clientX, e.clientY);
            if (p.layer && onPick && layers.find((l) => l.id === p.layer)?.pickable) onPick(p.layer);
          }}
        >
          <defs>
            <pattern id={hatch} patternUnits="userSpaceOnUse" width={6} height={6} patternTransform="rotate(45)">
              <line x1={0} y1={0} x2={0} y2={6} stroke="var(--surface)" strokeWidth={2} strokeOpacity={0.55} />
            </pattern>
          </defs>
          {geo.yTicks.map((v) => (
            <g key={v}>
              <line x1={LEFT} x2={width - RIGHT} y1={geo.y(v)} y2={geo.y(v)} stroke={v === 0 ? 'var(--axis)' : 'var(--grid)'} />
              <text x={LEFT - 6} y={geo.y(v)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--ink-2)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {format(v)}
              </text>
            </g>
          ))}
          {layers.map((l, k) => {
            const dim = hovered && hovered !== l.id ? 0.55 : 1;
            if (bars) {
              const w = Math.max(1, Math.min(22, geo.band - 2));
              return (
                <g key={l.id} opacity={dim}>
                  {Array.from({ length: n }, (_, i) => {
                    const y0 = geo.y(geo.lo[k][i]);
                    const y1 = geo.y(geo.hi[k][i]);
                    if (y0 - y1 < 0.5) return null;
                    const r = { x: geo.x(i) - w / 2, y: y1, width: w, height: y0 - y1 };
                    return (
                      <g key={i}>
                        <rect {...r} fill={l.color} stroke="var(--surface)" strokeWidth={1} />
                        {l.hatch && <rect {...r} fill={`url(#${hatch})`} />}
                      </g>
                    );
                  })}
                </g>
              );
            }
            const d = area(k);
            return (
              <g key={l.id} opacity={dim}>
                <path d={d} fill={l.color} stroke="var(--surface)" strokeWidth={1} strokeLinejoin="round" />
                {l.hatch && <path d={d} fill={`url(#${hatch})`} />}
              </g>
            );
          })}
          {total && layers.length > 1 && (
            <path
              d={Array.from({ length: n }, (_, i) => `${i ? 'L' : 'M'}${geo.x(i).toFixed(1)},${geo.y(geo.sum[i]).toFixed(1)}`).join('')}
              fill="none"
              stroke="var(--ink)"
              strokeWidth={1.5}
              strokeLinejoin="round"
              pointerEvents="none"
            />
          )}
          {shade &&
            [
              [0, shade[0]],
              [shade[1] + 1, n],
            ].map(([a, b]) => {
              if (b <= a) return null;
              // Where point i's slot starts: halfway from the point before it, or the plot's edge.
              const edge = (i: number) =>
                bars ? LEFT + i * geo.band : i <= 0 ? LEFT : i >= n ? width - RIGHT : (geo.x(i - 1) + geo.x(i)) / 2;
              return (
                <rect
                  key={a}
                  x={edge(a)}
                  width={Math.max(0, edge(b) - edge(a))}
                  y={TOP - 4}
                  height={height - TOP - BOTTOM + 4}
                  fill="var(--surface)"
                  opacity={0.62}
                  pointerEvents="none"
                />
              );
            })}
          {ticks.map((t) => (
            <text
              key={t.i}
              x={bars ? geo.x(t.i) - geo.band / 2 : geo.x(t.i)}
              y={height - 8}
              fontSize={11}
              fill={t.strong ? 'var(--ink-2)' : 'var(--ink-3)'}
              fontWeight={t.strong ? 600 : 400}
            >
              {t.label}
            </text>
          ))}
          {hover && (
            <line
              x1={geo.x(hover.i)}
              x2={geo.x(hover.i)}
              y1={TOP - 4}
              y2={height - BOTTOM}
              stroke="var(--ink-3)"
              strokeDasharray="3 3"
              pointerEvents="none"
            />
          )}
        </svg>
      )}
      {hover && (
        <Tooltip x={hover.x} y={hover.y}>
          {tip(hover.i, hover.layer)}
        </Tooltip>
      )}
    </div>
  );
}

/**
 * A y axis over [min, max] with about four round steps. A small dip below zero gets only the room it
 * needs, a fifth of a step at a time, rather than a whole empty step.
 */
export function yAxis(min: number, max: number): { top: number; bottom: number; ticks: number[] } {
  const step = niceStep((max - Math.min(0, min) || 1) / 4);
  // Nothing above zero: the axis ends at zero (a drawdown), unless there is nothing at all to draw.
  // A hair of slack, so shares that add up to 1 up to rounding still top out at 100%.
  const top = max > 0 ? Math.ceil(max / step - 1e-9) * step : min < 0 ? 0 : step;
  const bottom = min < 0 ? Math.floor(min / (step / 5) + 1e-9) * (step / 5) : 0;
  const ticks: number[] = [];
  for (let v = Math.ceil(bottom / step) * step; v <= top + step / 2; v += step) ticks.push(v || 0);
  return { top, bottom, ticks };
}

export function niceStep(v: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(1e-9, v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
