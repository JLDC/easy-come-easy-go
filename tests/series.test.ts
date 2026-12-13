import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildFlow, periodsFor, wholeMonths, type View } from '../src/lib/aggregate.ts';
import { buildTaxonomy, categorize } from '../src/lib/categorize.ts';
import { breakdownOf, refFromId } from '../src/lib/nodes.ts';
import { cumulative, dailyOf, dayOfYear, dayRange, indexRange, monthlyOf, REST, seriesRoot, sharesOf, SLOTS, trailing12, yearByYear } from '../src/lib/series.ts';
import { drawdown, worthOf } from '../src/lib/worth.ts';
import type { Account, Kind, RawTaxonomy, Rule, Txn } from '../src/lib/types.ts';
import { loadData, RAW_DIR } from '../server/load.ts';

describe('chart selection', () => {
  it('includes both endpoints and clips the selection to the available months', () => {
    const months = ['2024-01', '2024-02', '2024-03'];
    expect(indexRange(months, '2024-02', '2024-02')).toEqual([1, 1]);
    expect(indexRange(months, '2023-12', '2024-02')).toEqual([0, 1]);
    expect(indexRange(months, '2024-02', '2024-04')).toEqual([1, 2]);
  });

  it('leaves the chart unshaded when the selection contains no plotted points', () => {
    expect(indexRange([], 1, 2)).toBeNull();
    expect(indexRange([30, 59], 31, 58)).toBeNull();
    expect(indexRange([30, 59], 60, 70)).toBeNull();
  });
});

const raw: RawTaxonomy = {
  income: { name: 'Income', type: 'income', categories: { salary: 'Salary' } },
  savings: { name: 'Saving', type: 'savings', categories: { pillar3a: 'Pillar 3a', investments: 'Investments' } },
  home: { name: 'Home', type: 'expense', categories: { rent: 'Rent' } },
  eating: { name: 'Eating out', type: 'expense', categories: { restaurants: 'Restaurants' } },
  shopping: { name: 'Shopping', type: 'expense', categories: { shops: 'Shops' } },
  other: { name: 'Other', type: 'expense', categories: { uncategorized: 'Needs a category' } },
  internal: { name: 'Internal', type: 'internal', categories: { transfers: 'Transfers' } },
};
const taxonomy = buildTaxonomy(raw);
const rules: Rule[] = [
  { when: { account: 'pillar3a' }, category: 'internal.transfers' },
  { when: { counterparty: 'employer' }, category: 'income.salary' },
  { when: { counterparty: 'landlord' }, category: 'home.rent' },
  { when: { counterparty: 'pizza|sushi' }, category: 'eating.restaurants' },
  { when: { counterparty: '^shop' }, category: 'shopping.shops' },
  { when: { counterparty: '3a' }, category: 'savings.pillar3a' },
  { when: { counterparty: 'broker' }, category: 'savings.investments' },
];
const accounts: Account[] = [
  { iban: 'A', role: 'main', name: 'Private account' },
  { iban: 'P', role: 'pillar3a', name: 'Pillar 3a' },
];
let n = 0;
const txn = (date: string, counterparty: string, amount: number, extra: Partial<Txn> = {}): Txn => ({
  id: String(++n),
  account: 'A',
  booked: date,
  date,
  text: counterparty,
  details: [],
  amount,
  balance: 0,
  kind: 'payment' as Kind,
  counterparty,
  source: 't.csv',
  seq: n,
  ...extra,
});
const all = (txns: Txn[]) => categorize(txns, accounts, rules, taxonomy, { merchants: {}, transactions: {} });

