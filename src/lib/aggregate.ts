import { chf } from './format.ts';
import type { Categorized, GroupType, Taxonomy } from './types.ts';

export interface Period {
  id: string;
  label: string;
  from: string; // inclusive, YYYY-MM-DD
  to: string; // inclusive, YYYY-MM-DD
}

/** Whether figures are totals over the period or averages per month or per week of it. */
export type Rate = 'total' | 'month' | 'week';

export interface View {
  period: Period;
  netShared: boolean;
  rate: Rate;
}

/** Weeks in an average month, so a weekly figure is the monthly one divided by this. */
export const WEEKS_PER_MONTH = 365.25 / 12 / 7;

/** What a period's totals are divided by for a rate: 1, its covered months, or the weeks in them. */
export function divisorOf(rate: Rate, months: number): number {
  return rate === 'month' ? months : rate === 'week' ? months * WEEKS_PER_MONTH : 1;
}

/** What money a node stands for. Every field given must match. */
export interface NodeFilter {
  type?: GroupType;
  types?: GroupType[];
  group?: string;
  category?: string;
  merchant?: string;
  /** For "+N more" nodes: the members they fold. */
  merchants?: string[];
  categories?: string[];
  groups?: string[];
}

export type Role = 'income' | 'expense' | 'savings' | 'balance' | 'unknown';

export type NodeKind =
  | 'payer'
  | 'income'
  | 'total'
  | 'spent'
  | 'saved'
  | 'group'
  | 'category'
  | 'merchant'
  | 'kept'
  | 'drawn'
  | 'refund'
  | 'more';

export interface FlowNode {
  id: string;
  label: string;
  kind: NodeKind;
  role: Role;
  level: number; // column, before empty columns are dropped
  value: number; // CHF (per month when the view says so), always > 0
  order: number;
  parent?: string; // the node this one breaks down
  filter: NodeFilter | null; // null: derived node with no lines of its own (kept / drawn)
  expandable: boolean;
  expanded: boolean;
  note?: string;
}

export interface FlowLink {
  source: string;
  target: string;
  value: number;
  role: Role;
}

export interface Flow {
  nodes: FlowNode[];
  links: FlowLink[];
  totals: Totals;
}

export interface Totals {
  income: number;
  spent: number;
  saved: number;
  net: number; // income + refunds-from-savings − spent − saved
  months: number;
  /** What the figures were divided by for the view's rate; multiply by it to get back to totals. */
  per: number;
}

export function groupOf(category: string): string {
  return category.slice(0, category.indexOf('.'));
}

export function categoryOf(t: Categorized, netShared: boolean): string {
  return netShared ? t.netCategory : t.category;
}

/** Calendar months touched by [from, to], e.g. 2025-01-15..2025-03-01 → 3. */
export function monthsBetween(from: string, to: string): number {
  if (to < from) return 0;
  const y1 = Number(from.slice(0, 4));
  const m1 = Number(from.slice(5, 7));
  const y2 = Number(to.slice(0, 4));
  const m2 = Number(to.slice(5, 7));
  return (y2 - y1) * 12 + (m2 - m1) + 1;
}

export function dataRange(txns: Categorized[]): { from: string; to: string } {
  let from = '9999-12-31';
  let to = '0000-01-01';
  for (const t of txns) {
    if (t.date < from) from = t.date;
    if (t.date > to) to = t.date;
  }
  return { from, to };
}

/** Months of data a period actually covers, so per-month averages ignore months before the first export. */
export function coveredMonths(period: Period, range: { from: string; to: string }): number {
  const from = period.from > range.from ? period.from : range.from;
  const to = period.to < range.to ? period.to : range.to;
  return Math.max(1, monthsBetween(from, to));
}

/** "2026-01" plus n months, as YYYY-MM. */
export function addMonths(month: string, n: number): string {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
}

/**
 * The first and last months the data covers in full. As for "Last 12 months", the edge months count when
 * the data reaches within three days of their ends; first > last when no month is whole.
 */
export function wholeMonths(range: { from: string; to: string }): { first: string; last: string } {
  const lastDay = Number(new Date(Date.UTC(Number(range.to.slice(0, 4)), Number(range.to.slice(5, 7)), 0)).getUTCDate());
  return {
    first: Number(range.from.slice(8, 10)) <= 3 ? range.from.slice(0, 7) : addMonths(range.from.slice(0, 7), 1),
    last: Number(range.to.slice(8, 10)) >= lastDay - 2 ? range.to.slice(0, 7) : addMonths(range.to.slice(0, 7), -1),
  };
}

