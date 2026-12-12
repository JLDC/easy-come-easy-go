import { describe, expect, it } from 'vitest';
import type { Txn } from '../src/lib/types.ts';
import { isVisecaCsv, itemizeCardBills, parseVisecaCsv } from '../src/lib/viseca.ts';

const HEAD =
  'TransactionId,CardId,Date,ValutaDate,Amount,Currency,OriginalAmount,OriginalCurrency,MerchantName,MerchantPlace,MerchantCountry,StateType,Details,Type,Exchange Rate';
const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
const buy = (id: string, date: string, posted: string, amount: number, merchant: string, extra = { place: 'Zürich', currency: 'CHF', original: amount }) =>
  `"${id}","card1","${date}T12:34:00","${posted}T00:00:00","${amount}","CHF","${extra.original}","${extra.currency}",${quote(merchant)},"${extra.place}","CHE","BOOKED",${quote(merchant)},"merchant",""`;
const paid = (id: string, date: string, posted: string, amount: number) =>
  `"${id}","","${date}T00:00:00","${posted}T00:00:00","${-amount}","CHF","${-amount}","CHF","","","","BOOKED","Votre paiement - Merci","merchant",""`;
const csv = (...lines: string[]) => `﻿${[HEAD, ...lines].join('\r\n')}\r\n`;

const bill = (id: string, booked: string, amount: number, statement?: string): Txn => ({
  id,
  account: 'CH0000000000000000001',
  booked,
  date: booked,
  text: 'Système de recouvrement direct',
  details: statement ? [`FACTURATION SELON RELEVE DU ${statement}`] : [],
  amount: -amount,
  balance: 1000,
  kind: 'direct-debit',
  counterparty: 'Viseca Payment Services SA',
  source: 'bank.csv',
  seq: 0,
});
const rent: Txn = { ...bill('r1', '2026-02-01', 1500), counterparty: 'Landlord AG', kind: 'standing-order' };

describe('parseVisecaCsv', () => {
  it('reads quoted fields, purchase time, foreign currency and the bill payments', () => {
    const text = csv(
      buy('a1', '2026-01-05', '2026-01-06', 12.5, 'Shop, "Best" GmbH'),
      buy('a2', '2026-01-07', '2026-01-08', 45.1, 'Hotel', { place: 'Paris', currency: 'EUR', original: 48.0 }),
      paid('p1', '2026-01-30', '2026-01-26', 57.6),
    );
    expect(isVisecaCsv(text)).toBe(true);
    expect(isVisecaCsv('IBAN;Booked At;Text')).toBe(false);
    const rows = parseVisecaCsv(text, 'card.csv');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ id: 'a1', date: '2026-01-05', time: '12:34', posted: '2026-01-06', amount: 12.5, merchant: 'Shop, "Best" GmbH', payment: false });
    expect(rows[0].fx).toBeUndefined();
    expect(rows[1].fx).toEqual({ currency: 'EUR', amount: 48 });
    expect(rows[2]).toMatchObject({ id: 'p1', amount: -57.6, payment: true, time: undefined });
  });

  it('refuses a file that is not a card export, and an unreadable amount', () => {
    expect(() => parseVisecaCsv('IBAN;Booked At;Text\n', 'x.csv')).toThrow(/not a Viseca card export/);
    expect(() => parseVisecaCsv(csv(buy('a1', '2026-01-05', '2026-01-06', 12.5, 'Shop').replace('"12.5"', '"12,5"')), 'x.csv')).toThrow(/bad amount/);
  });
});

describe('itemizeCardBills', () => {
  const card = parseVisecaCsv(
    csv(
      buy('a1', '2026-01-03', '2026-01-04', 20, 'Bakery'),
      buy('a2', '2026-01-20', '2026-01-25', 30.05, 'Bookshop'),
      paid('p1', '2026-01-30', '2026-01-26', 50.05),
      buy('b1', '2026-01-26', '2026-01-26', 100, 'Airline'), // booked the day the payment is: next statement
      buy('b2', '2026-02-10', '2026-02-11', -10, 'Airline'), // a refund
      paid('p2', '2026-02-27', '2026-02-26', 90),
      buy('c1', '2026-03-01', '2026-03-02', 7.4, 'Kiosk'),
    ),
    'card.csv',
  );

  it('splits each card debit into the purchases of its statement, to the cent', () => {
    const out = itemizeCardBills([bill('v1', '2026-01-30', 50.05), rent, bill('v2', '2026-02-27', 90)], card);
    expect(out.map((t) => t.id)).toEqual(['a1', 'a2', 'r1', 'b1', 'b2']);
    const items = out.filter((t) => t.kind === 'card-item');
    expect(items.map((t) => [t.parentId, t.amount, t.counterparty])).toEqual([
      ['v1', -20, 'Bakery'],
      ['v1', -30.05, 'Bookshop'],
      ['v2', -100, 'Airline'],
      ['v2', 10, 'Airline'],
    ]);
    expect(items.map((t) => [t.booked, t.balance])).toEqual([
      ['2026-01-30', null],
      ['2026-01-30', null],
      ['2026-02-27', null],
      ['2026-02-27', null],
    ]);
    expect(items[0]).toMatchObject({ date: '2026-01-03', time: '12:34', booked: '2026-01-30', account: 'CH0000000000000000001' });
  });

  it('keeps a debit whole when its statement does not add up', () => {
    // 91 finds no card payment, but the statement it quotes holds b1 and b2: 90.
    const out = itemizeCardBills([bill('v1', '2026-01-30', 50.05), bill('v2', '2026-02-27', 91, '25.02.2026')], card);
    expect(out.map((t) => t.id)).toEqual(['a1', 'a2', 'v2']);
    const off = itemizeCardBills([bill('v2', '2026-02-27', 90.01, '25.02.2026')], card);
    expect(off.map((t) => t.id)).toEqual(['v2']);
  });

  it('keeps a debit whole when the card export has nothing on it', () => {
    expect(itemizeCardBills([bill('v0', '2025-12-30', 80)], card).map((t) => t.id)).toEqual(['v0']);
  });

  it('closes a statement the card has no payment for yet on the date the bank quotes', () => {
    const out = itemizeCardBills([bill('v3', '2026-03-31', 7.4, '25.03.2026')], card);
    expect(out.map((t) => [t.id, t.parentId])).toEqual([['c1', 'v3']]);
    expect(itemizeCardBills([bill('v3', '2026-03-31', 7.4)], card).map((t) => t.id)).toEqual(['v3']);
  });

  it('reads an overlapping second export once', () => {
    const twice = [...card, ...card];
    expect(itemizeCardBills([bill('v1', '2026-01-30', 50.05)], twice).map((t) => t.id)).toEqual(['a1', 'a2']);
  });
});
