import { tidyName } from './parse.ts';
import type { Txn } from './types.ts';

/**
 * Viseca credit-card exports (one.viseca.ch → transactions → CSV). The bank account only sees one direct
 * debit a month for the card; the card export says what each debit paid for, so the debit can be split
 * into its purchases the way a grouped payment is split into its items.
 */

/** One line of a card export: a purchase or refund (`payment` false), or a bill paid from the bank. */
export interface CardRow {
  id: string; // Viseca's TransactionId
  date: string; // purchase date, YYYY-MM-DD
  time?: string; // HH:MM when the export gives one
  posted: string; // when the card booked it (ValutaDate): decides which bill it lands on
  amount: number; // CHF charged to the card; refunds and bill payments are negative
  fx?: { currency: string; amount: number };
  merchant: string;
  place: string;
  country: string;
  details: string;
  payment: boolean;
  source: string;
}

const HEADER = ['TransactionId', 'CardId', 'Date', 'ValutaDate', 'Amount', 'Currency', 'OriginalAmount', 'OriginalCurrency', 'MerchantName'];

/** Split one CSV line, with fields in double quotes that may hold commas and doubled quotes. */
export function fields(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

export function isVisecaCsv(text: string): boolean {
  return text.replace(/^﻿/, '').startsWith('TransactionId,CardId,');
}

/** Parse a card export; throws on anything else, or on a line whose amount or date does not read. */
export function parseVisecaCsv(text: string, source: string): CardRow[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const head = fields(lines[0] ?? '');
  const col = (name: string) => head.indexOf(name);
  if (HEADER.some((h) => col(h) < 0)) throw new Error(`${source}: not a Viseca card export (expected ${HEADER.join(', ')}, …)`);
  const rows: CardRow[] = [];
  lines.slice(1).forEach((line, n) => {
    if (!line.trim()) return;
    const f = fields(line);
    const get = (name: string) => (f[col(name)] ?? '').trim();
    const amount = Number(get('Amount'));
    const date = get('Date');
    const posted = get('ValutaDate');
    if (!/^-?\d+(\.\d+)?$/.test(get('Amount')) || !Number.isFinite(amount)) throw new Error(`${source}:${n + 2}: bad amount`);
    if (!/^\d{4}-\d{2}-\d{2}/.test(date) || !/^\d{4}-\d{2}-\d{2}/.test(posted)) throw new Error(`${source}:${n + 2}: bad date`);
    if (get('Currency') !== 'CHF') throw new Error(`${source}:${n + 2}: card amounts are expected in CHF`);
    const time = date.slice(11, 16);
    const original = Number(get('OriginalAmount'));
    const currency = get('OriginalCurrency');
    rows.push({
      id: get('TransactionId'),
      date: date.slice(0, 10),
      time: time && time !== '00:00' ? time : undefined,
      posted: posted.slice(0, 10),
      amount,
      fx: currency && currency !== 'CHF' && Number.isFinite(original) ? { currency, amount: Math.abs(original) } : undefined,
      merchant: get('MerchantName'),
      place: get('MerchantPlace'),
      country: get('MerchantCountry'),
      details: get('Details'),
      // A bill paid from the bank account names no card and no merchant ("Votre paiement - Merci").
      payment: !get('CardId') && !get('MerchantName') && amount < 0,
      source,
    });
  });
  return rows;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

/** The day after the statement a bank debit quotes ("FACTURATION SELON RELEVE DU 25.11.2026"). */
function statementClose(bill: Txn): string | undefined {
  const m = bill.details.join(' ').match(/RELEVE DU (\d{2})\.(\d{2})\.(\d{4})/i);
  if (!m) return undefined;
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1] + 1));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
}

/**
 * Replace each Viseca debit on the bank account with the card purchases it paid for. A debit pays one
 * statement: the purchases the card booked since the statement before. A statement closes the day before
 * the card books its payment ("Votre paiement - Merci"), or, for a debit the card export has no payment
 * for yet, on the statement date the bank quotes. A debit is split only when its statement's purchases
 * add up to it to the cent; otherwise (the card export does not reach back that far) it stays whole.
 */
export function itemizeCardBills(txns: Txn[], card: CardRow[]): Txn[] {
  const seen = new Set<string>();
  const rows = card.filter((r) => !seen.has(r.id) && seen.add(r.id)); // exports may overlap
  const payments = rows.filter((r) => r.payment);
  const purchases = rows.filter((r) => !r.payment);
  const bills = txns.filter((t) => /viseca/i.test(t.counterparty) && t.amount < 0 && !t.parentId);
  // The first day after each bill's statement: purchases booked from then on go on the next statement.
  const closes = new Map<string, string>();
  for (const bill of bills) {
    const paid = payments.find((p) => near(p.amount, bill.amount) && days(p.date, bill.booked) <= 5);
    const close = paid?.posted ?? statementClose(bill);
    if (close) closes.set(bill.id, close);
  }
  const cuts = [...new Set([...payments.map((p) => p.posted), ...closes.values()])].sort();
  const split = new Map<string, Txn[]>();
  for (const bill of bills) {
    const close = closes.get(bill.id);
    if (!close) continue;
    const open = cuts.filter((c) => c < close).pop(); // undefined: the export's first statement
    const mine = purchases.filter((p) => (open === undefined || p.posted >= open) && p.posted < close);
    const sum = mine.reduce((s, p) => s + p.amount, 0);
    if (mine.length && near(sum, -bill.amount)) {
      split.set(
        bill.id,
        mine.map((p) => ({
          ...bill,
          id: p.id,
          kind: 'card-item' as const,
          date: p.date,
          time: p.time,
          text: [p.merchant || p.details, p.place].filter(Boolean).join(', '),
          details: [p.details, p.country].filter(Boolean),
          amount: -p.amount,
          balance: null,
          counterparty: tidyName(p.merchant || p.details),
          fx: p.fx,
          parentId: bill.id,
          source: p.source,
        })),
      );
    }
  }
  return txns.flatMap((t) => split.get(t.id) ?? [t]);
}
