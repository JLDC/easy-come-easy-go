import { describe, expect, it } from 'vitest';
import {
  checkBalances,
  classify,
  cleanShop,
  detectAccounts,
  ledger,
  monthEnds,
  normalize,
  parseAccountCsv,
  parseRaiffeisenCsv,
  payeeFromDetail,
  personName,
} from '../src/lib/parse.ts';

const HEAD = 'IBAN;Booked At;Text;Credit/Debit Amount;Balance;Valuta Date';
const IBAN = 'CH0000000000000000001';
const row = (date: string, text: string, amount: number, balance: number, iban = IBAN) =>
  `${iban};${date} 00:00:00.0;${text};${amount};${balance};${date} 00:00:00.0`;

describe('common transaction CSV', () => {
  const header = 'date,description,amount,balance';
  it('loads signed CHF bookings and counts overlapping exports once', () => {
    const csv = [header, '2024-04-01,Pay,+3000,3500', '2024-04-02,"Market, West",-42.50,3457.50'].join('\r\n');
    const rows = [...parseAccountCsv(csv, 'a.csv'), ...parseAccountCsv(csv, 'b.csv')];
    expect(normalize(rows)).toHaveLength(2);
    expect(rows[1]).toMatchObject({ text: 'Market, West', amount: -42.5, balance: 3457.5, iban: 'Account' });
    expect(checkBalances(ledger(rows))[0].breaks).toBe(0);
  });

  it('accepts semicolons, quoted fields, case-insensitive headers and distinct accounts', () => {
    const csv = '\uFEFFAccount;Currency;Balance;Date;Amount;Description\na;CHF;90;2024-04-02;-10;"Cafe ""West"""\nb;CHF;90;2024-04-02;-10;"Cafe ""West"""';
    const rows = parseAccountCsv(csv, 'a.csv');
    expect(rows[0].text).toBe('Cafe "West"');
    expect(ledger(rows).size).toBe(2);
    expect(normalize(rows)).toHaveLength(2);
  });

  it('keeps the original detailed statement parser', () => {
    const csv = [HEAD, row('2026-01-01', 'Payment', -10, 90), ';;Details;;;'].join('\n');
    expect(parseAccountCsv(csv, 'a.csv')).toEqual(parseRaiffeisenCsv(csv, 'a.csv'));
  });

  it.each([
    ['date,description,amount', 'columns'],
    [header, 'no transactions'],
    [header + '\n2024-02-30,Market,-10,90', 'date'],
    [header + '\n2024-02-28,Market,10a,90', 'amount'],
    [header + '\n2024-02-28,Market,East,-10,90', 'columns'],
    [header + ',currency\n2024-02-28,Market,-10,90,EUR', 'CHF'],
  ])('rejects an invalid export (%s)', (csv, reason) => {
    expect(() => parseAccountCsv(csv, 'a.csv')).toThrow(reason);
  });
});

describe('parseRaiffeisenCsv', () => {
  it('folds continuation lines into the previous booking', () => {
    const csv = [
      HEAD,
      row('2026-01-15', 'Paiement groupé', -30, 70),
      ';;Muster Telecom SA Avenue de la Gare 2 1003 Lausanne CH CHF 10.00;;;',
      ";;Sprachschule Beispiel! Marktgasse 15 8001 Zürich CH Rechnung 01 CHF 20.00;;;",
      row('2026-01-16', 'Achat TWINT K5 COIFFEUR', -5, 65),
    ].join('\r\n');
    const rows = parseRaiffeisenCsv(csv, 'a.csv');
    expect(rows).toHaveLength(2);
    expect(rows[0].details).toEqual([
      'Muster Telecom SA Avenue de la Gare 2 1003 Lausanne CH CHF 10.00',
      'Sprachschule Beispiel! Marktgasse 15 8001 Zürich CH Rechnung 01 CHF 20.00',
    ]);
    expect(rows[1].amount).toBe(-5);
  });

  it('rejects a file without the expected columns', () => {
    expect(() => parseRaiffeisenCsv('Date;Amount\n1;2', 'x.csv')).toThrow(/missing column/);
  });
});

