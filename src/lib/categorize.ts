import type {
  Account,
  Categorized,
  Category,
  Group,
  Overrides,
  RawTaxonomy,
  Rule,
  Taxonomy,
  Txn,
} from './types.ts';

export const UNCATEGORIZED = 'other.uncategorized';

export function buildTaxonomy(raw: RawTaxonomy): Taxonomy {
  const groups: Group[] = Object.entries(raw).map(([gid, g]) => ({
    id: gid,
    name: g.name,
    type: g.type,
    note: g.note,
    categories: Object.entries(g.categories).map(([cid, name]) => ({ id: `${gid}.${cid}`, name, group: gid })),
  }));
  const byCategory = new Map<string, Category>();
  for (const g of groups) for (const c of g.categories) byCategory.set(c.id, c);
  if (!byCategory.has(UNCATEGORIZED)) throw new Error(`taxonomy must define ${UNCATEGORIZED}`);
  return { groups, byCategory, byGroup: new Map(groups.map((g) => [g.id, g])) };
}

/** What a rule may ask beyond the line itself: its account's role, and the days each role has lines for. */
interface Context {
  role: string;
  spans: Map<string, { from: string; to: string }>;
}

interface CompiledRule {
  rule: Rule;
  index: number;
  test: (t: Txn, c: Context) => boolean;
}

const rx = (s: string) => new RegExp(s, 'i');

export function compileRules(rules: Rule[], taxonomy: Taxonomy): CompiledRule[] {
  return rules.map((rule, index) => {
    for (const c of [rule.category, rule.offset]) {
      if (c && !taxonomy.byCategory.has(c)) throw new Error(`rule ${index + 1}: unknown category "${c}"`);
    }
    const w = rule.when;
    const checks: ((t: Txn, c: Context) => boolean)[] = [];
    if (w.counterparty) {
      const r = rx(w.counterparty);
      checks.push((t) => r.test(t.counterparty));
    }
    if (w.text) {
      const r = rx(w.text);
      checks.push((t) => r.test(t.text));
    }
    if (w.details) {
      const r = rx(w.details);
      checks.push((t) => t.details.some((d) => r.test(d)));
    }
    if (w.any) {
      const r = rx(w.any);
      checks.push((t) => r.test(t.counterparty) || r.test(t.text) || t.details.some((d) => r.test(d)));
    }
    if (w.kind) {
      const kinds = new Set(Array.isArray(w.kind) ? w.kind : [w.kind]);
      checks.push((t) => kinds.has(t.kind));
    }
    if (w.direction) {
      const dir = w.direction;
      checks.push((t) => (dir === 'in' ? t.amount > 0 : t.amount < 0));
    }
    if (w.min !== undefined) {
      const v = w.min;
      checks.push((t) => Math.abs(t.amount) >= v);
    }
    if (w.max !== undefined) {
      const v = w.max;
      checks.push((t) => Math.abs(t.amount) <= v);
    }
    if (w.from) {
      const v = w.from;
      checks.push((t) => t.date >= v);
    }
    if (w.to) {
      const v = w.to;
      checks.push((t) => t.date <= v);
    }
    if (w.account) {
      const v = w.account;
      checks.push((_t, c) => c.role === v);
    }
    if (w.tracked) {
      const v = w.tracked;
      checks.push((t, c) => {
        const s = c.spans.get(v);
        return s !== undefined && t.date >= s.from && t.date <= s.to;
      });
    }
    if (w.abroad !== undefined) {
      const v = w.abroad;
      checks.push((t) => Boolean(t.fx) === v);
    }
    if (!checks.length) throw new Error(`rule ${index + 1} has no conditions`);
    return { rule, index, test: (t, c) => checks.every((check) => check(t, c)) };
  });
}

/** Category for lines no rule matched, by how they came about. */
function fallback(t: Txn): string {
  if (t.kind === 'twint-out') return 'people.sent';
  if (t.kind === 'twint-in') return 'income.people';
  if (t.kind === 'closing') return 'internal.closing';
  if (t.kind === 'cash') return 'cash.withdrawals';
  if (t.kind === 'fee') return 'bills.bank';
  if (t.kind === 'interest') return 'income.interest';
  if (t.amount > 0) return 'income.other';
  return UNCATEGORIZED;
}

export function categorize(
  txns: Txn[],
  accounts: Account[],
  rules: Rule[],
  taxonomy: Taxonomy,
  overrides: Overrides,
): Categorized[] {
  const compiled = compileRules(rules, taxonomy);
  const roles = new Map(accounts.map((a) => [a.iban, a.role]));
  const roleOf = (t: Txn) => roles.get(t.account) ?? 'main';
  const spans = new Map<string, { from: string; to: string }>();
  for (const t of txns) {
    const s = spans.get(roleOf(t));
    if (!s) spans.set(roleOf(t), { from: t.date, to: t.date });
    else if (t.date < s.from) s.from = t.date;
    else if (t.date > s.to) s.to = t.date;
  }
  const valid = (c: string | undefined) => (c && taxonomy.byCategory.has(c) ? c : undefined);
  return txns.map((t) => {
    const hit = compiled.find((r) => r.test(t, { role: roleOf(t), spans }));
    const merchant = hit?.rule.merchant ?? t.counterparty;
    let category = hit?.rule.category ?? fallback(t);
    let netCategory = hit?.rule.offset ?? category;
    let via: Categorized['via'] = hit ? 'rule' : 'default';
    const byMerchant = valid(overrides.merchants[merchant]?.category);
    if (byMerchant) {
      category = netCategory = byMerchant;
      via = 'merchant';
    }
    const byTxn = valid(overrides.transactions[t.id]?.category);
    if (byTxn) {
      category = netCategory = byTxn;
      via = 'transaction';
    }
    return { ...t, category, netCategory, merchant, via, ruleIndex: hit?.index };
  });
}
