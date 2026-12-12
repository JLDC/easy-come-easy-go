import { categoryOf, groupOf, inPeriod, matches, roleOfGroup, signed, type NodeFilter, type NodeKind, type Role, type View } from './aggregate.ts';
import type { Categorized, GroupType, Taxonomy } from './types.ts';

/** Everything the detail panel needs to know about a node, derived from its id alone. */
export interface NodeRef {
  id: string;
  label: string;
  kind: NodeKind;
  role: Role;
  type?: GroupType;
  filter: NodeFilter | null;
  note?: string;
}

const ALL: NodeFilter = { types: ['income', 'expense', 'savings'] };

/** Ids: total, spent, saved, kept, drawn, g:<group>, c:<group.cat>, m:<group.cat>:<merchant>, each optionally |refund. */
export function refFromId(id: string, taxonomy: Taxonomy): NodeRef | null {
  const base = id.replace(/\|refund$/, '');
  switch (base) {
    case 'total':
      return {
        id,
        label: 'Total',
        kind: 'total',
        role: 'balance',
        filter: ALL,
        note: 'Everything that came in over the period (income, refunds, and anything drawn from the balance) and where it went. Its lines net to what the account gained or lost.',
      };
    case 'spent':
      return { id, label: 'Spent', kind: 'spent', role: 'expense', type: 'expense', filter: { type: 'expense' } };
    case 'saved':
      return { id, label: 'Saved & invested', kind: 'saved', role: 'savings', type: 'savings', filter: { type: 'savings' } };
    case 'kept':
      return {
        id,
        label: 'Kept in account',
        kind: 'kept',
        role: 'balance',
        filter: null,
        note: 'Income left over after spending and saving: the account balance grew by this much.',
      };
    case 'drawn':
      return {
        id,
        label: 'From account balance',
        kind: 'drawn',
        role: 'balance',
        filter: null,
        note: 'Spending and saving exceeded income: the difference came out of the existing balance.',
      };
  }
  const [prefix, rest] = [base.slice(0, 2), base.slice(2)];
  if (prefix === 'g:') {
    const g = taxonomy.byGroup.get(rest);
    if (!g) return null;
    return { id, label: g.name, kind: 'group', role: roleOfGroup(g.id, g.type), type: g.type, filter: { group: g.id }, note: g.note };
  }
  if (prefix === 'c:') {
    const c = taxonomy.byCategory.get(rest);
    if (!c) return null;
    const g = taxonomy.byGroup.get(c.group)!;
    const kind: NodeKind = g.type === 'income' ? 'income' : g.type === 'savings' ? 'group' : 'category';
    return { id, label: c.name, kind, role: roleOfGroup(g.id, g.type), type: g.type, filter: { category: c.id }, note: g.note };
  }
  if (prefix === 'm:') {
    const sep = rest.indexOf(':');
    const cat = rest.slice(0, sep);
    const merchant = rest.slice(sep + 1);
    const c = taxonomy.byCategory.get(cat);
    if (!c) return null;
    const g = taxonomy.byGroup.get(c.group)!;
    return {
      id,
      label: merchant,
      kind: g.type === 'income' ? 'payer' : 'merchant',
      role: roleOfGroup(g.id, g.type),
      type: g.type,
      filter: { category: cat, merchant },
    };
  }
  return null;
}

/**
 * A refund id (…|refund) the diagram does not show, because its parent is collapsed or is itself a refund,
 * stands for a refund only while its lines net to money coming back in the view: then it keeps that
 * direction and says so. Otherwise it is the block it would refund. Any other ref comes back unchanged.
 */
export function refundInView(ref: NodeRef, txns: Categorized[], taxonomy: Taxonomy, view: View): NodeRef | null {
  const { filter, type } = ref;
  if (!ref.id.endsWith('|refund') || !filter || !type) return ref;
  const net = txns.filter((t) => inPeriod(t, view.period) && matches(t, filter, taxonomy, view.netShared)).reduce((s, t) => s + signed(t, type), 0);
  // The same half-cent margin as the diagram, so sums like −0.10 − 0.20 + 0.30 count as nothing.
  if (net < -0.005) return { ...ref, label: `${ref.label} (${type === 'income' ? 'paid back' : 'refunds'})` };
  return refFromId(ref.id.replace(/\|refund$/, ''), taxonomy);
}