describe('spending over time', () => {
  const txns = all([
    txn('2025-01-01', 'Employer', 6000),
    txn('2025-01-02', 'Landlord', -2000),
    txn('2025-01-15', 'Pizza', -40),
    txn('2025-02-01', 'Landlord', -2000),
    txn('2025-02-20', 'Sushi', -60),
    txn('2025-02-21', 'Sushi', 10), // refund
    txn('2025-03-01', 'Shop A', -100),
    txn('2026-01-01', 'Landlord', -2100),
    txn('2026-03-01', 'Pizza', -50),
  ]);
  const period = periodsFor(txns).find((p) => p.id === '2025')!;
  const view: View = { period, netShared: false, rate: 'total' };

  it('stacks the parts the detail panel lists, and they end at the same totals', () => {
    const spent = refFromId('spent', taxonomy)!;
    const daily = dailyOf(spent, txns, taxonomy, false);
    expect(daily.series.map((s) => [s.id, s.slot])).toEqual([
      ['g:home', 0],
      ['g:eating', 1],
      ['g:shopping', 2],
    ]);
    const [i0, i1] = dayRange(daily.days, period)!;
    const cum = cumulative(daily.values, i0, i1);
    const parts = new Map(breakdownOf(spent, txns, taxonomy, view).map((p) => [p.id, p.value]));
    daily.series.forEach((s, k) => expect(cum[k].at(-1)).toBeCloseTo(parts.get(s.id) ?? 0, 6));
    const flow = buildFlow(txns, taxonomy, view, { expanded: new Set(), showAll: new Set() });
    expect(cum.reduce((s, c) => s + c.at(-1)!, 0)).toBeCloseTo(flow.totals.spent, 6);
  });

  it('breaks Total and the balance blocks down like Spent, and a refund like its block', () => {
    expect(seriesRoot(refFromId('total', taxonomy)!, taxonomy).id).toBe('spent');
    expect(seriesRoot(refFromId('kept', taxonomy)!, taxonomy).id).toBe('spent');
    expect(seriesRoot(refFromId('g:eating|refund', taxonomy)!, taxonomy).id).toBe('g:eating');
  });

  it('gives a merchant a single series of its own, refunds netted', () => {
    const ref = refFromId('m:eating.restaurants:Sushi', taxonomy)!;
    const daily = dailyOf(ref, txns, taxonomy, false);
    expect(daily.series.map((s) => [s.id, s.total])).toEqual([[ref.id, 50]]);
  });

  it(`folds parts beyond ${SLOTS} into one, keeping the total`, () => {
    const many = all(Array.from({ length: SLOTS + 3 }, (_, i) => txn('2025-05-01', `Shop ${i}`, -(i + 1))));
    const daily = dailyOf(refFromId('c:shopping.shops', taxonomy)!, many, taxonomy, false);
    expect(daily.series).toHaveLength(SLOTS + 1);
    expect(daily.series.slice(0, SLOTS).map((s) => s.slot)).toEqual([...Array(SLOTS).keys()]);
    expect(daily.series.at(-1)).toMatchObject({ id: REST, slot: null, total: 1 + 2 + 3 });
    expect(daily.series[0].label).toBe(`Shop ${SLOTS + 2}`);
    // Hiding the largest brings the next one out of the fold in its colour; the rest keep theirs.
    const hide = new Set([daily.series[0].id]);
    const less = dailyOf(refFromId('c:shopping.shops', taxonomy)!, many, taxonomy, false, hide);
    expect(less.series.map((s) => [s.label, s.slot])).toEqual([
      ...daily.series.slice(0, SLOTS).map((s) => [s.label, s.slot]),
      ['Shop 2', 0],
      ['Everything else (2)', null],
    ]);
    expect(less.series.at(-1)!.total).toBe(1 + 2);
  });

  it('sums the twelve months to each month, from the twelfth whole month on', () => {
    const m = monthlyOf(['2024-11-20', '2024-12-01', '2025-11-30', '2025-12-10'], [[1, 2, 3, 4]]);
    expect(m.months).toHaveLength(14);
    const t = trailing12(m, wholeMonths({ from: '2024-11-20', to: '2025-12-10' }));
    // Nov 2024 and Dec 2025 are part months: the only whole year is Dec 2024 – Nov 2025.
    expect(t).toEqual({ months: ['2025-11'], values: [[5]] });
    const year = monthlyOf(['2025-01-01', '2025-12-31'], [[1, 2]]);
    expect(trailing12(year, wholeMonths({ from: '2025-01-01', to: '2025-12-31' }))).toEqual({ months: ['2025-12'], values: [[3]] });
  });

  it('gives each part its share of what the parts shown sent out, adding up to 1 where anything went out', () => {
    const values = [
      [0, 30, 60, 50],
      [0, 10, 20, -40],
      [0, 60, 20, 10],
    ];
    // The third is hidden: the first two share everything between them. One that nets to money coming
    // back has no share, rather than pushing the other past 100%.
    expect(sharesOf(values, [0, 1])).toEqual([
      [0, 0.75, 0.75, 1],
      [0, 0.25, 0.25, 0],
      [0, 1.5, 0.25, 0.2],
    ]);
    const all = sharesOf(values, [0, 1, 2]);
    for (let i = 1; i < 4; i++) expect(all[0][i] + all[1][i] + all[2][i]).toBeCloseTo(1, 12);
  });

  it('lines up years by calendar day and leaves out a year that starts late', () => {
    expect(dayOfYear('2025-03-01')).toBe(dayOfYear('2024-03-01'));
    const days = ['2023-06-01', '2024-01-01', '2024-02-29', '2024-03-01', '2025-01-02', '2025-02-28', '2025-03-01'];
    const { lines, skipped } = yearByYear(days, [5, 1, 2, 3, 10, 20, 30]);
    expect(skipped).toEqual(['2023']);
    expect(lines.map((l) => l.year)).toEqual(['2024', '2025']);
    const [y24, y25] = lines;
    expect(y24.values[dayOfYear('2024-02-29')]).toBe(3);
    expect(y24.values.at(-1)).toBe(6);
    // 2025 has nothing on 1 January and no 29 February: both hold the running total so far.
    expect(y25.values[0]).toBe(0);
    expect(y25.values[dayOfYear('2024-02-29')]).toBe(30);
    expect(y25.values[dayOfYear('2025-03-01')]).toBe(60);
    expect(y25.values).toHaveLength(dayOfYear('2025-03-01') + 1);
  });
});