export function periodsFor(txns: Categorized[]): Period[] {
  const { from, to } = dataRange(txns);
  const years: Period[] = [];
  for (let y = Number(to.slice(0, 4)); y >= Number(from.slice(0, 4)); y--) {
    years.push({ id: String(y), label: String(y), from: `${y}-01-01`, to: `${y}-12-31` });
  }
  // The last twelve whole months. The data's last month counts once it reaches the month's last three days
  // (month-end debits land there); an export made mid-month would leave it short and the averages low.
  const end = new Date(`${to}T00:00:00Z`);
  const y = end.getUTCFullYear();
  const m = end.getUTCMonth();
  const day = (yy: number, mm: number, d: number) => new Date(Date.UTC(yy, mm, d)).toISOString().slice(0, 10);
  const whole = end.getUTCDate() >= new Date(Date.UTC(y, m + 1, 0)).getUTCDate() - 2 || day(y, m, 0) < from;
  const last = whole ? m : m - 1;
  return [
    { id: 'all', label: 'All time', from, to },
    { id: 'last12', label: 'Last 12 months', from: day(y, last - 11, 1), to: day(y, last + 1, 0) },
    ...years,
  ];
}

export function matches(t: Categorized, f: NodeFilter, taxonomy: Taxonomy, netShared: boolean): boolean {
  const cat = categoryOf(t, netShared);
  const group = groupOf(cat);
  const type = taxonomy.byGroup.get(group)?.type;
  if (f.type && type !== f.type) return false;
  if (f.types && (!type || !f.types.includes(type))) return false;
  if (f.group && group !== f.group) return false;
  if (f.groups && !f.groups.includes(group)) return false;
  if (f.category && cat !== f.category) return false;
  if (f.categories && !f.categories.includes(cat)) return false;
  if (f.merchant !== undefined && t.merchant !== f.merchant) return false;
  if (f.merchants && !f.merchants.includes(t.merchant)) return false;
  return true;
}

export function inPeriod(t: Categorized, p: Period): boolean {
  return t.date >= p.from && t.date <= p.to;
}

/** Money a line adds to its node: income counts what came in, spending and saving what went out. */
export function signed(t: Categorized, type: GroupType | undefined): number {
  return type === 'income' ? t.amount : -t.amount;
}

interface Bucket {
  value: number;
  children: Map<string, Bucket>;
}

const bucket = (): Bucket => ({ value: 0, children: new Map() });

function add(b: Bucket, keys: string[], v: number) {
  b.value += v;
  let cur = b;
  for (const k of keys) {
    let next = cur.children.get(k);
    if (!next) {
      next = bucket();
      cur.children.set(k, next);
    }
    next.value += v;
    cur = next;
  }
}

/** Per type: group → category → merchant, values signed so that positive = the type's normal direction. */
export function aggregate(txns: Categorized[], taxonomy: Taxonomy, view: View) {
  const byType = new Map<GroupType, Bucket>();
  for (const t of txns) {
    if (!inPeriod(t, view.period)) continue;
    const cat = categoryOf(t, view.netShared);
    const group = groupOf(cat);
    const type = taxonomy.byGroup.get(group)?.type;
    if (!type || type === 'internal') continue;
    let b = byType.get(type);
    if (!b) byType.set(type, (b = bucket()));
    add(b, [group, cat, t.merchant], signed(t, type));
  }
  return byType;
}

export interface Expansion {
  expanded: Set<string>;
  showAll: Set<string>;
}

const LIMIT = 9; // children shown before folding the rest into "+N more"
const EPS = 0.005;

/** Column of each kind of node, left to right. */
export const LEVEL: Record<NodeKind, number> = {
  payer: 0,
  income: 1,
  drawn: 1,
  refund: 1,
  total: 2,
  spent: 3,
  saved: 3,
  kept: 3,
  group: 4,
  category: 5,
  merchant: 6,
  more: 6,
};

export function roleOfGroup(groupId: string, type: GroupType): Role {
  if (type === 'income') return 'income';
  if (type === 'savings') return 'savings';
  if (groupId === 'unitemized' || groupId === 'other') return 'unknown';
  return 'expense';
}

