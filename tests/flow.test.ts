import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildFlow, inflowsOf, matches, periodsFor, shareOf, type Flow, type View } from '../src/lib/aggregate.ts';
import { buildTaxonomy, categorize } from '../src/lib/categorize.ts';
import { breakdownOf, grossOf, refFromId, refundInView } from '../src/lib/nodes.ts';
import type { Account, Categorized, RawTaxonomy, Rule, Txn } from '../src/lib/types.ts';
import { loadData, RAW_DIR } from '../server/load.ts';

const raw: RawTaxonomy = {
  income: { name: 'Income', type: 'income', categories: { salary: 'Salary', other: 'Other income', people: 'People', interest: 'Interest' } },
  savings: { name: 'Saving', type: 'savings', categories: { pillar3a: 'Pillar 3a', investments: 'Investments' } },
  home: { name: 'Home', type: 'expense', categories: { rent: 'Rent' } },
  eating: { name: 'Eating out', type: 'expense', categories: { restaurants: 'Restaurants' } },
  people: { name: 'People', type: 'expense', categories: { sent: 'Sent' } },
  cash: { name: 'Cash', type: 'expense', categories: { withdrawals: 'Cash' } },
  bills: { name: 'Bills', type: 'expense', categories: { bank: 'Bank' } },
  other: { name: 'Other', type: 'expense', categories: { uncategorized: 'Needs a category' } },
  internal: { name: 'Internal', type: 'internal', categories: { closing: 'Closing' } },
};
const taxonomy = buildTaxonomy(raw);
const rules: Rule[] = [
  { when: { counterparty: 'employer' }, category: 'income.salary' },
  { when: { counterparty: 'flatmate' }, category: 'income.other', offset: 'home.rent' },
  { when: { counterparty: 'landlord' }, category: 'home.rent' },
  { when: { counterparty: 'pizza' }, category: 'eating.restaurants' },
  { when: { counterparty: '3a' }, category: 'savings.pillar3a' },
  { when: { counterparty: 'broker' }, category: 'savings.investments' },
  { when: { counterparty: '^gift' }, category: 'income.people' },
];
const accounts: Account[] = [{ iban: 'A', role: 'main', name: 'Main' }];
let n = 0;
const txn = (date: string, counterparty: string, amount: number): Txn => ({
  id: String(++n),
  account: 'A',
  booked: date,
  date,
  text: counterparty,
  details: [],
  amount,
  balance: 0,
  kind: 'payment',
  counterparty,
  source: 't.csv',
  seq: n,
});

const all = (txns: Txn[]) => categorize(txns, accounts, rules, taxonomy, { merchants: {}, transactions: {} });
const view = (txns: Categorized[], extra: Partial<View> = {}): View => ({
  period: periodsFor(txns)[0],
  netShared: false,
  rate: 'total',
  ...extra,
});

/** Every node's inflow must equal its outflow, except at the two ends of the diagram. */
function conserved(flow: Flow) {
  const inflow = new Map<string, number>();
  const outflow = new Map<string, number>();
  for (const l of flow.links) {
    inflow.set(l.target, (inflow.get(l.target) ?? 0) + l.value);
    outflow.set(l.source, (outflow.get(l.source) ?? 0) + l.value);
  }
  for (const node of flow.nodes) {
    const i = inflow.get(node.id) ?? 0;
    const o = outflow.get(node.id) ?? 0;
    if (i > 0 && o > 0) expect(Math.abs(i - o), `${node.id} in ${i} out ${o}`).toBeLessThan(0.01);
  }
}

