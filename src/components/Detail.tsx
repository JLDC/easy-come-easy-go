import { useMemo, useState } from 'react';
import type { MonthPoint, Period, Rate, Totals } from '../lib/aggregate.ts';
import { averagedOver, chf, compact, monthLabel, pct, unitOf } from '../lib/format.ts';
import { grossOf, type NodeRef, type Part } from '../lib/nodes.ts';
import { roleVar, Tooltip } from './Tooltip.tsx';
import { useWidth } from './useSize.ts';

interface Props {
  node: NodeRef;
  chain: { id: string; label: string }[];
  value: number; // in the period, per month or week when the view says so
  count: number;
  parts: Part[];
  history: MonthPoint[];
  period: Period;
  totals: Totals;
  /** Share of the block one step closer to Total, as the flow labels show it. */
  share: { value: number; of: string } | null;
  rate: Rate;
  onSelect: (id: string) => void;
}

const SHOWN = 12;

export function Detail({ node, chain, value, count, parts, history, period, totals, share, rate, onSelect }: Props) {
  const [all, setAll] = useState(false);
  const color = node.role === 'unknown' ? 'var(--ink-3)' : roleVar(node.role);
  const base =
    node.role === 'income' || node.role === 'savings' || node.kind === 'kept'
      ? { v: totals.income, label: 'of income', same: 'Income' }
      : { v: totals.spent, label: 'of spending', same: 'Spent' };
  // The overall share adds nothing when it is the parent share again, or the node is the whole base.
  const showBase = base.v > 0 && node.kind !== 'total' && share?.of !== base.same && Math.abs(value - base.v) > 0.005;
  const months = totals.months;
  const total = value * totals.per;
  const shown = all ? parts : parts.slice(0, SHOWN);
  const max = Math.max(...parts.map((p) => Math.abs(p.value)), 1);
  const gross = grossOf(parts);
  const activeMonths = history.filter((h) => h.month >= period.from.slice(0, 7) && h.month <= period.to.slice(0, 7) && Math.abs(h.selected) > 0.005).length;

  return (
    <aside className="card detail" aria-label="Details">
      <div>
        <nav className="crumbs" aria-label="Path">
          {chain.slice(0, -1).map((c) => (
            <span key={c.id}>
              <button onClick={() => onSelect(c.id)}>{c.label}</button> ›
            </span>
          ))}
        </nav>
        <h3>
          <i style={{ width: 12, height: 12, borderRadius: 3, background: color, display: 'inline-block' }} />
          {node.label}
        </h3>
      </div>
      <div>
        <div className="hero">
          {chf(value)}
          <small>{unitOf(rate)}</small>
        </div>
        <div className="hint" style={{ marginTop: 3 }}>
          {period.label}
          {rate !== 'total'
            ? ` · ${chf(total)} in total, ${averagedOver(rate, totals.per)}`
            : months > 1
              ? ` · ${chf(total / months)} a month on average`
              : ''}
        </div>
      </div>
      {node.note && <div className="note">{node.note}</div>}
      {/* Shares hold for every block; line statistics only for blocks that stand for lines (not Kept or Drawn). */}
      {(share || showBase || node.filter) && (
        <div className="stats">
          {share && (
            <div>
              <span>Share of {share.of}</span>
              <b>{pct(share.value)}</b>
            </div>
          )}
          {showBase && (
            <div>
              <span>Share {base.label}</span>
              <b>{pct(value / base.v)}</b>
            </div>
          )}
          {node.filter && (
            <div>
              <span>Lines</span>
              <b>{count.toLocaleString('de-CH')}</b>
            </div>
          )}
          {node.filter && count > 0 && (
            <div>
              <span>Average per line</span>
              <b>{chf(total / count)}</b>
            </div>
          )}
          {node.filter && (
            <div>
              <span>Months with activity</span>
              <b>
                {activeMonths} of {months}
              </b>
            </div>
          )}
        </div>
      )}
      {node.filter && <History points={history} period={period} color={color} />}
      {parts.length > 0 && (
        <div>
          <div className="section-title">{breakdownTitle(node)}</div>
          <div className="ranked">
            {shown.map((p) => (
              <button key={p.id} onClick={() => onSelect(p.id)} title={`${p.label}: CHF ${chf(p.value)}${p.count ? ` (${p.count} lines)` : ''}`}>
                <span className="name">{p.label}</span>
                <span className="amt">
                  {chf(p.value / totals.per)}
                  {gross > 0 && <small>{pct(Math.abs(p.value) / gross)}</small>}
                </span>
                <span className="bar">
                  <i style={{ width: `${(Math.max(0, p.value) / max) * 100}%`, background: color }} />
                </span>
              </button>
            ))}
            {parts.length > SHOWN && (
              <button className="more" onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show all ${parts.length}`}
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}

function breakdownTitle(n: NodeRef): string {
  switch (n.kind) {
    case 'total':
      return 'Where it came from';
    case 'spent':
      return 'By group';
    case 'saved':
      return 'By kind';
    case 'group':
      return n.type === 'expense' ? 'By category' : 'By recipient';
    case 'income':
      return 'By payer';
    default:
      return 'By merchant';
  }
}

/** The selected node's monthly amounts over the whole history, the current period highlighted. */
function History({ points, period, color }: { points: MonthPoint[]; period: Period; color: string }) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const h = 96;
  const geo = useMemo(() => {
    if (!width) return null;
    const max = Math.max(1, ...points.map((p) => Math.max(0, p.selected)));
    const band = width / points.length;
    const bw = Math.max(1.5, Math.min(10, band * 0.7));
    return { max, band, bw };
  }, [points, width]);
  const inside = (m: string) => m >= period.from.slice(0, 7) && m <= period.to.slice(0, 7);
  return (
    <div>
      <div className="section-title" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>Every month</span>
        {geo && <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>max {compact(geo.max)}</span>}
      </div>
      <div ref={wrap}>
        {geo && (
          <svg width={width} height={h + 16} onPointerLeave={() => setHover(null)} role="img" aria-label="Monthly amounts">
            <line x1={0} x2={width} y1={h} y2={h} stroke="var(--axis)" />
            {points.map((p, i) => {
              const v = Math.max(0, p.selected);
              const bh = (v / geo.max) * (h - 4);
              const x = i * geo.band + (geo.band - geo.bw) / 2;
              return (
                <g key={p.month} onPointerMove={(e) => setHover({ i, x: e.clientX, y: e.clientY })}>
                  <rect x={i * geo.band} y={0} width={geo.band} height={h} fill="transparent" />
                  {bh > 0 && <rect x={x} y={h - bh} width={geo.bw} height={bh} rx={Math.min(2, geo.bw / 2)} fill={inside(p.month) ? color : 'var(--muted-mark)'} />}
                </g>
              );
            })}
            {points.map((p, i) =>
              p.month.endsWith('-01') ? (
                <text key={p.month} x={i * geo.band} y={h + 13} fontSize={10.5} fill="var(--ink-2)">
                  {p.month.slice(0, 4)}
                </text>
              ) : null,
            )}
          </svg>
        )}
      </div>
      {hover && points[hover.i] && (
        <Tooltip x={hover.x} y={hover.y}>
          <div className="tv">CHF {chf(points[hover.i].selected)}</div>
          <div className="tl">{monthLabel(points[hover.i].month)}</div>
        </Tooltip>
      )}
    </div>
  );
}
