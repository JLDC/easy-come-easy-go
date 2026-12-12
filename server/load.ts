import { copyFileSync, readFileSync, readdirSync, existsSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { checkBalances, detectAccounts, ledger, monthEnds, normalize, parseRaiffeisenCsv } from '../src/lib/parse.ts';
import { isRevolutCsv, parseRevolutCsv, revolutAccounts, revolutLedger, type RevolutRow, revolutTxns } from '../src/lib/revolut.ts';
import type { DataPayload, Overrides, RawRow, RawTaxonomy, Rule } from '../src/lib/types.ts';
import { type CardRow, isVisecaCsv, itemizeCardBills, parseVisecaCsv } from '../src/lib/viseca.ts';

export const ROOT = resolve(import.meta.dirname, '..');
export const RAW_DIR = join(ROOT, 'data', 'raw');
// Your rules name your employer, landlord and friends, so git ignores them; they start as a copy of the example.
export const CONFIG_FILE = join(ROOT, 'config', 'categories.yaml');
export const EXAMPLE_CONFIG_FILE = join(ROOT, 'config', 'categories.example.yaml');
// Overrides name merchants and single bookings, so they live with the exports, outside git.
export const OVERRIDES_FILE = join(ROOT, 'data', 'overrides.json');

export function readOverrides(): Overrides {
  if (!existsSync(OVERRIDES_FILE)) return { merchants: {}, transactions: {} };
  const o = JSON.parse(readFileSync(OVERRIDES_FILE, 'utf8')) as Partial<Overrides>;
  return { merchants: o.merchants ?? {}, transactions: o.transactions ?? {} };
}

export function writeOverrides(o: Overrides): void {
  mkdirSync(dirname(OVERRIDES_FILE), { recursive: true });
  const tmp = `${OVERRIDES_FILE}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(o, null, 2)}\n`);
  renameSync(tmp, OVERRIDES_FILE);
}

type RuleInput = Rule & { shops?: string[] };

/** A rule may list `shops` (counterparty patterns) as shorthand for `when.counterparty`. */
export function expandRules(input: RuleInput[]): Rule[] {
  return input.map(({ shops, ...rule }) => {
    if (!shops) return rule;
    const counterparty = shops.map((s) => `(?:${s})`).join('|');
    return { ...rule, when: { ...(rule.when ?? {}), counterparty } };
  });
}

export function parseConfig(text: string): { taxonomy: RawTaxonomy; rules: Rule[] } {
  const doc = parseYaml(text) as { taxonomy: RawTaxonomy; rules: RuleInput[] };
  return { taxonomy: doc.taxonomy, rules: expandRules(doc.rules ?? []) };
}

export function readConfig(): { taxonomy: RawTaxonomy; rules: Rule[] } {
  if (!existsSync(CONFIG_FILE)) copyFileSync(EXAMPLE_CONFIG_FILE, CONFIG_FILE);
  return parseConfig(readFileSync(CONFIG_FILE, 'utf8'));
}

/** Raiffeisen writes Latin-1; fall back to it whenever the bytes are not valid UTF-8. */
function decode(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('latin1').decode(buf);
  }
}

export function loadData(): DataPayload {
  const files = existsSync(RAW_DIR) ? readdirSync(RAW_DIR).filter((f) => f.toLowerCase().endsWith('.csv')).sort() : [];
  const rows: RawRow[] = [];
  const cards: CardRow[] = [];
  const revolut: { name: string; rows: RevolutRow[] }[] = [];
  const fileInfo: DataPayload['files'] = [];
  const info = (name: string, n: number, dates: string[]) => {
    dates.sort();
    fileInfo.push({ name, rows: n, from: dates[0] ?? '', to: dates[dates.length - 1] ?? '' });
  };
  for (const name of files) {
    const text = decode(readFileSync(join(RAW_DIR, name)));
    // A card export only explains the bank's card debits: it stays out of the balance chain.
    if (isVisecaCsv(text)) {
      const parsed = parseVisecaCsv(text, name);
      cards.push(...parsed);
      info(name, parsed.length, parsed.map((r) => r.date));
    } else if (isRevolutCsv(text)) {
      revolut.push({ name, rows: parseRevolutCsv(text, name) });
    } else {
      const parsed = parseRaiffeisenCsv(text, name);
      rows.push(...parsed);
      info(name, parsed.length, parsed.map((r) => r.booked));
    }
  }
  // Revolut lines from before the bank exports begin would show spending with no income beside it.
  const start = rows.reduce((min, r) => (r.booked < min ? r.booked : min), '9999-12-31');
  const rev = revolut.flatMap((f) => {
    const kept = f.rows.filter((r) => r.completed.slice(0, 10) >= start || !rows.length);
    info(f.name, kept.length, kept.map((r) => r.completed.slice(0, 10)));
    return kept;
  });
  const book = ledger([...rows, ...revolutLedger(rev)]);
  return {
    transactions: [...itemizeCardBills(normalize(rows), cards), ...revolutTxns(rev)].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    accounts: [...detectAccounts(rows), ...revolutAccounts(rev)],
    files: fileInfo.sort((a, b) => (a.name < b.name ? -1 : 1)),
    checks: checkBalances(book),
    balances: monthEnds(book),
    config: readConfig(),
    overrides: readOverrides(),
  };
}