describe('buildFlow', () => {
  const txns = all([
    txn('2026-01-25', 'Employer', 5000),
    txn('2026-01-26', 'Flatmate', 1000),
    txn('2026-01-30', 'Landlord', -2000),
    txn('2026-01-10', 'Pizza', -100),
    txn('2026-01-12', 'Pizza', 30), // refund
    txn('2026-01-20', '3a', -500),
  ]);

  it('balances income against spending, saving and what is kept', () => {
    const f = buildFlow(txns, taxonomy, view(txns), { expanded: new Set(), showAll: new Set() });
    expect(f.totals).toMatchObject({ income: 6000, spent: 2070, saved: 500, net: 3430 });
    expect(f.nodes.find((x) => x.id === 'kept')?.value).toBe(3430);
    conserved(f);
  });

  it('nets a rent share against rent when asked', () => {
    const f = buildFlow(txns, taxonomy, view(txns, { netShared: true }), { expanded: new Set(), showAll: new Set() });
    expect(f.totals.income).toBe(5000);
    expect(f.nodes.find((x) => x.id === 'g:home')?.value).toBe(1000);
    expect(f.totals.net).toBe(3430); // what is kept does not change
  });

  it('shows a refund-only category as money coming in', () => {
    const only = all([txn('2026-02-01', 'Employer', 100), txn('2026-02-02', 'Pizza', 40)]);
    const f = buildFlow(only, taxonomy, view(only), { expanded: new Set(), showAll: new Set() });
    expect(f.nodes.find((x) => x.id === 'g:eating|refund')?.value).toBe(40);
    expect(f.totals.net).toBe(140);
    conserved(f);
  });

  it('draws on the balance when spending exceeds income', () => {
    const over = all([txn('2026-03-01', 'Employer', 100), txn('2026-03-02', 'Landlord', -400)]);
    const f = buildFlow(over, taxonomy, view(over), { expanded: new Set(), showAll: new Set() });
    expect(f.nodes.find((x) => x.id === 'drawn')?.value).toBe(300);
    conserved(f);
  });

  it('expands a group into categories and merchants, folding a long tail', () => {
    const many = all([
      txn('2026-01-01', 'Employer', 10000),
      ...Array.from({ length: 14 }, (_, i) => txn('2026-01-02', `Pizza ${String(i).padStart(2, '0')}`, -(i + 1))),
    ]);
    const exp = { expanded: new Set(['g:eating', 'c:eating.restaurants']), showAll: new Set<string>() };
    const f = buildFlow(many, taxonomy, view(many), exp);
    const merchants = f.nodes.filter((x) => x.kind === 'merchant');
    expect(merchants).toHaveLength(9);
    expect(f.nodes.find((x) => x.kind === 'more')?.label).toBe('5 more');
    conserved(f);
    exp.showAll.add('c:eating.restaurants');
    expect(buildFlow(many, taxonomy, view(many), exp).nodes.filter((x) => x.kind === 'merchant')).toHaveLength(14);
  });

  it('gives each block its share of the block one step closer to Total', () => {
    const exp = { expanded: new Set(['g:eating', 'c:income.salary']), showAll: new Set<string>() };
    const f = buildFlow(txns, taxonomy, view(txns), exp);
    const share = (id: string) => shareOf(f.nodes.find((x) => x.id === id)!, f);
    expect(share('c:eating.restaurants')).toEqual({ value: 1, of: 'Eating out' });
    expect(share('g:home')).toEqual({ value: 2000 / 2070, of: 'Spent' });
    expect(share('c:income.salary')).toEqual({ value: 5000 / 6000, of: 'Income' });
    expect(share('m:income.salary:Employer')).toEqual({ value: 1, of: 'Salary' });
    expect(share('spent')).toEqual({ value: 2070 / 6000, of: 'Total' });
    expect(share('total')).toBeNull();
  });

  it('sends what is kept straight out of Total, leaving Saved as what was saved', () => {
    const f = buildFlow(txns, taxonomy, view(txns), { expanded: new Set(), showAll: new Set() });
    expect(f.links).toContainEqual({ source: 'total', target: 'kept', value: 3430, role: 'balance' });
    expect(f.nodes.find((x) => x.id === 'saved')?.value).toBe(f.totals.saved);
    conserved(f);
  });

  it('carries income paid back, whole lines and single payers, through to the balance', () => {
    const back = all([
      txn('2026-04-01', 'Employer', 100),
      txn('2026-04-02', 'Employer B', -40), // the salary line still nets positive
      txn('2026-04-03', 'Gift', -150), // more went back than came in: nets negative
    ]);
    const exp = { expanded: new Set(['c:income.salary']), showAll: new Set<string>() };
    const f = buildFlow(back, taxonomy, view(back), exp);
    expect(f.totals.net).toBe(-90);
    expect(f.nodes.find((x) => x.id === 'drawn')?.value).toBe(90);
    expect(f.nodes.find((x) => x.id === 'c:income.people|refund')?.value).toBe(150);
    expect(f.nodes.find((x) => x.id === 'm:income.salary:Employer B|refund')?.value).toBe(40);
    // Total's breakdown (what flowed into it) adds up to Total, with the paid-back lines on the way out.
    const total = f.nodes.find((x) => x.id === 'total')!;
    const into = inflowsOf(f);
    expect(into.reduce((s, x) => s + x.value, 0)).toBe(total.value);
    expect(into.map((x) => x.id)).not.toContain('c:income.people|refund');
    const monthlyView = buildFlow(back, taxonomy, view(back, { rate: 'month' }), exp);
    expect(inflowsOf(monthlyView).reduce((s, x) => s + x.value, 0)).toBeCloseTo(total.value, 9);
    conserved(f);
  });

  it('nets a group with more refunds than spending into Spent, so Spent, its lines and the KPIs agree', () => {
    const mixed = all([txn('2026-05-01', 'Employer', 1000), txn('2026-05-02', 'Landlord', -300), txn('2026-05-03', 'Pizza', 50)]);
    const f = buildFlow(mixed, taxonomy, view(mixed), { expanded: new Set(), showAll: new Set() });
    const spent = f.nodes.find((x) => x.id === 'spent')!;
    const lines = mixed.filter((t) => matches(t, spent.filter!, taxonomy, false));
    expect(spent.value).toBe(250);
    expect(f.totals.spent).toBe(250);
    expect(lines.reduce((s, t) => s - t.amount, 0)).toBe(250);
    expect(f.links).toContainEqual({ source: 'g:eating|refund', target: 'spent', value: 50, role: 'expense' });
    expect(f.totals.income - f.totals.spent - f.totals.saved).toBe(f.totals.net);
    expect(f.totals.net).toBe(750);
    conserved(f);
  });

  it('gives a breakdown the same shares as the diagram, refunds included', () => {
    const mixed = all([txn('2026-05-01', 'Employer', 1000), txn('2026-05-02', 'Landlord', -300), txn('2026-05-03', 'Pizza', 50)]);
    const v = view(mixed);
    const f = buildFlow(mixed, taxonomy, v, { expanded: new Set(), showAll: new Set() });
    const parts = breakdownOf(refFromId('spent', taxonomy)!, mixed, taxonomy, v);
    expect(parts.map((p) => p.id)).toEqual(['g:home', 'g:eating']);
    for (const p of parts) {
      const node = f.nodes.find((n) => n.id === (p.value < 0 ? `${p.id}|refund` : p.id))!;
      expect(Math.abs(p.value) / grossOf(parts)).toBeCloseTo(shareOf(node, f)!.value, 9);
    }
  });

  it('says how Saved meets its net when more came out of savings than went in', () => {
    const out = all([txn('2026-08-01', 'Employer', 1000), txn('2026-08-02', '3a', -100), txn('2026-08-03', 'Broker', 150)]);
    const f = buildFlow(out, taxonomy, view(out), { expanded: new Set(), showAll: new Set() });
    const saved = f.nodes.find((n) => n.id === 'saved')!;
    expect(saved.value).toBe(100);
    expect(f.totals.saved).toBe(-50);
    expect(saved.note).toMatch(/what went in, 100; the 150 taken out .* nets to -50/);
    conserved(f);
  });

  it('opens a refund that no longer nets to money back as the block it refunds', () => {
    const txns2 = all([txn('2026-01-05', 'Pizza', 30), txn('2026-03-05', 'Pizza', -80)]);
    const jan = { ...view(txns2), period: { id: 'jan', label: 'Jan', from: '2026-01-01', to: '2026-01-31' } };
    const whole = view(txns2);
    const ref = refFromId('c:eating.restaurants|refund', taxonomy)!;
    expect(refundInView(ref, txns2, taxonomy, jan)).toMatchObject({ id: 'c:eating.restaurants|refund', label: 'Restaurants (refunds)' });
    expect(refundInView(ref, txns2, taxonomy, whole)).toMatchObject({ id: 'c:eating.restaurants', label: 'Restaurants' });
    // Lines that cancel to the cent leave a float residue (−5.6e−17 here): that is no refund.
    const even = all([txn('2026-01-05', 'Pizza', 0.1), txn('2026-01-06', 'Pizza', 0.2), txn('2026-01-07', 'Pizza', -0.3)]);
    expect(refundInView(ref, even, taxonomy, view(even))).toMatchObject({ id: 'c:eating.restaurants' });
  });

  it('gives a merchant, refunds of one included, no breakdown of its own', () => {
    const back = all([txn('2026-01-05', 'Pizza A', -100), txn('2026-01-06', 'Pizza B', 30)]);
    const v = view(back);
    const exp = { expanded: new Set(['g:eating', 'c:eating.restaurants']), showAll: new Set<string>() };
    const n = buildFlow(back, taxonomy, v, exp).nodes.find((x) => x.id === 'm:eating.restaurants:Pizza B|refund')!;
    // The detail panel opens a refund block as the diagram gives it.
    const ref = { id: n.id, label: n.label, kind: n.kind, role: n.role, filter: n.filter };
    expect(breakdownOf(ref, back, taxonomy, v)).toEqual([]);
    expect(breakdownOf(refFromId('total', taxonomy)!, back, taxonomy, v)).toEqual([]);
  });

  it('adds up the KPI terms when money comes out of savings', () => {
    const out = all([txn('2026-06-01', 'Employer', 1000), txn('2026-06-02', '3a', -500), txn('2026-06-03', '3a', 200), txn('2026-06-04', 'Landlord', -100)]);
    // Within one category the 3a lines net to 300 saved; a separate withdrawal-only period nets negative.
    const f = buildFlow(out, taxonomy, view(out), { expanded: new Set(), showAll: new Set() });
    expect(f.totals.income - f.totals.spent - f.totals.saved).toBeCloseTo(f.totals.net, 9);
    const back = all([txn('2026-07-01', 'Employer', 1000), txn('2026-07-02', '3a', 400), txn('2026-07-04', 'Landlord', -100)]);
    const g = buildFlow(back, taxonomy, view(back), { expanded: new Set(), showAll: new Set() });
    expect(g.totals.saved).toBe(-400);
    expect(g.totals.income - g.totals.spent - g.totals.saved).toBe(g.totals.net);
    expect(g.nodes.find((x) => x.id === 'c:savings.pillar3a|refund')?.value).toBe(400);
    conserved(g);
  });

  it('gives shares that add up beside a parent, and income shares of what flowed in', () => {
    const back = all([txn('2026-04-01', 'Employer', 100), txn('2026-04-03', 'Gift', -40), txn('2026-04-04', 'Landlord', -30)]);
    const f = buildFlow(back, taxonomy, view(back), { expanded: new Set(), showAll: new Set() });
    expect(shareOf(f.nodes.find((x) => x.id === 'c:income.salary')!, f)).toEqual({ value: 1, of: 'Income' });
    const tiny = all([txn('2026-01-01', 'Employer', 1000), txn('2026-03-01', 'Pizza', -0.01)]);
    const exp = { expanded: new Set(['g:eating']), showAll: new Set<string>() };
    const m = buildFlow(tiny, taxonomy, view(tiny, { rate: 'month' }), exp);
    expect(shareOf(m.nodes.find((x) => x.id === 'c:eating.restaurants')!, m)?.value).toBeCloseTo(1, 9);
  });

  it('ends "Last 12 months" at the last whole month', () => {
    const last12 = (end: string) => periodsFor(all([txn('2025-06-01', 'Employer', 100), txn(end, 'Employer', 100)])).find((p) => p.id === 'last12');
    // Data to 9 Dec: December is not over, so the twelve months run to November.
    expect(last12('2026-12-09')).toMatchObject({ from: '2025-12-01', to: '2026-11-30' });
    // Data into the last three days of a month counts that month.
    expect(last12('2026-11-28')).toMatchObject({ from: '2025-12-01', to: '2026-11-30' });
    expect(last12('2026-01-31')).toMatchObject({ from: '2025-02-01', to: '2026-01-31' });
    // A record shorter than a month keeps its only month.
    expect(periodsFor(all([txn('2026-03-02', 'Employer', 100), txn('2026-03-10', 'Employer', 100)])).find((p) => p.id === 'last12')).toMatchObject({
      from: '2025-04-01',
      to: '2026-03-31',
    });
  });

  it('keeps a cent-sized merchant in the per-month view', () => {
    const tiny = all([
      txn('2026-01-01', 'Employer', 1000),
      txn('2026-02-01', 'Pizza', -0.01),
      txn('2026-03-01', 'Pizza A', -30),
    ]);
    const exp = { expanded: new Set(['g:eating', 'c:eating.restaurants']), showAll: new Set<string>() };
    const f = buildFlow(tiny, taxonomy, view(tiny, { rate: 'month' }), exp);
    expect(f.links.some((l) => l.target === 'm:eating.restaurants:Pizza')).toBe(true);
    conserved(f);
  });

  it('divides by covered months in per-month view', () => {
    const two = all([txn('2026-01-01', 'Employer', 1000), txn('2026-02-01', 'Employer', 3000)]);
    const f = buildFlow(two, taxonomy, view(two, { rate: 'month' }), { expanded: new Set(), showAll: new Set() });
    expect(f.totals.income).toBe(2000);
    expect(f.totals.per).toBe(2);
  });

  it('divides by the weeks in the covered months in per-week view', () => {
    const year = all(Array.from({ length: 12 }, (_, i) => txn(`2026-${String(i + 1).padStart(2, '0')}-25`, 'Employer', 5000)));
    const f = buildFlow(year, taxonomy, view(year, { rate: 'week' }), { expanded: new Set(), showAll: new Set() });
    expect(f.totals.per).toBeCloseTo(365.25 / 7, 9);
    expect(f.totals.income).toBeCloseTo(60000 / (365.25 / 7), 9);
    expect(f.totals.income * f.totals.per).toBeCloseTo(60000, 9);
    conserved(f);
  });
});