export function buildFlow(txns: Categorized[], taxonomy: Taxonomy, view: View, exp: Expansion): Flow {
  const agg = aggregate(txns, taxonomy, view);
  const range = dataRange(txns);
  const months = coveredMonths(view.period, range);
  const per = divisorOf(view.rate, months);
  const scale = 1 / per;
  const nodes: FlowNode[] = [];
  const links: FlowLink[] = [];
  let order = 0;
  const nameOfCat = (c: string) => taxonomy.byCategory.get(c)?.name ?? c;

  const push = (n: Omit<FlowNode, 'order' | 'level' | 'expanded'> & { level?: number }) => {
    const node: FlowNode = {
      ...n,
      value: n.value * scale,
      level: n.level ?? LEVEL[n.kind],
      order: order++,
      expanded: exp.expanded.has(n.id),
    };
    nodes.push(node);
    return node;
  };
  // Whether a link exists is decided in francs before scaling, as for the nodes it joins.
  const link = (source: string, target: string, value: number, role: Role) => {
    if (value > EPS) links.push({ source, target, value: value * scale, role });
  };

  /**
   * Break `parent` (already pushed) down into `children`. Positive children flow out of it on the right;
   * negative ones (refunds larger than spending) flow into it from the left, so the diagram still adds up.
   * Leftward (payers of an income line) mirrors this: a payer paid back on balance leaves on the right.
   */
  const breakDown = (
    parent: FlowNode,
    entries: { key: string; value: number; make: (value: number) => Omit<FlowNode, 'order' | 'level' | 'expanded' | 'value'> & { level?: number } }[],
    childLevel: number,
    role: Role,
    leftward = false,
  ) => {
    const pos = entries.filter((e) => e.value > EPS).sort((a, b) => b.value - a.value);
    const neg = entries.filter((e) => e.value < -EPS);
    const all = exp.showAll.has(parent.id);
    const shown = all || pos.length <= LIMIT + 1 ? pos : pos.slice(0, LIMIT);
    const rest = pos.slice(shown.length);
    for (const e of shown) {
      const n = push({ ...e.make(e.value), value: e.value, level: childLevel });
      if (leftward) link(n.id, parent.id, e.value, role);
      else link(parent.id, n.id, e.value, role);
    }
    if (rest.length) {
      const v = rest.reduce((s, e) => s + e.value, 0);
      const first = rest[0].make(rest[0].value);
      const n = push({
        id: `${parent.id}|more`,
        label: `${rest.length} more`,
        kind: 'more',
        role,
        value: v,
        level: childLevel,
        parent: parent.id,
        filter: moreFilter(first.filter, rest.map((e) => e.make(e.value).filter)),
        expandable: true,
      });
      if (leftward) link(n.id, parent.id, v, role);
      else link(parent.id, n.id, v, role);
    }
    for (const e of neg) {
      const made = e.make(-e.value);
      const n = push({
        ...made,
        id: `${made.id}|refund`,
        label: leftward ? `${made.label} (paid back)` : `${made.label} (refunds)`,
        kind: 'refund',
        value: -e.value,
        level: leftward ? parent.level + 1 : parent.level - 1,
        expandable: false,
        note: leftward
          ? 'More went back to this payer than came from it in this period.'
          : 'More came back than went out here in this period (refunds or reimbursements).',
      });
      if (leftward) link(parent.id, n.id, -e.value, role);
      else link(n.id, parent.id, -e.value, role);
    }
  };

  const total = push({
    id: 'total',
    label: 'Total',
    kind: 'total',
    role: 'balance',
    value: 0,
    filter: { types: ['income', 'expense', 'savings'] },
    expandable: false,
  });

  // ── Income side ──
  let income = 0; // positive income lines, flowing into Total
  let paidBack = 0; // income lines that net negative (e.g. a salary reversal), flowing out of Total
  const incomeBucket = agg.get('income');
  const incomeCats = incomeBucket
    ? [...incomeBucket.children.values()].flatMap((g) => [...g.children.entries()])
    : [];
  incomeCats.sort((a, b) => b[1].value - a[1].value);
  for (const [cat, b] of incomeCats) {
    if (b.value < -EPS) {
      paidBack += -b.value;
      push({
        id: `c:${cat}|refund`,
        label: `${nameOfCat(cat)} (paid back)`,
        kind: 'refund',
        role: 'income',
        value: -b.value,
        level: LEVEL.spent,
        filter: { category: cat },
        expandable: false,
        note: 'More of this went back out than came in over the period.',
      });
      link(total.id, `c:${cat}|refund`, -b.value, 'income');
      continue;
    }
    if (b.value <= EPS) continue;
    income += b.value;
    const id = `c:${cat}`;
    const n = push({
      id,
      label: nameOfCat(cat),
      kind: 'income',
      role: 'income',
      value: b.value,
      filter: { category: cat },
      expandable: true,
    });
    link(id, total.id, b.value, 'income');
    if (n.expanded) {
      breakDown(
        n,
        [...b.children].map(([m, mb]) => ({
          key: m,
          value: mb.value,
          make: () => ({
            id: `m:${cat}:${m}`,
            label: m,
            kind: 'payer' as const,
            role: 'income' as const,
            parent: id,
            filter: { category: cat, merchant: m },
            expandable: false,
          }),
        })),
        LEVEL.payer,
        'income',
        true,
      );
    }
  }

  // ── Spending and saving ──
  let spent = 0; // groups that net to money going out
  let saved = 0; // savings categories that net to money put aside
  const spentNode = push({
    id: 'spent',
    label: 'Spent',
    kind: 'spent',
    role: 'expense',
    value: 0,
    filter: { type: 'expense' },
    expandable: false,
  });
  const savedNode = push({
    id: 'saved',
    label: 'Saved & invested',
    kind: 'saved',
    role: 'savings',
    value: 0,
    filter: { type: 'savings' },
    expandable: false,
  });

  const outGroups = (type: 'expense' | 'savings') => {
    const b = agg.get(type);
    return b ? [...b.children.entries()].sort((x, y) => y[1].value - x[1].value) : [];
  };

  // Members that net to money coming back: a group with more refunds than spending, money taken out of
  // savings. They are placed once the hubs' totals are known.
  type Back = { hub: FlowNode; id: string; label: string; role: Role; value: number; filter: NodeFilter; note: string };
  const backs: Back[] = [];
  const spentGroups: string[] = [];
  const savedCats: string[] = [];

  for (const [groupId, gb] of outGroups('expense')) {
    const g = taxonomy.byGroup.get(groupId)!;
    const role = roleOfGroup(groupId, 'expense');
    if (gb.value < -EPS) {
      backs.push({
        hub: spentNode,
        id: `g:${groupId}|refund`,
        label: `${g.name} (refunds)`,
        role,
        value: -gb.value,
        filter: { group: groupId },
        note: 'More came back than went out in this group in this period.',
      });
      continue;
    }
    if (gb.value <= EPS) continue;
    spent += gb.value;
    spentGroups.push(groupId);
    const id = `g:${groupId}`;
    const n = push({
      id,
      label: g.name,
      kind: 'group',
      role,
      value: gb.value,
      parent: 'spent',
      filter: { group: groupId },
      expandable: true,
      note: g.note,
    });
    link('spent', id, gb.value, role);
    if (!n.expanded) continue;
    breakDown(
      n,
      [...gb.children].map(([cat, cb]) => ({
        key: cat,
        value: cb.value,
        make: () => ({
          id: `c:${cat}`,
          label: nameOfCat(cat),
          kind: 'category' as const,
          role,
          parent: id,
          filter: { category: cat },
          expandable: true,
        }),
      })),
      LEVEL.category,
      role,
    );
    for (const [cat, cb] of gb.children) {
      const cn = nodes.find((x) => x.id === `c:${cat}`);
      if (!cn || !cn.expanded || cn.kind !== 'category') continue;
      breakDown(
        cn,
        [...cb.children].map(([m, mb]) => ({
          key: m,
          value: mb.value,
          make: () => ({
            id: `m:${cat}:${m}`,
            label: m,
            kind: 'merchant' as const,
            role,
            parent: cn.id,
            filter: { category: cat, merchant: m },
            expandable: false,
          }),
        })),
        LEVEL.merchant,
        role,
      );
    }
  }

  for (const [, gb] of outGroups('savings')) {
    for (const [cat, cb] of [...gb.children].sort((a, b) => b[1].value - a[1].value)) {
      const id = `c:${cat}`;
      if (cb.value < -EPS) {
        backs.push({
          hub: savedNode,
          id: `${id}|refund`,
          label: `From ${nameOfCat(cat)}`,
          role: 'savings',
          value: -cb.value,
          filter: { category: cat },
          note: 'Money taken out of savings in this period.',
        });
        continue;
      }
      if (cb.value <= EPS) continue;
      saved += cb.value;
      savedCats.push(cat);
      const n = push({
        id,
        label: nameOfCat(cat),
        kind: 'group',
        role: 'savings',
        value: cb.value,
        parent: 'saved',
        filter: { category: cat },
        expandable: cb.children.size > 1,
      });
      link('saved', id, cb.value, 'savings');
      if (n.expanded) {
        breakDown(
          n,
          [...cb.children].map(([m, mb]) => ({
            key: m,
            value: mb.value,
            make: () => ({
              id: `m:${cat}:${m}`,
              label: m,
              kind: 'merchant' as const,
              role: 'savings' as const,
              parent: id,
              filter: { category: cat, merchant: m },
              expandable: false,
            }),
          })),
          LEVEL.category,
          'savings',
        );
      }
    }
  }

  /**
   * Money coming back flows into its hub from Total's column, so Spent and Saved stay the net of their
   * lines and the KPI terms add up (income − spent − saved = kept). Only when it outweighs everything the
   * hub sends out does it join Total instead; the hub then stands for its positive members alone.
   */
  const placeBacks = (hub: FlowNode, gross: number) => {
    const mine = backs.filter((b) => b.hub === hub);
    const back = mine.reduce((s, b) => s + b.value, 0);
    const intoHub = gross - back >= -EPS;
    for (const b of mine) {
      push({
        id: b.id,
        label: b.label,
        kind: 'refund',
        role: b.role,
        value: b.value,
        level: intoHub ? LEVEL.total : LEVEL.refund,
        parent: intoHub ? hub.id : undefined,
        filter: b.filter,
        expandable: false,
        note: b.note,
      });
      link(b.id, intoHub ? hub.id : total.id, b.value, b.role);
    }
    return { net: gross - back, toTotal: intoHub ? 0 : back, out: intoHub ? Math.max(0, gross - back) : gross };
  };
  const sp = placeBacks(spentNode, spent);
  const sv = placeBacks(savedNode, saved);
  if (sp.toTotal) spentNode.filter = { type: 'expense', groups: spentGroups };
  if (sv.toTotal) savedNode.filter = { type: 'savings', categories: savedCats };
  const inflowFromOutSide = sp.toTotal + sv.toTotal;

  // ── Balance: what is left over, or what had to come out of the account ──
  const net = income - paidBack - sp.net - sv.net;
  if (net > EPS) {
    push({
      id: 'kept',
      label: 'Kept in account',
      kind: 'kept',
      role: 'balance',
      value: net,
      filter: null,
      expandable: false,
      note: 'Income left over after spending and saving: the account balance grew by this much.',
    });
    link(total.id, 'kept', net, 'balance');
  } else if (net < -EPS) {
    push({
      id: 'drawn',
      label: 'From account balance',
      kind: 'drawn',
      role: 'balance',
      value: -net,
      filter: null,
      expandable: false,
      note: 'Spending and saving exceeded income: the difference came out of the existing balance.',
    });
    link('drawn', total.id, -net, 'balance');
  }

  total.value = (income + inflowFromOutSide + Math.max(0, -net)) * scale;
  // A hub's own value is the net of its lines; d3 sizes it by the larger of what flows in and out.
  spentNode.value = (sp.toTotal ? spent : sp.net) * scale;
  savedNode.value = (sv.toTotal ? saved : sv.net) * scale;
  // A block cannot be negative, so when more came back than went out it draws only what went out.
  if (sp.toTotal) {
    spentNode.note = `Refunds outweighed spending in this period. This block draws the spending, ${chf(spent * scale)}; the ${chf(sp.toTotal * scale)} refunded joins Total on its own, so spending nets to ${chf(sp.net * scale)}, as the Spent figure at the top shows.`;
  }
  if (sv.toTotal) {
    savedNode.note = `More came out of savings than went in over this period. This block draws what went in, ${chf(saved * scale)}; the ${chf(sv.toTotal * scale)} taken out joins Total on its own, so saving nets to ${chf(sv.net * scale)}, as the Saved figure at the top shows.`;
  }
  link(total.id, 'spent', sp.out, 'expense');
  link(total.id, 'saved', sv.out, 'savings');

  const used = new Set(links.flatMap((l) => [l.source, l.target]));
  return {
    nodes: nodes.filter((n) => used.has(n.id)),
    links,
    totals: {
      income: (income - paidBack) * scale,
      spent: sp.net * scale,
      saved: sv.net * scale,
      net: net * scale,
      months,
      per,
    },
  };
}

