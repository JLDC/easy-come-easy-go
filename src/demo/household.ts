import { monthEnd } from '../lib/format.ts';
import { checkBalances, detectAccounts, ledger, monthEnds, normalize } from '../lib/parse.ts';
import type { DataPayload, RawRow, RawTaxonomy } from '../lib/types.ts';

// Swiss Federal Statistical Office, Household Budget Survey, CHF per household per month.
// https://dam-api.bfs.admin.ch/hub/api/dam/assets/36192825/master
// https://statistik.admin.ch/en/asset/36825325
// Start after compulsory deductions. Occasional receipts absorb the rounding of published means.
const budgets = [
  { year: 2023, disposable: 7186, food: 638, dining: 558, housing: 1449, transport: 744, leisure: 488, other: 1171, fees: 538, savings: 1736 },
  { year: 2024, disposable: 7209, food: 654, dining: 566, housing: 1546, transport: 763, leisure: 530, other: 1185, fees: 545, savings: 1578 },
];

/** Fictional merchants, payment dates, opening balance and allocations. No account files or personal rules. */
export function household(taxonomy: RawTaxonomy): DataPayload {
  const rows: RawRow[] = [];
  const merchants = new Map<string, string>();
  let seed = 202403;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };

  for (const b of budgets) {
    // Spread each annual budget over bookings, reconciling fractional cents on the last one.
    const schedule = (category: string, names: string[], monthly: number, days: number[], variation = 0.4, months = 1) => {
      const dates: string[] = [];
      for (let m = months; m <= 12; m += months) {
        const month = `${b.year}-${String(m).padStart(2, '0')}`;
        for (const day of days) dates.push(day === 31 ? monthEnd(month) : `${month}-${String(day).padStart(2, '0')}`);
      }
      const weights = dates.map(() => 1 + variation * (2 * random() - 1));
      const total = weights.reduce((a, v) => a + v, 0);
      const cents = Math.round(monthly * 1200);
      let left = cents;
      dates.forEach((booked, i) => {
        const text = names[i % names.length];
        merchants.set(text, category);
        const amount = i === dates.length - 1 ? left : Math.round(cents * weights[i] / total);
        left -= amount;
        rows.push({ iban: 'Household', booked, valuta: booked, text, amount: amount / 100, balance: 0, details: [], source: 'fictional.csv', line: 0 });
      });
    };
    const spending = b.food + b.dining + b.housing + b.transport + b.leisure + b.other + b.fees;
    schedule('income.salary', ['Orchard Design Studio'], b.disposable - 915, [25], 0);
    schedule('income.side', ['Evening classes'], 915, [15], 0.55);
    schedule('income.other', ['Occasional income'], spending + b.savings - b.disposable, [12], 0.8, 4);
    schedule('home.rent', ['Linden Court'], 100 - b.housing, [1], 0);
    schedule('home.ancillary', ['District energy'], -100, [17], 0.45, 3);
    schedule('groceries.supermarkets', ['The Pantry', 'Valley Market'], 109 - b.food, [3, 8, 12, 18, 22, 27]);
    schedule('groceries.specialty', ['Saturday produce stall', 'Mill bakery'], -109, [5, 14, 24]);
    schedule('eating.restaurants', ['Park Bistro', 'The Willow Table', 'Corner Kitchen'], 240 - b.dining, [6, 13, 20, 26]);
    schedule('eating.cafes', ['Café du Pont', 'Elm coffee bar'], -60, [4, 11, 18, 25]);
    schedule('travel.accommodation', ['Lakeview guesthouse', 'Alpine lodge'], -180, [16], 0.65, 6);
    schedule('transport.public', ['Regional travel pass'], -230, [2], 0);
    schedule('transport.car', ['West garage', 'Station parking'], 230 - b.transport, [7, 21], 0.65);
    schedule('leisure.sport', ['Pool membership'], -90, [10], 0, 3);
    schedule('leisure.events', ['Riverside theatre', 'Local arts centre'], 90 - b.leisure, [9, 23], 0.8);
    schedule('bills.insurance', ['Household cover'], -b.fees, [5], 0.15);
    schedule('bills.phone', ['Home internet'], -95, [19], 0);
    schedule('health.medical', ['Village clinic'], -260, [8], 0.85);
    schedule('shopping.clothing', ['Maple clothing', 'The Shoe Shop'], -230, [14, 27], 0.85);
    schedule('shopping.electronics', ['Desk and screen'], -200, [17], 0.7, 3);
    schedule('education.tuition', ['Community school'], 785 - b.other, [6], 0.35, 3);
    // The rest of the survey savings stays in the current account.
    schedule('savings.investments', ['Index fund'], -900, [26], 0.2);
    schedule('savings.pillar3a', ['Retirement fund'], -400, [31], 0);
  }

  let balance = 815000;
  rows.sort((a, b) => a.booked.localeCompare(b.booked)).forEach((r, i) => {
    r.line = i + 2;
    balance += Math.round(r.amount * 100);
    r.balance = balance / 100;
  });
  const book = ledger(rows);
  return {
    accounts: detectAccounts(rows),
    transactions: normalize(rows),
    files: [{ name: 'fictional.csv', rows: rows.length, from: rows[0].booked, to: rows[rows.length - 1].booked }],
    checks: checkBalances(book),
    balances: monthEnds(book),
    config: { taxonomy, rules: [...merchants].map(([name, category]) => ({ when: { counterparty: `^${name}$` }, category })) },
    overrides: { merchants: {}, transactions: {} },
  };
}
