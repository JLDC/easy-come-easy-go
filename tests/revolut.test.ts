import { describe, expect, it } from 'vitest';
import { buildTaxonomy, categorize } from '../src/lib/categorize.ts';
import { checkBalances, ledger } from '../src/lib/parse.ts';
import { isRevolutCsv, parseRevolutCsv, revolutAccounts, revolutLedger, revolutTxns } from '../src/lib/revolut.ts';
import type { Account, RawTaxonomy, Rule, Txn } from '../src/lib/types.ts';

const HEAD = 'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance';
const line = (type: string, started: string, completed: string, description: string, amount: number, fee: number, balance: number | '', state = 'COMPLETED', currency = 'CHF') =>
  [type, 'Current', started, completed, description.includes(',') ? `"${description}"` : description, amount.toFixed(2), fee.toFixed(2), currency, state, balance === '' ? '' : balance.toFixed(2)].join(',');
const csv = (...lines: string[]) => `${[HEAD, ...lines].join('\n')}\n`;

const STATEMENT = csv(
  line('Deposit', '2026-03-01 09:00:00', '2026-03-01 09:00:01', 'Payment from Owner', 500, 0, 500),
  line('Card Payment', '2026-03-02 12:30:00', '2026-03-04 07:00:00', 'Café, du Port', -20, 0.2, 479.8),
  line('Card Payment', '2026-03-03 10:00:00', '', 'Declined Shop', -99, 0, '', 'REVERTED'),
  line('Card Refund', '2026-03-05 10:00:00', '2026-03-05 10:00:01', 'Shop', 5, 0, 484.8),
  line('Transfer', '2026-03-06 18:00:00', '2026-03-06 18:00:01', 'To ALEX EXAMPLE', -30, 0.3, 454.5),
  line('Transfer', '2026-03-07 18:00:00', '2026-03-07 18:00:01', 'Transfer from Sam Example', 40, 0, 494.5),
  line('Transfer', '2026-03-08 10:00:00', '2026-03-08 10:00:00', 'Balance migration to another region or legal entity', -494.5, 0, 0),
  line('Transfer', '2026-03-08 10:00:00', '2026-03-08 10:00:00', 'Balance migration to another region or legal entity', 494.5, 0, 494.5),
);

describe('parseRevolutCsv', () => {
  it('reads completed lines and leaves out the reverted ones', () => {
    expect(isRevolutCsv(STATEMENT)).toBe(true);
    expect(isRevolutCsv('TransactionId,CardId,Date')).toBe(false);
    const rows = parseRevolutCsv(STATEMENT, 'rev.csv');
    expect(rows).toHaveLength(7);
    expect(rows.some((r) => r.description === 'Declined Shop')).toBe(false);
    expect(rows[1]).toMatchObject({ type: 'Card Payment', description: 'Café, du Port', amount: -20, fee: 0.2, balance: 479.8, line: 3 });
  });

  it('refuses another file, a foreign-currency account and an unreadable amount', () => {
    expect(() => parseRevolutCsv('IBAN;Booked At;Text\n', 'x.csv')).toThrow(/not a Revolut statement/);
    expect(() => parseRevolutCsv(csv(line('Card Payment', '2026-03-02 12:30:00', '2026-03-04 07:00:00', 'Shop', -20, 0, 80, 'COMPLETED', 'EUR')), 'x.csv')).toThrow(/only CHF/);
    expect(() => parseRevolutCsv(csv(line('Card Payment', '2026-03-02 12:30:00', '2026-03-04 07:00:00', 'Shop', -20, 0, 80).replace('-20.00', 'n/a')), 'x.csv')).toThrow(/bad amount/);
  });
});