/**
 * What flowed into Total, as the diagram draws it, in whole-period amounts: income lines, refunds that
 * outweigh their hub, and whatever came out of the balance. Income paid back leaves Total, so it is not
 * one of them, and the list adds up to Total.
 */
export function inflowsOf(flow: Flow): { id: string; label: string; value: number }[] {
  return flow.links
    .filter((l) => l.target === 'total')
    .map((l) => ({ id: l.source, label: flow.nodes.find((x) => x.id === l.source)!.label, value: l.value * flow.totals.per }))
    .sort((a, b) => b.value - a.value);
}

/**
 * A node's share of the block one step closer to Total: its parent (Rent of Home, a merchant of its
 * category, a group of Spent), income for an income line, and Total for Spent, Saved and the inflows
 * that join Total directly.
 */
export function shareOf(n: FlowNode, flow: Flow): { value: number; of: string } | null {
  // Values here are already scaled to the view's rate, so any positive denominator is a real one.
  const parent = n.parent ? flow.nodes.find((x) => x.id === n.parent) : undefined;
  if (parent) {
    // Of what the parent sends out on this node's side (or takes in, for payers and refunds), so the
    // shares beside a parent add up to 100% even when refunds make its net value smaller.
    const out = flow.links.some((l) => l.source === parent.id && l.target === n.id);
    const side = flow.links.filter((l) => (out ? l.source === parent.id : l.target === parent.id)).reduce((s, l) => s + l.value, 0);
    const of = side > 0 ? side : parent.value;
    return of > 0 ? { value: n.value / of, of: parent.label } : null;
  }
  if (n.kind === 'income') {
    // Of the income lines flowing into Total, not of income net of what was paid back.
    const inflow = flow.nodes.filter((x) => x.kind === 'income').reduce((s, x) => s + x.value, 0);
    return inflow > 0 ? { value: n.value / inflow, of: 'Income' } : null;
  }
  const total = flow.nodes.find((x) => x.kind === 'total');
  if (n.kind === 'total' || !total || total.value <= 0) return null;
  return { value: n.value / total.value, of: total.label };
}

