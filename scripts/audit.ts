/**
 * Categorization coverage report.
 *   npm run audit              → totals per category and the uncategorized merchants
 *   npm run audit -- --all     → every merchant with its category (for reviewing rules)
 *   npm run audit -- --unused  → rules that match nothing
 */
import { loadData } from '../server/load.ts';
import { buildTaxonomy, categorize, UNCATEGORIZED } from '../src/lib/categorize.ts';

const data = loadData();
const taxonomy = buildTaxonomy(data.config.taxonomy);
const txns = categorize(data.transactions, data.accounts, data.config.rules, taxonomy, data.overrides);
const args = new Set(process.argv.slice(2));
const fmt = (n: number) => n.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

console.log(`${txns.length} lines from ${data.files.length} files`);
for (const c of data.checks) console.log(`balance check ${c.account}: ${c.rows} rows, ${c.breaks} breaks`);

if (args.has('--all')) {
  const m = new Map<string, { cat: string; n: number; sum: number; kinds: Set<string> }>();
  for (const t of txns) {
    const k = `${t.merchant}\u0000${t.category}`;
    const e = m.get(k) ?? { cat: t.category, n: 0, sum: 0, kinds: new Set() };
    e.n++;
    e.sum += t.amount;
    e.kinds.add(t.kind);
    m.set(k, e);
  }
  const rows = [...m].map(([k, e]) => ({ merchant: k.split('\u0000')[0], ...e }));
  rows.sort((a, b) => (a.cat < b.cat ? -1 : a.cat > b.cat ? 1 : a.sum - b.sum));
  for (const r of rows) {
    console.log(`${r.cat.padEnd(26)} ${fmt(r.sum).padStart(12)} ${String(r.n).padStart(4)}  ${r.merchant}  [${[...r.kinds].join(',')}]`);
  }
  process.exit(0);
}

if (args.has('--unused')) {
  const used = new Set(txns.map((t) => t.ruleIndex));
  data.config.rules.forEach((r, i) => {
    if (!used.has(i)) console.log(`unused rule ${i + 1}: ${JSON.stringify(r.when)} → ${r.category}`);
  });
  process.exit(0);
}

const byCat = new Map<string, { n: number; sum: number }>();
for (const t of txns) {
  const e = byCat.get(t.category) ?? { n: 0, sum: 0 };
  e.n++;
  e.sum += t.amount;
  byCat.set(t.category, e);
}
console.log('\nper category:');
for (const g of taxonomy.groups) {
  for (const c of g.categories) {
    const e = byCat.get(c.id);
    if (e) console.log(`  ${c.id.padEnd(28)} ${fmt(e.sum).padStart(13)} ${String(e.n).padStart(5)}`);
  }
}
const unc = txns.filter((t) => t.category === UNCATEGORIZED);
const byMerchant = new Map<string, { n: number; sum: number; kind: string }>();
for (const t of unc) {
  const e = byMerchant.get(t.merchant) ?? { n: 0, sum: 0, kind: t.kind };
  e.n++;
  e.sum += t.amount;
  byMerchant.set(t.merchant, e);
}
console.log(`\nuncategorized: ${unc.length} lines, ${fmt(unc.reduce((s, t) => s + t.amount, 0))} CHF, ${byMerchant.size} merchants`);
for (const [m, e] of [...byMerchant].sort((a, b) => a[1].sum - b[1].sum)) {
  console.log(`  ${fmt(e.sum).padStart(10)} ${String(e.n).padStart(3)}  ${m}  [${e.kind}]`);
}