describe('equity curve', () => {
  const txns = all([
    txn('2025-01-01', 'Employer', 6000),
    txn('2025-01-03', 'Landlord', -2000, { date: '2024-12-30' }), // bought before it was booked
    txn('2025-01-05', 'Broker', -3000),
    txn('2025-01-06', '3a', -500, { kind: 'transfer', counterparty: 'Pillar 3a account' }),
    txn('2025-01-06', 'From private', 500, { account: 'P', kind: 'transfer' }),
    txn('2025-01-08', 'Insurer 3a', -200, { kind: 'standing-order' }),
    txn('2025-02-01', 'Broker', 1000, { kind: 'credit' }), // sold some
  ]);
  const opening = { A: 1000, P: 2000 };
  const w = worthOf(txns, accounts, opening, taxonomy);
  const at = (date: string) => w.days.indexOf(date);
  const layer = (id: string) => w.layers.find((l) => l.id === id)!;

  it("tracks each account's balance from its opening balance by booking date", () => {
    expect(w.days[0]).toBe('2025-01-01');
    expect(layer('account:A').values[at('2025-01-01')]).toBe(7000);
    expect(layer('account:A').values[at('2025-01-03')]).toBe(5000);
    expect(layer('account:A').values.at(-1)).toBe(1000 + 6000 - 2000 - 3000 - 500 - 200 + 1000);
    expect(layer('account:P').values.at(-1)).toBe(2500);
  });

  it('adds savings held elsewhere at what was paid in, without counting a transfer to the 3a account twice', () => {
    expect(w.layers.map((l) => [l.id, l.atCost])).toEqual([
      ['account:A', false],
      ['account:P', false],
      ['paid:savings.investments', true],
      ['paid:savings.pillar3a', true],
    ]);
    // Named for the one place the money went; the transfer to the tracked 3a account names none.
    expect(w.layers.map((l) => l.label)).toEqual(['Private account', 'Pillar 3a account', 'Broker, paid in', 'Insurer 3a, paid in']);
    expect(layer('paid:savings.investments').values[at('2025-01-05')]).toBe(3000);
    expect(layer('paid:savings.investments').values.at(-1)).toBe(2000);
    expect(layer('paid:savings.pillar3a').values.at(-1)).toBe(200);
    // Moving money into savings leaves the sum where it was.
    const sum = (i: number) => w.layers.reduce((s, l) => s + l.values[i], 0);
    expect(sum(at('2025-01-05'))).toBe(sum(at('2025-01-04')));
    expect(sum(at('2025-01-06'))).toBe(sum(at('2025-01-05')));
    expect(sum(w.days.length - 1)).toBe(1000 + 2000 + 6000 - 2000);
  });

  it('counts a transfer to the 3a account as savings when that account is not tracked', () => {
    const solo = worthOf(txns.filter((t) => t.account === 'A'), [accounts[0]], { A: 1000 }, taxonomy);
    expect(solo.layers.find((l) => l.id === 'paid:savings.pillar3a')!.values.at(-1)).toBe(700);
  });

  it('measures how far the total sits below its last high', () => {
    expect(drawdown([1, 3, 2, 5, 4, 4])).toEqual([0, 0, -1, 0, -1, -1]);
  });
});

