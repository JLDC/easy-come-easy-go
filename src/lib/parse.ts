import type { Account, Balances, Kind, RawRow, Txn } from './types.ts';

const HEADER = ['IBAN', 'Booked At', 'Text', 'Credit/Debit Amount', 'Balance', 'Valuta Date'];

/** Split one CSV line, honouring double quotes. */
function splitLine(line: string, separator = ';'): string[] {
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
    else if (c === separator) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** Payee of a transfer from the private account to the pillar-3a account. */
export const TO_PILLAR3A = 'Pillar 3a account';

/**
 * Parse a Raiffeisen account export (already decoded to a string; the bank writes Latin-1).
 * Lines whose IBAN and date are empty continue the previous booking and land in its `details`.
 */
const NUMBER = /^-?\d+(\.\d+)?$/;
const BOOKED = /^\d{4}-\d{2}-\d{2}( ([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?)?$/;

/** A real calendar date written YYYY-MM-DD. */
function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** A common interchange format for accounts whose original export we don't recognise. */
export function parseAccountCsv(content: string, source: string): RawRow[] {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const first = lines[0];
  if (splitLine(first).some((h) => h.trim() === 'Booked At')) return parseRaiffeisenCsv(content, source);

  const separator = first.includes(';') ? ';' : ',';
  const header = splitLine(first, separator).map((h) => h.trim().toLowerCase());
  const required = ['date', 'description', 'amount', 'balance'];
  if (!required.every((key) => header.includes(key)) || new Set(header).size !== header.length) {
    throw new Error(`${source}: use columns date, description, amount and balance. See the CSV example for the expected format.`);
  }
  const rows: RawRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const fields = splitLine(lines[i], separator);
    const get = (name: string) => fields[header.indexOf(name)]?.trim() ?? '';
    const at = `${source}:${i + 1}`;
    if (fields.length !== header.length) throw new Error(`${at}: check the number of columns and quote descriptions containing separators`);
    if (header.includes('currency') && get('currency').toUpperCase() !== 'CHF') throw new Error(`${at}: expected CHF`);
    const booked = get('date');
    if (!isDate(booked)) throw new Error(`${at}: expected a date like 2024-03-31`);
    const iban = header.includes('account') ? get('account') : 'Account';
    const text = get('description');
    if (!text || !iban) throw new Error(`${at}: missing description or account`);
    const number = (name: string) => {
      const value = get(name).replace(/^\+(?=\d)/, '');
      if (!NUMBER.test(value) || !Number.isFinite(Number(value))) throw new Error(`${at}: expected a number like -23.50 for ${name}`);
      return Number(value);
    };
    rows.push({ iban, booked, valuta: booked, text, amount: number('amount'), balance: number('balance'), details: [], source, line: i + 1 });
  }
  if (!rows.length) throw new Error(`${source}: no transactions below the header`);
  return rows;
}

export function parseRaiffeisenCsv(content: string, source: string): RawRow[] {
  const lines = content.replace(/^﻿/, '').split(/\r?\n/);
  const header = splitLine(lines[0] ?? '').map((h) => h.trim());
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`${source}: missing column "${name}" (got ${header.join(', ')})`);
    return i;
  };
  const [iIban, iBooked, iText, iAmount, iBalance, iValuta] = HEADER.map(col);
  const rows: RawRow[] = [];
  for (let n = 1; n < lines.length; n++) {
    const line = lines[n];
    if (!line.trim()) continue;
    const f = splitLine(line);
    if (!f[iIban] && !f[iBooked]) {
      const extra = (f[iText] ?? '').trim();
      if (!rows.length) throw new Error(`${source}:${n + 1}: continuation line before any booking`);
      if (extra) rows[rows.length - 1].details.push(extra);
      continue;
    }
    const amountText = (f[iAmount] ?? '').trim();
    const balanceText = (f[iBalance] ?? '').trim();
    if (!NUMBER.test(amountText) || !NUMBER.test(balanceText)) {
      throw new Error(`${source}:${n + 1}: bad amount or balance`);
    }
    const amount = Number(amountText);
    const balance = Number(balanceText);
    if (!Number.isFinite(amount) || !Number.isFinite(balance)) throw new Error(`${source}:${n + 1}: bad amount or balance`);
    // The bank writes "2026-01-05 00:00:00.0"; the whole field must be that, with a real date.
    const bookedField = (f[iBooked] ?? '').trim();
    const booked = bookedField.slice(0, 10);
    if (!BOOKED.test(bookedField) || !isDate(booked)) throw new Error(`${source}:${n + 1}: bad booking date "${f[iBooked]}"`);
    rows.push({
      iban: f[iIban].trim(),
      booked,
      valuta: (f[iValuta] ?? '').slice(0, 10),
      text: f[iText].trim(),
      amount,
      balance,
      details: [],
      source,
      line: n + 1,
    });
  }
  return rows;
}