describe('revolutTxns', () => {
  const rows = parseRevolutCsv(STATEMENT, 'rev.csv');
  const txns = revolutTxns(rows);

  it('dates a purchase when it was made and books it when Revolut completed it', () => {
    const cafe = txns.find((t) => t.text === 'Café, du Port')!;
    expect(cafe).toMatchObject({ kind: 'card', date: '2026-03-02', time: '12:30', booked: '2026-03-04', amount: -20, counterparty: 'Café, du Port', account: 'Revolut Current' });
  });

  it('puts each fee on a line of its own, so the account still moves by amount plus fee', () => {
    const fees = txns.filter((t) => t.kind === 'fee');
    expect(fees.map((t) => t.amount)).toEqual([-0.2, -0.3]);
    expect(fees.every((t) => t.counterparty === 'Revolut' && t.id.endsWith(':fee'))).toBe(true);
    const moved = txns.reduce((s, t) => s + t.amount, 0);
    expect(moved).toBeCloseTo(rows.at(-1)!.balance - (rows[0].balance - rows[0].amount + rows[0].fee), 9);
    expect(new Set(txns.map((t) => t.id)).size).toBe(txns.length);
  });

  it('reads top-ups and balance migrations as own moves, and transfers as to or from people', () => {
    const kinds = txns.filter((t) => t.kind !== 'fee').map((t) => [t.kind, t.counterparty]);
    expect(kinds).toEqual([
      ['transfer', 'Top-up'],
      ['card', 'Café, du Port'],
      ['refund', 'Shop'],
      ['payment', 'Alex Example'],
      ['credit', 'Sam Example'],
      ['transfer', 'Revolut balance migration'],
      ['transfer', 'Revolut balance migration'],
    ]);
  });

  it('counts a line in two overlapping statements once', () => {
    const again = parseRevolutCsv(STATEMENT, 'rev (2).csv');
    expect(revolutTxns([...rows, ...again])).toHaveLength(txns.length);
  });

  it('chains every balance, fee included, in the order Revolut completed the lines', () => {
    const book = ledger(revolutLedger([...rows].reverse()));
    expect(checkBalances(book)).toEqual([{ account: 'Revolut Current', rows: 7, breaks: 0 }]);
    expect(revolutAccounts(rows)).toEqual([{ iban: 'Revolut Current', role: 'revolut', name: 'Revolut' }]);
  });
});

describe('a Revolut top-up from the bank', () => {
  const raw: RawTaxonomy = {
    eating: { name: 'Eating out', type: 'expense', categories: { cafes: 'Cafés' } },
    unitemized: { name: 'Not itemized', type: 'expense', categories: { revolut: 'Revolut top-ups' } },
    other: { name: 'Other', type: 'expense', categories: { uncategorized: 'Needs a category' } },
    internal: { name: 'Between own accounts', type: 'internal', categories: { transfers: 'Transfers' } },
  };
  const rules: Rule[] = [
    { when: { account: 'revolut', kind: 'transfer' }, category: 'internal.transfers' },
    { when: { counterparty: '^revolut', tracked: 'revolut' }, category: 'internal.transfers' },
    { when: { counterparty: '^revolut' }, category: 'unitemized.revolut' },
    { when: { counterparty: 'café' }, category: 'eating.cafes' },
  ];
  const bank: Account = { iban: 'A', role: 'main', name: 'Private account' };
  const topUp = (date: string): Txn => ({
    id: `t${date}`,
    account: 'A',
    booked: date,
    date,
    text: 'Paiement Revolut Bank UAB',
    details: [],
    amount: -500,
    balance: 0,
    kind: 'payment',
    counterparty: 'Revolut Bank UAB',
    source: 'bank.csv',
    seq: 1,
  });
  const rev = revolutTxns(parseRevolutCsv(STATEMENT, 'rev.csv'));
  const run = (txns: Txn[], accounts: Account[]) =>
    categorize(txns, accounts, rules, buildTaxonomy(raw), { merchants: {}, transactions: {} }).map((t) => [t.date, t.category]);

  it('moves money between own accounts while a Revolut statement spans its day', () => {
    const out = run([topUp('2026-03-01'), ...rev], [bank, ...revolutAccounts(parseRevolutCsv(STATEMENT, 'rev.csv'))]);
    expect(out[0]).toEqual(['2026-03-01', 'internal.transfers']);
    expect(out[1]).toEqual(['2026-03-01', 'internal.transfers']);
  });

  it('stays a lump sum without a statement, or on a day the statement does not reach', () => {
    expect(run([topUp('2026-03-01')], [bank])).toEqual([['2026-03-01', 'unitemized.revolut']]);
    const out = run([topUp('2026-04-01'), ...rev], [bank, { iban: 'Revolut Current', role: 'revolut', name: 'Revolut' }]);
    expect(out[0]).toEqual(['2026-04-01', 'unitemized.revolut']);
  });
});
