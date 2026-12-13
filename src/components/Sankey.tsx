import { sankey, sankeyLinkHorizontal, type SankeyLink, type SankeyNode } from 'd3-sankey';
import { useLayoutEffect, useMemo, useState } from 'react';
import { divisorOf, LEVEL, shareOf, type Flow, type FlowLink, type FlowNode, type Rate, type Totals } from '../lib/aggregate.ts';
import { chf, compact, pct } from '../lib/format.ts';
import { roleVar, Tooltip } from './Tooltip.tsx';
import { FONT, textWidth, useWidth } from './useSize.ts';

type N = SankeyNode<FlowNode, FlowLink>;
type L = SankeyLink<FlowNode, FlowLink>;

const NODE_W = 12;
const PAD = 16;
const GAP = 7; // label distance from its node
const LEVEL_TOTAL = LEVEL.total;
const LEVEL_SPENT = LEVEL.spent;
const LEVEL_GROUP = LEVEL.group;

interface Props {
  flow: Flow;
  selectedId: string;
  rate: Rate;
  onActivate: (node: FlowNode) => void;
}

// SVG collapses the two spaces before the value into one, so measure it with one.
type Share = ReturnType<typeof shareOf>;
const tail = (n: FlowNode, share: Share) => `${chf(n.value)}${share ? ` · ${pct(share.value)}` : ''}`;
const labelOf = (n: FlowNode, share: Share) => `${n.label} ${tail(n, share)}`;

function truncate(s: string, max: number, font = FONT): string {
  if (textWidth(s, font) <= max) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (textWidth(`${s.slice(0, mid)}…`, font) <= max) lo = mid;
    else hi = mid - 1;
  }
  return `${s.slice(0, lo)}…`;
}