describe('classify', () => {
  it('reads card purchases with the real purchase date and time', () => {
    const c = classify('Achat Coop-1234 Musterhausen 03.01.2026, 18:07, No carte Debit Mastercard 512345xxxxxx0000', -5.9);
    expect(c).toMatchObject({ kind: 'card', counterparty: 'Coop-1234 Musterhausen', date: '2026-01-03', time: '18:07' });
  });
  it('reads foreign-currency amounts', () => {
    const c = classify('Achat THE EXAMPLE PUB 10.06.2024, 22:18, No carte Maestro 12345678 GBP 40.00, taux de change 1.1500', -46);
    expect(c.fx).toEqual({ currency: 'GBP', amount: 40 });
  });
  it('tells TWINT shops, people and transfers apart', () => {
    expect(classify('Achat TWINT, EXAMPLE SHOP No TWINT 12345678', -1)).toMatchObject({ kind: 'twint-purchase', counterparty: 'Example Shop' });
    expect(classify('Crédit TWINT MUSTER, ANNA', 1)).toMatchObject({ kind: 'twint-in', counterparty: 'Anna Muster' });
    expect(classify('Crédit TWINT BEISPIEL, MAX,+41790000000', 1)).toMatchObject({ counterparty: 'Max Beispiel' });
    expect(classify('Transfert TWINT à ROSSI, MARCO No TWINT 12345678', -1)).toMatchObject({ kind: 'twint-out', counterparty: 'Marco Rossi' });
    expect(classify('Crédit TWINT de EXAMPLE SHOP AG', 1)).toMatchObject({ kind: 'twint-in', counterparty: 'Example Shop AG' });
  });
  it('recognises bank-side lines', () => {
    expect(classify('Ordre permanent', -2000).kind).toBe('standing-order');
    expect(classify('E-banking Ordre permanent à Muster Versicherung AG', -100)).toMatchObject({ kind: 'standing-order', counterparty: 'Muster Versicherung AG' });
    expect(classify('LSV Viseca Payment Services SA', -1).kind).toBe('direct-debit');
    expect(classify('Système de recouvrement direct Viseca Payment Services SA', -1).kind).toBe('direct-debit');
    expect(classify('Transfert sur Compte de prévoyance 3a CH77 8888', -1).kind).toBe('transfer');
    expect(classify('Retrait au Bancomat RB Musterhausen Bahnhof 03.01.2023, 15:09, No carte Maestro 12345678', -50)).toMatchObject({ kind: 'cash', date: '2023-01-03' });
    expect(classify('Remboursement achat, 10.06.2025, 13:17 RENTAL CARS LISBOA, No carte Debit', 1)).toMatchObject({ kind: 'refund', counterparty: 'Rental Cars Lisboa' });
    expect(classify('Crédit cashback N° de carte de crédit', 1).kind).toBe('interest');
    expect(classify('Total du bouclement  du 31.12.2022 au 31.12.2023', 0).kind).toBe('closing');
    expect(classify('E-banking Ordre', -1000)).toMatchObject({ kind: 'payment', counterparty: 'E-banking order (no payee)' });
    expect(classify("Paiement étranger Example Bank / FUND INV USD 10'000.00, taux de change 0.8000, OUR", -1)).toMatchObject({
      kind: 'payment',
      counterparty: 'Example Bank / FUND INV',
      fx: { currency: 'USD', amount: 10000 },
    });
  });
});