describe.runIf(existsSync(RAW_DIR))('real exports', () => {
  const data = loadData();
  const tax = buildTaxonomy(data.config.taxonomy);
  const txns = categorize(data.transactions, data.accounts, data.config.rules, tax, data.overrides);

  it('reconcile every running balance', () => {
    for (const c of data.checks) expect(c.breaks, c.account).toBe(0);
  });

  it('show KPI terms that add up to what the accounts spent from grew by, over all time', () => {
    // The 3a account is savings: the flow counts what goes in as saved, not as kept.
    const cash = data.accounts.filter((a) => a.role !== 'pillar3a').map((a) => a.iban);
    const growth = cash.reduce((s, iban) => s + data.balances.months.at(-1)!.byAccount[iban] - data.balances.opening[iban], 0);
    for (const netShared of [false, true]) {
      const f = buildFlow(txns, tax, { period: periodsFor(txns)[0], netShared, rate: 'total' }, { expanded: new Set(), showAll: new Set() });
      expect(f.totals.net).toBeCloseTo(growth, 2);
      expect(f.totals.income - f.totals.spent - f.totals.saved).toBeCloseTo(growth, 2);
    }
  });

  it('conserve money at every node for every period, fully expanded', () => {
    const groups = tax.groups.map((g) => `g:${g.id}`);
    const cats = [...tax.byCategory.keys()].map((c) => `c:${c}`);
    for (const period of periodsFor(txns)) {
      for (const netShared of [false, true]) {
        const f = buildFlow(txns, tax, { period, netShared, rate: 'total' }, { expanded: new Set([...groups, ...cats]), showAll: new Set() });
        conserved(f);
        const ids = f.nodes.map((x) => x.id);
        expect(new Set(ids).size, `duplicate ids in ${period.id}`).toBe(ids.length);
      }
    }
  });
});