/** Breadcrumb from the top of the diagram down to the node. */
export function chainOf(id: string, taxonomy: Taxonomy): { id: string; label: string }[] {
  const base = id.replace(/\|(refund|more)$/, '');
  const out: { id: string; label: string }[] = [];
  const typeTop = (t: GroupType | undefined) =>
    t === 'income' ? { id: 'total', label: 'Income' } : t === 'savings' ? { id: 'saved', label: 'Saved & invested' } : { id: 'spent', label: 'Spent' };
  if (base.startsWith('g:')) {
    const g = taxonomy.byGroup.get(base.slice(2));
    if (g) out.push(typeTop(g.type), { id: base, label: g.name });
  } else if (base.startsWith('c:') || base.startsWith('m:')) {
    const cat = base.startsWith('c:') ? base.slice(2) : base.slice(2, base.indexOf(':', 2));
    const c = taxonomy.byCategory.get(cat);
    const g = c && taxonomy.byGroup.get(c.group);
    if (c && g) {
      out.push(typeTop(g.type));
      if (g.type === 'expense') out.push({ id: `g:${g.id}`, label: g.name });
      out.push({ id: `c:${cat}`, label: c.name });
      if (base.startsWith('m:')) out.push({ id: base, label: base.slice(3 + cat.length) });
    }
  } else {
    const r = refFromId(base, taxonomy);
    if (r) out.push({ id: base, label: r.label });
  }
  return out;
}

/** Nodes to expand (and parents to show in full) so that `id` appears in the diagram. */
export function revealPath(id: string, taxonomy: Taxonomy): { expand: string[]; showAll: string[] } {
  const chain = chainOf(id, taxonomy).map((c) => c.id);
  const expand = chain.slice(0, -1).filter((x) => x.startsWith('g:') || x.startsWith('c:'));
  const parent = chain[chain.length - 2];
  return { expand, showAll: parent && (parent.startsWith('g:') || parent.startsWith('c:')) ? [parent] : [] };
}

export interface Part {
  id: string;
  label: string;
  value: number;
  count: number;
}

/**
 * What flows through a block, as the diagram draws it: the parts on its main side, without those that
 * net against it (refunds). Each part's share is its size over this, as shareOf gives it in the diagram.
 */
export const grossOf = (parts: Part[]) => parts.reduce((s, p) => s + Math.max(0, p.value), 0);

/**
 * The node's next level down, over the view's period: groups of spending, categories of a group, merchants
 * of a category. A merchant (refunds of one included) is a leaf; Total breaks down by its inflows (inflowsOf).
 */
export function breakdownOf(ref: NodeRef, txns: Categorized[], taxonomy: Taxonomy, view: View): Part[] {
  if (!ref.filter || ref.filter.merchant !== undefined || ref.kind === 'total') return [];
  const partOf = partsOf(ref, taxonomy, view.netShared);
  const parts = new Map<string, Part>();
  for (const t of txns) {
    if (!inPeriod(t, view.period) || !matches(t, ref.filter, taxonomy, view.netShared)) continue;
    const part = partOf(t);
    if (!part) continue;
    const p = parts.get(part.id) ?? { id: part.id, label: part.label, value: 0, count: 0 };
    p.value += part.value;
    p.count++;
    parts.set(part.id, p);
  }
  return [...parts.values()].filter((p) => Math.abs(p.value) > 0.005).sort((a, b) => b.value - a.value);
}

/**
 * Which part of the node one level down a line belongs to (a group of Spent, a category of a group, a
 * merchant of a category), and what it adds to it. Null for lines outside income, spending and saving.
 */
export function partsOf(ref: NodeRef, taxonomy: Taxonomy, netShared: boolean) {
  // "+N more" and refund nodes break down like the level their filter describes.
  let kind = ref.kind;
  if ((kind === 'more' || kind === 'refund') && ref.filter) {
    const f = ref.filter;
    kind = f.groups ? 'spent' : f.categories ? 'saved' : f.group ? 'group' : 'category';
  }
  return (t: Categorized): { id: string; label: string; value: number } | null => {
    const cat = categoryOf(t, netShared);
    const group = groupOf(cat);
    const type = taxonomy.byGroup.get(group)?.type;
    if (!type || type === 'internal') return null;
    const value = signed(t, type);
    switch (kind) {
      case 'spent':
        return { id: `g:${group}`, label: taxonomy.byGroup.get(group)!.name, value };
      case 'saved':
        return { id: `c:${cat}`, label: taxonomy.byCategory.get(cat)!.name, value };
      case 'group':
        if (type === 'expense') return { id: `c:${cat}`, label: taxonomy.byCategory.get(cat)!.name, value };
        return { id: `m:${cat}:${t.merchant}`, label: t.merchant, value };
      default:
        return { id: `m:${cat}:${t.merchant}`, label: t.merchant, value };
    }
  };
}

/** Lines behind a node in the view's period. Derived nodes (kept, drawn) show every line that moved money. */
export function linesOf(ref: NodeRef, txns: Categorized[], taxonomy: Taxonomy, view: View): Categorized[] {
  const f = ref.filter ?? ALL;
  return txns.filter((t) => inPeriod(t, view.period) && matches(t, f, taxonomy, view.netShared));
}