describe('names', () => {
  it('cleans shop names', () => {
    expect(cleanShop('163.37 avec')).toBe('avec');
    expect(cleanShop('SumUp  *Example Stand')).toBe('Example Stand');
    expect(cleanShop('LS Hotel Example')).toBe('Hotel Example');
    expect(cleanShop('EXAMPLE TRANSPORT - APP')).toBe('Example Transport - App');
  });
  it('reorders "LAST, FIRST" names', () => {
    expect(personName(', MAX')).toBe('Max');
    expect(personName('MULLER-MEIER, ANNA')).toBe('Anna Muller-Meier');
  });
  it('takes the payee from an itemized line', () => {
    expect(payeeFromDetail('Muster Telecom SA Avenue de la Gare 2 1003 Lausanne CH CHF 26.95')).toBe('Muster Telecom SA');
    expect(payeeFromDetail('Sprachschule Beispiel! Marktgasse 15 8001 Zürich CH Rechnung 01/JAN2026 CHF 1\'000.00')).toBe('Sprachschule Beispiel!');
    expect(payeeFromDetail("Gemeinde St. Moritz 7500 St. Moritz CH Steuer CHF 1'234.50")).toBe('Gemeinde St. Moritz');
    expect(payeeFromDetail('Putzteam Muster Seestrasse 12 8002 Zürich CH CHF 120.00')).toBe('Putzteam Muster');
  });
});