/** cyrb53: small, stable 53-bit string hash. */
export function hash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const ACRONYMS = new Set([
  'AG', 'SA', 'SBB', 'CFF', 'ZVV', 'VBZ', 'ZKB', 'UBS', 'ZH', 'SG', 'CH', 'UK', 'USA', 'BBQ', 'HSG',
  'II', 'III', 'NV', 'EU', 'TV', 'SRL', 'SPA', 'OE', 'MM', 'MMM', 'MR', 'WC', 'DHL', 'ADC', 'K5', 'IQ',
]);
const LOWER = new Set(['de', 'du', 'des', 'la', 'le', 'et', 'und', 'der', 'di', 'del', 'am', 'im', 'von', 'à']);

/** Turn an ALL-CAPS name into Title Case; leave mixed-case names alone. */
export function tidyName(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t || /[a-zà-ÿ]/.test(t)) return t;
  return t
    .split(' ')
    .map((w, i) => {
      if (ACRONYMS.has(w)) return w;
      if (w === 'GMBH') return 'GmbH';
      const lw = w.toLowerCase();
      if (i > 0 && LOWER.has(lw)) return lw;
      return lw.replace(/(^|[-'/(&.])(\p{L})/gu, (_, p, c: string) => p + c.toUpperCase());
    })
    .join(' ');
}

/** "MUSTER, ANNA" → "Anna Muster"; ", MAX" → "Max". */
export function personName(s: string): string {
  const clean = s.replace(/,\+?\d{6,}$/, '').replace(/\s+No TWINT \d+$/, '').trim();
  const m = /^([^,]*),\s*(.+)$/.exec(clean);
  return tidyName(m ? `${m[2]} ${m[1]}`.trim() : clean);
}

const toIso = (d: string) => `${d.slice(6, 10)}-${d.slice(3, 5)}-${d.slice(0, 2)}`;

function parseFx(s: string): { currency: string; amount: number } | undefined {
  const m = /\b(EUR|USD|GBP|SGD|JPY|NOK|SEK|DKK|PLN|CZK|HUF|TRY|AUD|CAD) ([\d'.]+)/.exec(s);
  if (!m) return undefined;
  const amount = Number(m[2].replace(/'/g, '').replace(/\.$/, ''));
  return Number.isFinite(amount) ? { currency: m[1], amount } : undefined;
}

interface Classified {
  kind: Kind;
  counterparty: string;
  date?: string;
  time?: string;
  fx?: { currency: string; amount: number };
}

const CARD_TAIL = /\s(\d{2}\.\d{2}\.\d{4}), (\d{2}:\d{2}), No carte (.*)$/;

/** Read the kind, counterparty and (for card lines) the real purchase date from a booking text. */
export function classify(text: string, amount: number): Classified {
  let m: RegExpExecArray | null;
  if (/^Total du bouclement/.test(text)) return { kind: amount ? 'interest' : 'closing', counterparty: 'Year-end closing' };
  if ((m = /^Remboursement achat, (\d{2}\.\d{2}\.\d{4}), (\d{2}:\d{2}) (.+?), No carte/.exec(text))) {
    return { kind: 'refund', counterparty: cleanShop(m[3]), date: toIso(m[1]), time: m[2] };
  }
  if ((m = /^Retrait au Bancomat (.+?)\s(\d{2}\.\d{2}\.\d{4}), (\d{2}:\d{2}), No carte (.*)$/.exec(text))) {
    return { kind: 'cash', counterparty: tidyName(m[1]), date: toIso(m[2]), time: m[3], fx: parseFx(m[4]) };
  }
  if ((m = /^Achat TWINT,? (.+)$/.exec(text))) {
    return { kind: 'twint-purchase', counterparty: cleanShop(m[1].replace(/\s+No TWINT \d+$/, '')) };
  }
  if (text.startsWith('Achat ') && (m = CARD_TAIL.exec(text))) {
    const shop = text.slice(6, m.index);
    return { kind: 'card', counterparty: cleanShop(shop), date: toIso(m[1]), time: m[2], fx: parseFx(m[3]) };
  }
  if ((m = /^Crédit cashback/.exec(text))) return { kind: 'interest', counterparty: 'Credit card cashback' };
  if (/Rémunération de la ou des part/.test(text)) return { kind: 'interest', counterparty: 'Raiffeisen member share' };
  if ((m = /^Crédit TWINT (?:de )?(.+)$/.exec(text))) {
    const who = m[1];
    return { kind: 'twint-in', counterparty: who.includes(',') ? personName(who) : cleanShop(who) };
  }
  if ((m = /^(?:Paiement TWINT|Transfert TWINT à) (.+)$/.exec(text))) {
    return { kind: 'twint-out', counterparty: personName(m[1]) };
  }
  if (/^(Transfert (sur|depuis) C|E-banking Ordre \(transfert de compte à compte\))/.test(text)) {
    return { kind: 'transfer', counterparty: /prévoyance 3a/.test(text) ? TO_PILLAR3A : 'Private account' };
  }
  if (/^(Paiement groupé|Ordre collectif e-banking)/.test(text)) return { kind: 'batch', counterparty: 'Grouped payment' };
  if ((m = /^(?:E-banking )?Ordre permanent(?: à)?\s*(.*)$/.exec(text))) {
    return { kind: 'standing-order', counterparty: tidyName(m[1]) || 'Standing order' };
  }
  if ((m = /^(?:LSV|Système de recouvrement direct) (.+)$/.exec(text))) {
    return { kind: 'direct-debit', counterparty: tidyName(m[1]) };
  }
  if ((m = /^(Prix du paquet|Taxe carte|Cotisation annuelle carte|Taxe annuelle carte)/.exec(text))) {
    return { kind: 'fee', counterparty: 'Raiffeisen' };
  }
  if ((m = /^Crédit (?:\(SEPA\) de )?(.+?)(?: (?:EUR|USD|GBP) [\d'.]+, taux de change [\d.]+)?$/.exec(text))) {
    return { kind: 'credit', counterparty: tidyName(m[1]), fx: parseFx(text) };
  }
  if ((m = /^Paiement étranger (.+?)(?: (?:EUR|USD|GBP) [\d'.]+,.*)?$/.exec(text))) {
    return { kind: 'payment', counterparty: tidyName(m[1]), fx: parseFx(text) };
  }
  if ((m = /^(?:Paiement|E-banking Ordre à) (.+)$/.exec(text))) {
    return { kind: 'payment', counterparty: tidyName(m[1]) };
  }
  if (text === 'E-banking Ordre') return { kind: 'payment', counterparty: 'E-banking order (no payee)' };
  return { kind: 'other', counterparty: tidyName(text) };
}

/** Strip store numbers and terminal noise from a card or TWINT shop name. */
export function cleanShop(s: string): string {
  return tidyName(
    s
      .replace(/^\d{3}\.\d{2}\s+/, '') // "163.37 avec" → "avec"
      .replace(/^(SumUp|Zettle|SQ|LSP|WAL|MS)\s*\*+\s*/i, '') // payment-terminal prefixes
      .replace(/^LS\s+(?=\S)/, '') // Lightspeed tills
      .replace(/,\+?\d{6,}$/, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

const SUFFIX = /^(.*?\b(?:AG|SA|GmbH|Sàrl|SARL|Ltd|NV|Inc)\b\.?)(?=\s|$)/;
const STREET = /\s\S*(?:strasse|gasse|weg|platz|rain|ring|allee|quai|Str\.)\s\d|\s(?:Rue|Avenue|Chemin|Route|Via|Place)\s/i;

/** Payee name from an itemized line: "Muster Telecom SA Avenue de la Gare 2 1003 Lausanne CH CHF 26.95" → "Muster Telecom SA". */
export function payeeFromDetail(line: string): string {
  const body = line.replace(/\s*CHF [\d']+\.\d{2}$/, '').trim();
  const s = SUFFIX.exec(body);
  if (s) return s[1];
  let cut = body.length;
  const street = STREET.exec(body);
  if (street) cut = Math.min(cut, street.index);
  const zip = /\s\d{4}\s/.exec(body);
  if (zip) cut = Math.min(cut, zip.index);
  return body.slice(0, cut).trim() || body;
}

const ITEM_AMOUNT = /CHF ([\d']+\.\d{2})$/;

/** Split an itemized grouped payment into its parts when the parts add up to the total. */
function splitBatch(t: Txn): Txn[] | null {
  if (t.kind !== 'batch' || t.details.length < 1) return null;
  const items = t.details.map((d) => {
    const m = ITEM_AMOUNT.exec(d);
    return m ? { line: d, value: Number(m[1].replace(/'/g, '')) } : null;
  });
  if (items.some((i) => !i)) return null;
  const sum = items.reduce((s, i) => s + i!.value, 0);
  if (Math.abs(sum + t.amount) > 0.005) return null;
  return items.map((i, n) => ({
    ...t,
    id: `${t.id}.${n + 1}`,
    kind: 'batch-item' as const,
    amount: -i!.value,
    balance: null,
    details: [i!.line],
    counterparty: tidyName(payeeFromDetail(i!.line)),
    parentId: t.id,
  }));
}

/**
 * Work out which account is the pillar-3a one: the private account's transfers name it ("prévoyance 3a
 * CH…"). Its own lines ("Transfert depuis Cpte privé…", yearly closings) read like any savings
 * account's, so they prove nothing; a 3a export loaded without the private account's counts as main.
 */
export function detectAccounts(rows: RawRow[]): Account[] {
  const ibans = [...new Set(rows.map((r) => r.iban))];
  const texts = rows.map((r) => r.text.replace(/\s/g, '')).join('\n');
  return ibans.map((iban) => {
    const is3a = texts.includes(`prévoyance3a${iban}`) || texts.includes(`prévoyance3a${iban.slice(0, 18)}`);
    return {
      iban,
      role: is3a ? 'pillar3a' : 'main',
      name: is3a ? 'Pillar 3a' : 'Private account',
    };
  });
}

/** Turn raw rows from any number of (possibly overlapping) exports into clean transactions. */
export function normalize(rows: RawRow[]): Txn[] {
  const byId = new Map<string, Txn>();
  const seen = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.iban}|${r.booked}|${r.text}|${r.amount}|${r.balance}`;
    // The same booking can appear in two overlapping exports; identical keys within one file are told apart by order.
    const occ = `${r.source}|${key}`;
    const n = (seen.get(occ) ?? 0) + 1;
    seen.set(occ, n);
    const id = hash(n > 1 ? `${key}|${n}` : key);
    const c = classify(r.text, r.amount);
    const t: Txn = {
      id,
      account: r.iban,
      booked: r.booked,
      date: c.date ?? r.booked,
      time: c.time,
      text: r.text,
      details: r.details,
      amount: r.amount,
      balance: r.balance,
      kind: c.kind,
      counterparty: c.counterparty,
      fx: c.fx,
      source: r.source,
      seq: r.line,
    };
    const prev = byId.get(id);
    // Keep the copy with booking details when exports overlap.
    if (!prev || t.details.length > prev.details.length) byId.set(id, t);
  }
  const out: Txn[] = [];
  for (const t of byId.values()) {
    const parts = splitBatch(t);
    if (parts) out.push(...parts);
    else out.push(t);
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

const fileOrder = (a: RawRow, b: RawRow) => (a.source !== b.source ? (a.source < b.source ? -1 : 1) : a.line - b.line);
const chains = (from: number, r: RawRow) => Math.abs(from + r.amount - r.balance) < 0.005;

/** A chain from `start` through every one of `rows`, each balance following from the last; null if none. */
function fullChain(rows: RawRow[], start: number): RawRow[] | null {
  const used = rows.map(() => false);
  const out: RawRow[] = [];
  let steps = 0;
  const walk = (cur: number): boolean => {
    if (out.length === rows.length) return true;
    if (++steps > 20000) return false; // a pathological day: fall back to the greedy order
    for (let i = 0; i < rows.length; i++) {
      if (used[i] || !chains(cur, rows[i])) continue;
      used[i] = true;
      out.push(rows[i]);
      if (walk(rows[i].balance)) return true;
      used[i] = false;
      out.pop();
    }
    return false;
  };
  return walk(start) ? out : null;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.005;

/**
 * The balances a day's bookings can open on with every booking chained, each with its order. Bookings that
 * cancel out (−20, +20) can make several orders look right for a step; only one uses every booking.
 * Bookings no other booking of the day leads to are tried first, then each in the export's own order.
 */
function openings(rows: RawRow[]): { start: number; path: RawRow[] }[] {
  const firsts = [...rows.filter((r) => !rows.some((o) => o !== r && chains(o.balance, r))), ...rows];
  const out: { start: number; path: RawRow[] }[] = [];
  const tried: number[] = [];
  for (const r of firsts) {
    const start = r.balance - r.amount;
    if (tried.some((t) => near(t, start))) continue;
    tried.push(start);
    const path = fullChain(rows, start);
    if (path) out.push({ start, path });
  }
  return out;
}

/** A day with no full chain (a booking is missing): keep each step that chains, else take the next in file order. */
function greedy(rows: RawRow[], start: number): RawRow[] {
  const rest = [...rows];
  let cur = start;
  const out: RawRow[] = [];
  while (rest.length) {
    const i = Math.max(0, rest.findIndex((r) => chains(cur, r)));
    const [r] = rest.splice(i, 1);
    out.push(r);
    cur = r.balance;
  }
  return out;
}

/**
 * Each account's bookings as the bank booked them: overlapping exports counted once, grouped payments
 * whole, and same-day bookings ordered by their running balance rather than by line numbers, which
 * differ between exports.
 */
export function ledger(rows: RawRow[]): Map<string, RawRow[]> {
  const byAccount = new Map<string, Map<string, RawRow>>();
  const seen = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.booked}|${r.text}|${r.amount}|${r.balance}`;
    const occ = `${r.iban}|${r.source}|${key}`;
    const n = (seen.get(occ) ?? 0) + 1;
    seen.set(occ, n);
    let uniq = byAccount.get(r.iban);
    if (!uniq) byAccount.set(r.iban, (uniq = new Map()));
    if (!uniq.has(`${key}|${n}`)) uniq.set(`${key}|${n}`, r);
  }
  const out = new Map<string, RawRow[]>();
  for (const [account, uniq] of byAccount) {
    const byDay = new Map<string, RawRow[]>();
    for (const r of uniq.values()) byDay.set(r.booked, [...(byDay.get(r.booked) ?? []), r]);
    const days = [...byDay.keys()].sort().map((d) => [...byDay.get(d)!].sort(fileOrder));
    const sums = days.map((rows) => rows.reduce((s, r) => s + r.amount, 0));
    const opens = days.map(openings);
    // Whatever the order, a day closes on its opening plus its amounts. Walking back from the last day,
    // keep the openings that lead on to one the next day can open on, so a day that could start two ways
    // (the first on record, or one after a missing booking) is settled by the days after it. A next day
    // with no full chain (a booking of it is missing) still tells where each of its bookings started.
    const viable: (typeof opens)[number][] = [];
    for (let i = days.length - 1; i >= 0; i--) {
      const next = i + 1 < days.length ? (opens[i + 1].length ? viable[i + 1].map((o) => o.start) : days[i + 1].map((r) => r.balance - r.amount)) : [];
      const leads = opens[i].filter((o) => next.some((n) => near(o.start + sums[i], n)));
      viable[i] = leads.length ? leads : opens[i]; // none leads on: a booking is missing between the days
    }
    const ordered: RawRow[] = [];
    days.forEach((rows, i) => {
      const prev = ordered[ordered.length - 1]?.balance;
      // Go on from the day before when the day chains from it; otherwise start where the later days agree.
      const pick = (prev !== undefined && opens[i].find((o) => near(o.start, prev))) || viable[i][0];
      ordered.push(...(pick ? pick.path : greedy(rows, prev ?? rows[0].balance - rows[0].amount)));
    });
    out.set(account, ordered);
  }
  return out;
}

/** Check that each account's running balance follows from its amounts, in booking order. */
export function checkBalances(book: Map<string, RawRow[]>): { account: string; rows: number; breaks: number }[] {
  return [...book].map(([account, list]) => {
    let breaks = 0;
    for (let i = 1; i < list.length; i++) if (!chains(list[i - 1].balance, list[i])) breaks++;
    return { account, rows: list.length, breaks };
  });
}

/** Each account's balance before its first booking and at the end of every month, carried forward across accounts. */
export function monthEnds(book: Map<string, RawRow[]>): Balances {
  const opening: Record<string, number> = {};
  const last = new Map<string, Map<string, number>>();
  for (const [account, list] of book) {
    if (!list.length) continue;
    opening[account] = list[0].balance - list[0].amount;
    const m = new Map<string, number>();
    for (const r of list) m.set(r.booked.slice(0, 7), r.balance);
    last.set(account, m);
  }
  const months = [...new Set([...last.values()].flatMap((m) => [...m.keys()]))].sort();
  const current: Record<string, number> = {};
  return {
    opening,
    months: months.map((month) => {
      for (const [account, m] of last) if (m.has(month)) current[account] = m.get(month)!;
      return { month, byAccount: { ...current } };
    }),
  };
}
