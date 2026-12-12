import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildTaxonomy, categorize } from '../src/lib/categorize.ts';
import type { Account, Kind, Txn } from '../src/lib/types.ts';
import { EXAMPLE_CONFIG_FILE, parseConfig } from '../server/load.ts';

// The example is what a fresh checkout starts from, so it has to load and to cover what the app assumes.
const config = parseConfig(readFileSync(EXAMPLE_CONFIG_FILE, 'utf8'));
const taxonomy = buildTaxonomy(config.taxonomy);
const accounts: Account[] = [
  { iban: 'A', role: 'main', name: 'Private account' },
  { iban: 'R', role: 'revolut', name: 'Revolut' },
];
let n = 0;
const txn = (counterparty: string, amount: number, kind: Kind = 'card', extra: Partial<Txn> = {}): Txn => ({
  id: String(++n),
  account: 'A',
  booked: '2026-01-05',
  date: '2026-01-05',
  text: counterparty,
  details: [],
  amount,
  balance: null,
  kind,
  counterparty,
  source: 'a.csv',
  seq: n,
  ...extra,
});
const categoryOf = (...txns: Txn[]) =>
  categorize(txns, accounts, config.rules, taxonomy, { merchants: {}, transactions: {} }).map((t) => t.category);

describe('the example categories', () => {
  it('give every kind of line a category the taxonomy has, matched or not', () => {
    const kinds: Kind[] = ['card', 'twint-purchase', 'twint-in', 'twint-out', 'credit', 'payment', 'standing-order', 'direct-debit',
      'batch', 'batch-item', 'card-item', 'transfer', 'cash', 'fee', 'interest', 'refund', 'closing', 'other'];
    const lines = kinds.flatMap((k) => [txn('Nobody In Particular', -10, k), txn('Nobody In Particular', 10, k)]);
    for (const c of categoryOf(...lines)) expect(taxonomy.byCategory.has(c), c).toBe(true);
  });

  it('place common Swiss merchants', () => {
    expect(categoryOf(
      txn('Coop-1234 Musterhausen', -20),
      txn('Coop Pronto Bahnhof', -5),
      txn('Migros M Musterhausen', -30),
      txn('SBB Mobile', -12),
      txn('Swisscom (Schweiz) AG', -60, 'direct-debit'),
      txn('Ristorante Bellavista', -45),
      txn('Viseca Payment Services SA', -800, 'direct-debit'),
    )).toEqual([
      'groceries.supermarkets',
      'groceries.convenience',
      'groceries.supermarkets',
      'transport.public',
      'bills.phone',
      'eating.restaurants',
      'unitemized.credit-card',
    ]);
  });

  it('keep a Revolut top-up between own accounts only while a Revolut statement covers its day', () => {
    const topUp = txn('Revolut Bank UAB', -500, 'payment');
    expect(categoryOf(topUp)).toEqual(['unitemized.revolut']);
    expect(categoryOf(topUp, txn('Top-up', 500, 'transfer', { account: 'R' }))).toEqual(['internal.transfers', 'internal.transfers']);
  });

  it('send unknown shops paid in a foreign currency to spending abroad', () => {
    expect(categoryOf(txn('Somewhere Unknown', -15, 'card', { fx: { currency: 'EUR', amount: 15 } }))).toEqual(['travel.abroad']);
    expect(categoryOf(txn('Somewhere Unknown', -15))).toEqual(['other.uncategorized']);
  });
});