describe('normalize', () => {
  const csv = [
    HEAD,
    row('2026-01-15', 'Paiement groupé', -30, 70),
    ';;Muster Telecom SA Avenue de la Gare 2 1003 Lausanne CH CHF 10.00;;;',
    ";;Example Pay AG Industriestrasse 20 8048 Zurich CH CHF 20.00;;;",
    row('2026-01-16', 'Paiement groupé', -5, 65),
    ';;Muster Telecom SA Avenue de la Gare 2 1003 Lausanne CH CHF 4.00;;;',
  ].join('\n');

  it('splits an itemized grouped payment when the parts add up', () => {
    const t = normalize(parseRaiffeisenCsv(csv, 'a.csv'));
    const items = t.filter((x) => x.kind === 'batch-item');
    expect(items.map((x) => [x.counterparty, x.amount])).toEqual([
      ['Muster Telecom SA', -10],
      ['Example Pay AG', -20],
    ]);
    expect(items.every((x) => x.parentId && x.balance === null)).toBe(true);
    // The second one does not add up (4 ≠ 5): kept whole.
    expect(t.find((x) => x.amount === -5)?.kind).toBe('batch');
  });

  it('drops the duplicate when two exports overlap, keeping the detailed copy', () => {
    const plain = [HEAD, row('2026-01-15', 'Paiement groupé', -30, 70)].join('\n');
    const rows = [...parseRaiffeisenCsv(plain, 'old.csv'), ...parseRaiffeisenCsv(csv, 'new.csv')];
    const t = normalize(rows);
    expect(t.filter((x) => x.kind === 'batch-item')).toHaveLength(2);
    expect(t.filter((x) => x.amount === -30)).toHaveLength(0);
  });

  it('checks running balances', () => {
    const ok = parseRaiffeisenCsv([HEAD, row('2026-01-01', 'A', -10, 90), row('2026-01-02', 'B', 5, 95)].join('\n'), 'a.csv');
    expect(checkBalances(ledger(ok))[0].breaks).toBe(0);
    const gap = parseRaiffeisenCsv([HEAD, row('2026-01-01', 'A', -10, 90), row('2026-01-02', 'B', 5, 99)].join('\n'), 'a.csv');
    expect(checkBalances(ledger(gap))[0].breaks).toBe(1);
  });

  it('orders same-day bookings by their balances, whatever line they sit on in each export', () => {
    // The newer export lists the day's two bookings the other way round.
    const a = parseRaiffeisenCsv([HEAD, row('2026-01-30', 'A', -10, 90), row('2026-01-31', 'B', -20, 70)].join('\n'), 'a.csv');
    const b = parseRaiffeisenCsv([HEAD, row('2026-01-31', 'C', 5, 75), row('2026-01-31', 'B', -20, 70)].join('\n'), 'b.csv');
    const book = ledger([...a, ...b]);
    expect(checkBalances(book)[0].breaks).toBe(0);
    expect(monthEnds(book).months.at(-1)!.byAccount[IBAN]).toBe(75);
  });

  it('closes a month on the balance after a grouped payment that was split into items', () => {
    const rows = parseRaiffeisenCsv(
      [HEAD, row('2026-01-10', 'A', -10, 100), row('2026-01-31', 'Paiement groupé', -30, 70), ';;Swisscom Bern CHF 10.00;;;', ';;Sunrise Zürich CHF 20.00;;;'].join('\n'),
      'a.csv',
    );
    expect(normalize(rows).filter((t) => t.kind === 'batch-item')).toHaveLength(2);
    const book = ledger(rows);
    expect(monthEnds(book)).toEqual({ opening: { [IBAN]: 110 }, months: [{ month: '2026-01', byAccount: { [IBAN]: 70 } }] });
  });

  it('refuses a booking with an empty amount or an impossible date', () => {
    expect(() => parseRaiffeisenCsv([HEAD, row('2026-01-10', 'A', '' as unknown as number, 100)].join('\n'), 'a.csv')).toThrow(/amount/);
    expect(() => parseRaiffeisenCsv([HEAD, row('2026-02-30', 'A', -10, 100)].join('\n'), 'a.csv')).toThrow(/date/);
    const huge = [HEAD, `${IBAN};2026-01-10 00:00:00.0;A;1${'0'.repeat(400)};100;2026-01-10`].join('\n');
    expect(() => parseRaiffeisenCsv(huge, 'a.csv')).toThrow(/amount/);
    expect(() => parseRaiffeisenCsv([HEAD, row('2026-01-10junk', 'A', -10, 100)].join('\n'), 'a.csv')).toThrow(/date/);
    const clock = [HEAD, `${IBAN};2026-01-10 99:99:99.0;A;-10;100;2026-01-10`].join('\n');
    expect(() => parseRaiffeisenCsv(clock, 'a.csv')).toThrow(/date/);
  });

  it('opens the record on the balance the next day starts from, when the first day could start two ways', () => {
    // Newest first, as the bank exports. 31 Jan: A −20 → 80, then its reversal B +20 → 100. Each could come
    // first (from 100, or from 80); 1 Feb opens on 100, so the day closed on 100.
    const rows = parseRaiffeisenCsv(
      [HEAD, row('2026-02-01', 'C', -10, 90), row('2026-01-31', 'B', 20, 100), row('2026-01-31', 'A', -20, 80)].join('\n'),
      'a.csv',
    );
    const book = ledger(rows);
    expect(checkBalances(book)[0].breaks).toBe(0);
    expect(monthEnds(book).months.map((m) => m.byAccount[IBAN])).toEqual([100, 90]);
  });

  it('opens the record on a balance the whole next day chains from', () => {
    // 31 Jan could close on 80 or 100. 1 Feb has a booking starting from each (C from 100, D from 80),
    // but only from 100 do both chain: C −20 → 80, D +10 → 90.
    const rows = parseRaiffeisenCsv(
      [HEAD, row('2026-02-01', 'D', 10, 90), row('2026-02-01', 'C', -20, 80), row('2026-01-31', 'B', 20, 100), row('2026-01-31', 'A', -20, 80)].join('\n'),
      'a.csv',
    );
    const book = ledger(rows);
    expect(checkBalances(book)[0].breaks).toBe(0);
    expect(monthEnds(book).months.map((m) => m.byAccount[IBAN])).toEqual([100, 90]);
  });

  it('settles an ambiguous day by where the next day starts, even when a booking of that day is missing', () => {
    // 31 Jan closes on 80 or 100. On 1 Feb a deposit of 100 is missing: C starts from 100, D from 190.
    const rows = parseRaiffeisenCsv(
      [HEAD, row('2026-02-01', 'D', 15, 205), row('2026-02-01', 'C', -10, 90), row('2026-01-31', 'B', 20, 100), row('2026-01-31', 'A', -20, 80)].join('\n'),
      'a.csv',
    );
    const book = ledger(rows);
    expect(book.get(IBAN)!.map((r) => r.text)).toEqual(['A', 'B', 'C', 'D']);
    expect(checkBalances(book)[0].breaks).toBe(1);
    expect(monthEnds(book).months.map((m) => m.byAccount[IBAN])).toEqual([100, 205]);
  });

  it('keeps a day in its own order after a missing booking', () => {
    // A deposit of 100 is missing between the days; the 10 Jan bookings still chain among themselves from 200.
    const rows = parseRaiffeisenCsv(
      [HEAD, row('2026-01-10', 'C', -10, 190), row('2026-01-10', 'B', 20, 200), row('2026-01-10', 'A', -20, 180), row('2026-01-09', 'Z', -10, 100)].join('\n'),
      'a.csv',
    );
    const book = ledger(rows);
    expect(book.get(IBAN)!.map((r) => r.text)).toEqual(['Z', 'A', 'B', 'C']);
    expect(checkBalances(book)[0].breaks).toBe(1);
  });

  it('finds the one order of a day that chains, even when two bookings start from the same balance', () => {
    // From 100: A −20 → 80, B +20 → 100, C −10 → 90. Taking C first from 100 would strand A and B.
    const rows = parseRaiffeisenCsv(
      [HEAD, row('2026-01-09', 'Z', -10, 100), row('2026-01-10', 'C', -10, 90), row('2026-01-10', 'B', 20, 100), row('2026-01-10', 'A', -20, 80)].join('\n'),
      'a.csv',
    );
    const book = ledger(rows);
    expect(checkBalances(book)[0].breaks).toBe(0);
    expect(monthEnds(book).months.at(-1)!.byAccount[IBAN]).toBe(90);
  });

  it('keeps an everyday account that receives money from another private account', () => {
    const rows = parseRaiffeisenCsv(
      [HEAD, row('2026-01-05', 'Transfert depuis Cpte privé sociétaire CH11 2222 3333 4444 5555 6', 100, 100), row('2026-01-06', 'Coop Zürich', -30, 70)].join('\n'),
      'a.csv',
    );
    expect(detectAccounts(rows)[0].role).toBe('main');
  });

  it('finds the pillar 3a account from the main account texts', () => {
    const rows = parseRaiffeisenCsv(
      [
        HEAD,
        row('2026-01-05', 'Transfert sur Compte de prévoyance 3a CH77 8888 9999 0000 1111 2', -100, 0, 'CH1122223333444455556'),
        row('2026-01-05', 'Transfert depuis Cpte privé sociétaire CH11 2222 3333 4444 5555 6', 100, 100, 'CH7788889999000011112'),
      ].join('\n'),
      'a.csv',
    );
    const acc = detectAccounts(rows);
    expect(acc.find((a) => a.iban === 'CH7788889999000011112')?.role).toBe('pillar3a');
    expect(acc.find((a) => a.iban === 'CH1122223333444455556')?.role).toBe('main');
  });

  it('does not take a savings account that only receives transfers for the 3a one', () => {
    const into = parseRaiffeisenCsv(
      [HEAD, row('2026-01-05', 'Transfert depuis Cpte privé sociétaire CH11 2222 3333 4444 5555 6', 100, 100, 'CH7788889999000011112')].join('\n'),
      'a.csv',
    );
    expect(detectAccounts(into)[0].role).toBe('main');
    const out = parseRaiffeisenCsv(
      [HEAD, row('2026-01-05', 'Transfert sur Cpte privé sociétaire CH11 2222 3333 4444 5555 6', -100, 0, 'CH7788889999000011112')].join('\n'),
      'a.csv',
    );
    expect(detectAccounts(out)[0].role).toBe('main');
  });
});