export function Sankey({ flow, selectedId, rate, onActivate }: Props) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  // A hovered link is known by its ends, not its place in the list: a new layout (a block collapsed, the view
  // reset) can drop or reorder links while the pointer stays put, and the stale hover must then find nothing.
  const [hover, setHover] = useState<{ node?: string; link?: string; x: number; y: number } | null>(null);

  const layout = useMemo(() => {
    if (!width || !flow.nodes.length) return null;
    const inner = width - 28; // the svg sits inside 14px padding on each side
    const levels = flow.nodes.map((n) => n.level);
    const first = Math.min(...levels);
    const last = Math.max(...levels);
    const shares = new Map(flow.nodes.map((n) => [n.id, shareOf(n, flow)]));
    const widest = (level: number) =>
      Math.max(
        0,
        ...flow.nodes
          .filter((n) => n.level === level)
          .map((n) => textWidth(labelOf(n, shares.get(n.id) ?? null), n.id === selectedId ? `700 ${FONT}` : FONT) + (n.expandable ? 16 : 0)),
      );
    const margins = (min: number, max: number) => ({
      left: Math.min(260, widest(min) + GAP + 4),
      right: Math.min(300, widest(max) + GAP + 4),
    });
    const fits = (min: number, max: number) => {
      const { left, right } = margins(min, max);
      const gap = (inner - left - right) / Math.max(1, max - min);
      // Total, Spent and Saved are a few tall nodes whose labels can sit over their links; only
      // the columns of stacked labels (income lines, groups, categories) need the room.
      let need = 0;
      for (let l = min + 1; l < max; l++) {
        if (l === LEVEL_TOTAL || l === LEVEL_SPENT) continue;
        need = Math.max(need, Math.min(220, widest(l)) + NODE_W + GAP * 2 + 16);
      }
      return gap >= need;
    };

    // Too many columns to label: fold away the side the reader is not looking at. Income columns
    // (left of Total) go when the selection is on the spending side, breakdowns right of the groups
    // go when it is on the income side.
    const focus = flow.nodes.find((n) => n.id === selectedId)?.level ?? LEVEL_SPENT;
    let min = first;
    let max = last;
    while (!fits(min, max)) {
      if (focus > LEVEL_TOTAL && min < LEVEL_TOTAL) min++;
      else if (focus <= LEVEL_TOTAL && max > LEVEL_GROUP) max--;
      else break;
    }
    const nodes = flow.nodes.filter((n) => n.level >= min && n.level <= max);
    const kept = new Set(nodes.map((n) => n.id));
    const links = flow.links.filter((l) => kept.has(l.source) && kept.has(l.target));

    const perColumn = new Map<number, number>();
    for (const n of nodes) perColumn.set(n.level, (perColumn.get(n.level) ?? 0) + 1);
    const crowded = Math.max(...perColumn.values());
    // Every node gets a label row, however many a column holds ("show all" can list a hundred merchants):
    // the padding alone keeps labels a line apart, and the chart grows tall enough for it.
    const pad = PAD;
    const height = Math.max(480, crowded * 30 + 20);
    const { left, right } = margins(min, max);
    const gen = sankey<FlowNode, FlowLink>()
      .nodeId((d) => d.id)
      .nodeAlign((d) => (d as N).level - min)
      .nodeWidth(NODE_W)
      .nodePadding(pad)
      .nodeSort((a, b) => a.order - b.order)
      .extent([
        [left, 8],
        [Math.max(left + 200, inner - right), height - 8],
      ]);
    const graph = gen({
      nodes: nodes.map((n) => ({ ...n })),
      links: links.map((l) => ({ ...l })),
    });
    const columns = max - min;
    const colGap = columns > 0 ? (Math.max(200, inner - left - right) - NODE_W) / columns : inner;
    const folded = min > first ? 'Income columns are folded away to make room.' : max < last ? 'Deeper breakdowns are folded away to make room.' : '';
    return { ...graph, inner, height, min, max, colGap, folded, shares };
  }, [flow, width, selectedId]);

  // On a narrow screen, keep the chosen block in the scrollable part of the diagram.
  useLayoutEffect(() => {
    const viewport = wrap.current?.parentElement;
    const selected = layout?.nodes.find((n) => n.id === selectedId);
    if (!viewport || !selected || viewport.clientWidth >= width) return;
    const x = selected.x0 ?? 0;
    viewport.scrollLeft = x - viewport.clientWidth * (selected.level === layout?.min ? 0.75 : 0.25);
  }, [selectedId, layout, width, wrap]);

  // Links lit up by hovering: everything upstream and downstream of the hovered node or link.
  const lit = useMemo(() => {
    if (!layout || !hover) return null;
    const set = new Set<number>();
    const links = layout.links as L[];
    const walk = (id: string, dir: 'up' | 'down') => {
      links.forEach((l, i) => {
        const s = (l.source as N).id;
        const t = (l.target as N).id;
        if ((dir === 'down' && s === id) || (dir === 'up' && t === id)) {
          if (set.has(i)) return;
          set.add(i);
          walk(dir === 'down' ? t : s, dir);
        }
      });
    };
    if (hover.node) {
      if (!layout.nodes.some((n) => n.id === hover.node)) return null;
      walk(hover.node, 'up');
      walk(hover.node, 'down');
    } else if (hover.link !== undefined) {
      const i = links.findIndex((l) => `${(l.source as N).id}>${(l.target as N).id}` === hover.link);
      if (i < 0) return null;
      set.add(i);
      walk((links[i].source as N).id, 'up');
      walk((links[i].target as N).id, 'down');
    }
    return set;
  }, [hover, layout]);

  const path = sankeyLinkHorizontal();
  // d3-sankey overwrites each node's value with the larger of its inflow and outflow, which differs from
  // the accounting value wherever refunds join a node. Labels and tooltips read the flow's own value.
  const byId = useMemo(() => new Map(flow.nodes.map((n) => [n.id, n])), [flow]);
  const hovered = hover?.node ? byId.get(hover.node) : undefined;
  const hoveredLink = hover?.link !== undefined ? (layout?.links as L[] | undefined)?.find((l) => `${(l.source as N).id}>${(l.target as N).id}` === hover.link) : undefined;

  return (
    <div ref={wrap} className="flow" style={{ padding: '6px 14px 14px' }}>
      {layout?.folded && <div className="fold-note">{layout.folded} Collapse a breakdown to bring them back.</div>}
      {layout && (
        <svg width={layout.inner} height={layout.height} role="group" aria-label="Money flow from income to spending and saving">
          <g>
            {(layout.links as L[]).map((l, i) => {
              const s = l.source as N;
              const t = l.target as N;
              const dim = lit && !lit.has(i);
              return (
                <path
                  key={`${s.id}>${t.id}`}
                  className="link"
                  style={{ d: `path('${path(l)}')` } as React.CSSProperties}
                  stroke={roleVar(l.role)}
                  strokeOpacity={dim ? 0.07 : lit ? 0.55 : 'var(--link-opacity)'}
                  strokeWidth={Math.max(1, l.width ?? 1)}
                  onPointerMove={(e) => setHover({ link: `${s.id}>${t.id}`, x: e.clientX, y: e.clientY })}
                  onPointerLeave={() => setHover(null)}
                />
              );
            })}
          </g>
          {(layout.nodes as N[]).map((n) => {
            const x0 = n.x0 ?? 0;
            const x1 = n.x1 ?? 0;
            const y0 = n.y0 ?? 0;
            const y1 = n.y1 ?? 0;
            const h = Math.max(2, y1 - y0);
            const leftSide = n.level === layout.min && layout.max > layout.min;
            const lastCol = n.level === layout.max;
            // Total, Spent, Saved and Kept are hubs: tall nodes with the name over the value, set over their links.
            const hub = !leftSide && !lastCol && (n.kind === 'total' || n.kind === 'spent' || n.kind === 'saved' || n.kind === 'kept');
            const room = leftSide ? x0 - GAP - 4 : lastCol ? layout.inner - x1 - GAP : layout.colGap - NODE_W - GAP * 2;
            const sel = n.id === selectedId;
            const font = sel ? `700 ${FONT}` : FONT;
            const togRoom = room - (n.expandable ? 14 : 0);
            // Short of room, drop the value and share before cutting the name: the tooltip and the panel show them.
            const share = layout.shares.get(n.id) ?? null;
            const amount = byId.get(n.id)?.value ?? 0;
            const withValue = hub ? textWidth(chf(amount)) <= room : textWidth(labelOf(byId.get(n.id) ?? n, share), font) <= togRoom;
            const withShare = share && (!hub || textWidth(tail(byId.get(n.id) ?? n, share)) <= room);
            const short = n.kind === 'saved' ? 'Saved' : n.kind === 'kept' ? 'Kept' : n.label;
            const name = textWidth(n.label, font) <= togRoom ? n.label : truncate(short, Math.max(16, togRoom), font);
            const dim = lit && hover?.node !== n.id && ![...lit].some((i) => {
              const l = (layout.links as L[])[i];
              return (l.source as N).id === n.id || (l.target as N).id === n.id;
            });
            const toggle = n.expandable ? (n.kind === 'more' ? '+ ' : n.expanded ? '− ' : '+ ') : '';
            const action = n.expanded ? (sel ? 'collapse' : 'select') : 'expand';
            const describe = `${n.label}, ${chf(amount)} francs${share ? `, ${pct(share.value)} of ${share.of}` : ''}${rate !== 'total' ? ` per ${rate}` : ''}${n.expandable ? `. Press Enter to ${action}` : ''}`;
            return (
              <g
                key={n.id}
                className="node"
                tabIndex={0}
                role="button"
                aria-label={describe}
                aria-pressed={sel}
                aria-expanded={n.expandable ? n.expanded : undefined}
                onClick={() => onActivate(n)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onActivate(n);
                  }
                }}
                onPointerMove={(e) => setHover({ node: n.id, x: e.clientX, y: e.clientY })}
                onPointerLeave={() => setHover(null)}
                opacity={dim ? 0.35 : 1}
              >
                <rect
                  className="hit"
                  x={x0 - 4}
                  y={y0 - 4}
                  width={x1 - x0 + 8}
                  height={h + 8}
                  fill="transparent"
                  rx={4}
                />
                <rect
                  x={x0}
                  y={y0}
                  width={x1 - x0}
                  height={h}
                  rx={2}
                  fill={roleVar(n.role)}
                  stroke={sel ? 'var(--ink)' : 'none'}
                  strokeWidth={sel ? 2 : 0}
                />
                <text
                  className={`label${sel ? ' sel' : ''}`}
                  x={leftSide ? x0 - GAP : x1 + GAP}
                  y={(y0 + y1) / 2}
                  dy={hub ? '-0.3em' : '0.35em'}
                  textAnchor={leftSide ? 'end' : 'start'}
                >
                  {toggle && <tspan className="tog">{toggle}</tspan>}
                  {name}
                  {withValue && (
                    <tspan className="v" {...(hub ? { x: x1 + GAP, dy: '1.3em' } : {})}>
                      {hub ? chf(amount) : ` ${chf(amount)}`}
                      {withShare && <tspan className="p">{` · ${pct(share.value)}`}</tspan>}
                    </tspan>
                  )}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {hover && hovered && (
        <Tooltip x={hover.x} y={hover.y}>
          <NodeTip node={hovered} selected={hovered.id === selectedId} totals={flow.totals} rate={rate} share={layout!.shares.get(hovered.id) ?? null} />
        </Tooltip>
      )}
      {hover && hoveredLink && (
        <Tooltip x={hover.x} y={hover.y}>
          <div className="tv">
            CHF {chf(hoveredLink.value)}
            {rate !== 'total' && <span className="tl"> / {rate}</span>}
          </div>
          <div className="tl">
            {(hoveredLink.source as N).label} → {(hoveredLink.target as N).label}
          </div>
        </Tooltip>
      )}
    </div>
  );
}

function NodeTip({ node, selected, totals, rate, share }: { node: FlowNode; selected: boolean; totals: Totals; rate: Rate; share: Share }) {
  const base =
    node.role === 'income' || node.role === 'savings' || node.kind === 'kept'
      ? { v: totals.income, label: 'of income', same: 'Income' }
      : { v: totals.spent, label: 'of spending', same: 'Spent' };
  return (
    <>
      <div className="tv">
        CHF {chf(node.value)}
        {rate !== 'total' && <span className="tl"> / {rate}</span>}
      </div>
      <div>{node.label}</div>
      <hr />
      {share && (
        <div className="row">
          <span>Share of {share.of}</span>
          <b>{pct(share.value)}</b>
        </div>
      )}
      {base.v > 0 && node.kind !== 'total' && share?.of !== base.same && (
        <div className="row">
          <span>Share {base.label}</span>
          <b>{pct(node.value / base.v)}</b>
        </div>
      )}
      {(['total', 'month', 'week'] as const)
        .filter((r) => r !== rate && !(r === 'month' && totals.months === 1))
        .map((r) => (
          <div className="row" key={r}>
            <span>{r === 'total' ? 'In total' : `Per ${r}`}</span>
            <b>{compact((node.value * totals.per) / divisorOf(r, totals.months))}</b>
          </div>
        ))}
      <div className="tl" style={{ marginTop: 6, fontSize: 11.5 }}>
        {node.kind === 'more'
          ? 'Click to show them all'
          : node.expandable
            ? node.expanded
              ? selected ? 'Click to collapse' : 'Click to select'
              : 'Click to break down'
            : 'Click for details'}
      </div>
    </>
  );
}