describe.runIf(existsSync(RAW_DIR))('real exports', () => {
  const data = loadData();
  const tax = buildTaxonomy(data.config.taxonomy);
  const txns = categorize(data.transactions, data.accounts, data.config.rules, tax, data.overrides);

  it("end each month at the account balances the bank's running balance gives", () => {
    const w = worthOf(txns, data.accounts, data.balances.opening, tax);
    for (const { month, byAccount } of data.balances.months) {
      const last = w.days.findLastIndex((d) => d.startsWith(month));
      expect(last, `missing balance history for ${month}`).toBeGreaterThanOrEqual(0);
      for (const a of data.accounts) {
        // An account with no booking yet that month is still at its opening balance.
        const bank = byAccount[a.iban] ?? data.balances.opening[a.iban];
        expect(w.layers.find((l) => l.id === `account:${a.iban}`)!.values[last], `${a.role} ${month}`).toBeCloseTo(bank, 2);
      }
    }
  });

  it('end every part of Spent at its share of the flow, for every period', () => {
    const spent = refFromId('spent', tax)!;
    for (const netShared of [true, false]) {
      const daily = dailyOf(spent, txns, tax, netShared);
      for (const period of periodsFor(txns)) {
        const range = dayRange(daily.days, period);
        if (!range) continue;
        const ends = cumulative(daily.values, ...range).map((c) => c.at(-1)!);
        const view: View = { period, netShared, rate: 'total' };
        const flow = buildFlow(txns, tax, view, { expanded: new Set(), showAll: new Set() });
        expect(ends.reduce((s, v) => s + v, 0), period.id).toBeCloseTo(flow.totals.spent, 2);
        // Each part ends where the detail panel lists it; the fold holds what the panel lists past them.
        const parts = new Map(breakdownOf(spent, txns, tax, view).map((p) => [p.id, p.value]));
        const named = daily.series.filter((s) => s.id !== REST);
        named.forEach((s, k) => expect(ends[k], `${period.id} ${s.id}`).toBeCloseTo(parts.get(s.id) ?? 0, 2));
        const rest = [...parts].filter(([id]) => !named.some((s) => s.id === id)).reduce((s, [, v]) => s + v, 0);
        expect(daily.series.at(-1)!.id === REST ? ends.at(-1)! : 0, `${period.id} rest`).toBeCloseTo(rest, 2);
      }
    }
  });
});