function moreFilter(first: NodeFilter | null, all: (NodeFilter | null)[]): NodeFilter | null {
  if (!first) return null;
  if (first.merchant !== undefined) {
    return { category: first.category, merchants: all.map((f) => f?.merchant ?? '') };
  }
  if (first.category) return { categories: all.map((f) => f?.category ?? '') };
  if (first.group) return { groups: all.map((f) => f?.group ?? '') };
  return first;
}

export interface MonthPoint {
  month: string; // YYYY-MM
  income: number;
  spent: number;
  saved: number;
  selected: number; // the selected node's part of the month
}

/** Month-by-month income, spending and saving over the whole history, plus the selected node's share. */
export function monthly(
  txns: Categorized[],
  taxonomy: Taxonomy,
  netShared: boolean,
  selected: NodeFilter | null,
): MonthPoint[] {
  const { from, to } = dataRange(txns);
  const out = new Map<string, MonthPoint>();
  const n = monthsBetween(from, to);
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1 + i, 1));
    const month = d.toISOString().slice(0, 7);
    out.set(month, { month, income: 0, spent: 0, saved: 0, selected: 0 });
  }
  for (const t of txns) {
    const cat = categoryOf(t, netShared);
    const type = taxonomy.byGroup.get(groupOf(cat))?.type;
    if (!type || type === 'internal') continue;
    const p = out.get(t.date.slice(0, 7));
    if (!p) continue;
    const v = signed(t, type);
    if (type === 'income') p.income += v;
    else if (type === 'expense') p.spent += v;
    else p.saved += v;
    if (selected && matches(t, selected, taxonomy, netShared)) p.selected += v;
  }
  return [...out.values()];
}

