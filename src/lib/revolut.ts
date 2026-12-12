import { cleanShop, hash, tidyName } from './parse.ts';
import type { Account, Kind, RawRow, Txn } from './types.ts';
import { fields } from './viseca.ts';

/**
 * Revolut account statements (app → account → Statement → Excel, in English; the file is a CSV). Every
 * completed line carries the balance after it, so the account joins the balance checks like a bank
 * account. Revolut takes its fees (exchange markups, transfer fees) on top of a line's amount: each fee
 * becomes a line of its own, so the purchase keeps its own amount.
 */

/** One completed line of a statement. */
export interface RevolutRow {
  type: string; // Card Payment, Card Refund, Transfer, Deposit, …
  product: string; // Current, Savings, …
  started: string; // YYYY-MM-DD HH:MM:SS, when it was made
  completed: string; // YYYY-MM-DD HH:MM:SS, when Revolut booked it
  description: string;
  amount: number; // signed CHF, fee not included
  fee: number; // CHF Revolut charged on top
  balance: number; // after the line and its fee
  source: string;
  line: number; // 1-based line in the file
}

const HEADER = ['Type', 'Product', 'Started Date', 'Completed Date', 'Description', 'Amount', 'Fee', 'Currency', 'State', 'Balance'];
const NUMBER = /^-?\d+(\.\d+)?$/;
const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/;

export function isRevolutCsv(text: string): boolean {
  return text.replace(/^﻿/, '').startsWith('Type,Product,Started Date,Completed Date,');
}

/** Parse a statement, keeping completed lines; throws on anything else, or on a line that does not read. */
export function parseRevolutCsv(text: string, source: string): RevolutRow[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const head = fields(lines[0] ?? '');
  const col = (name: string) => head.indexOf(name);
  if (HEADER.some((h) => col(h) < 0)) throw new Error(`${source}: not a Revolut statement (expected ${HEADER.join(', ')})`);
  const rows: RevolutRow[] = [];
  lines.slice(1).forEach((line, n) => {
    if (!line.trim()) return;
    const f = fields(line);
    const get = (name: string) => (f[col(name)] ?? '').trim();
    const at = `${source}:${n + 2}`;
    // Pending, declined and reverted lines never moved money, and carry no balance.
    if (get('State') !== 'COMPLETED') return;
    if (get('Currency') !== 'CHF') throw new Error(`${at}: only CHF accounts are supported, found ${get('Currency') || 'no currency'}`);
    const [amount, fee, balance] = ['Amount', 'Fee', 'Balance'].map((name) => {
      if (!NUMBER.test(get(name))) throw new Error(`${at}: bad ${name.toLowerCase()}`);
      return Number(get(name));
    });
    if (!STAMP.test(get('Started Date')) || !STAMP.test(get('Completed Date'))) throw new Error(`${at}: bad date`);
    rows.push({
      type: get('Type'),
      product: get('Product'),
      started: get('Started Date'),
      completed: get('Completed Date'),
      description: get('Description'),
      amount,
      fee,
      balance,
      source,
      line: n + 2,
    });
  });
  return rows;
}

const cents = (v: number) => Math.round(v * 100) / 100;
const accountOf = (r: RevolutRow) => `Revolut ${r.product}`;

/** The accounts the rows belong to, one per Revolut product. */
export function revolutAccounts(rows: RevolutRow[]): Account[] {
  return [...new Map(rows.map((r) => [accountOf(r), r.product])).entries()].map(([iban, product]) => ({
    iban,
    role: 'revolut',
    name: product === 'Current' ? 'Revolut' : `Revolut ${product}`,
  }));
}

/** One booking per line, fee included, on the day Revolut completed it: for the balance checks. */
export function revolutLedger(rows: RevolutRow[]): RawRow[] {
  return rows.map((r) => ({
    iban: accountOf(r),
    booked: r.completed.slice(0, 10),
    valuta: r.completed.slice(0, 10),
    text: r.description,
    amount: cents(r.amount - r.fee),
    balance: r.balance,
    details: [r.type],
    source: r.source,
    line: r.line,
  }));
}

const PERSON = /^(?:transfer\s+)?(?:to|from)\s+(.+)$/i;

function classify(r: RevolutRow): { kind: Kind; counterparty: string } {
  const d = r.description.replace(/\s+/g, ' ').trim();
  switch (r.type) {
    case 'Card Payment':
      return { kind: r.amount > 0 ? 'refund' : 'card', counterparty: cleanShop(d) };
    case 'Card Refund':
      return { kind: 'refund', counterparty: cleanShop(d) };
    // Money the owner put in, from a bank account or a card ("Payment from …", "Google Pay deposit by *1234").
    case 'Deposit':
    case 'Topup':
      return { kind: 'transfer', counterparty: 'Top-up' };
    case 'ATM':
      return { kind: 'cash', counterparty: tidyName(d) };
    case 'Fee':
      return { kind: 'fee', counterparty: 'Revolut' };
    case 'Transfer': {
      // Revolut moving the account between its own entities: out and back in on the same day.
      if (/^balance migration/i.test(d)) return { kind: 'transfer', counterparty: 'Revolut balance migration' };
      const m = PERSON.exec(d);
      return { kind: r.amount < 0 ? 'payment' : 'credit', counterparty: tidyName(m ? m[1] : d) };
    }
    default:
      return { kind: 'other', counterparty: tidyName(d) };
  }
}

/** Turn statement lines from any number of (possibly overlapping) statements into transactions. */
export function revolutTxns(rows: RevolutRow[]): Txn[] {
  const out: Txn[] = [];
  const ids = new Set<string>();
  const seen = new Map<string, number>();
  for (const r of rows) {
    const account = accountOf(r);
    const key = `${account}|${r.started}|${r.completed}|${r.description}|${r.amount}|${r.fee}|${r.balance}`;
    // A line in two overlapping statements is counted once; identical lines within one are told apart by order.
    const occ = `${r.source}|${key}`;
    const n = (seen.get(occ) ?? 0) + 1;
    seen.set(occ, n);
    const id = hash(n > 1 ? `${key}|${n}` : key);
    if (ids.has(id)) continue;
    ids.add(id);
    const c = classify(r);
    const t: Txn = {
      id,
      account,
      booked: r.completed.slice(0, 10),
      date: r.started.slice(0, 10),
      time: r.started.slice(11, 16),
      text: r.description,
      details: [r.type],
      amount: r.amount,
      balance: cents(r.balance + r.fee),
      kind: c.kind,
      counterparty: c.counterparty,
      source: r.source,
      seq: r.line,
    };
    out.push(t);
    if (r.fee) {
      out.push({
        ...t,
        id: `${id}:fee`,
        text: `Fee: ${r.description}`,
        details: [r.type, 'Fee'],
        amount: -r.fee,
        balance: r.balance,
        kind: 'fee',
        counterparty: 'Revolut',
        seq: r.line + 0.5,
      });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
