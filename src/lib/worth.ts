import { groupOf } from './aggregate.ts';
import { TO_PILLAR3A } from './parse.ts';
import { daysBetween } from './series.ts';
import type { Account, Categorized, Taxonomy } from './types.ts';

export interface WorthLayer {
  /** account:<iban>, or paid:<savings category> */
  id: string;
  label: string;
  /** Held at what was paid in, not at its market or surrender value. */
  atCost: boolean;
  /** The block clicking it opens. */
  node: string | null;
  /** At the end of each day. */
  values: number[];
}

export interface Worth {
  days: string[];
  /** Accounts first, in the order given, then savings held elsewhere, largest first. */
  layers: WorthLayer[];
}

/**
 * What you have, day by day: each tracked account's balance from its bookings, and the money put into
 * savings held elsewhere (funds, insurance policies, a rent deposit) at what was paid in, less what came back.
 * Booking dates time both, so money moved from an account into savings leaves the sum unchanged that day.
 * A transfer to the tracked pillar-3a account shows in that account's balance, so it is not counted twice.
 */
export function worthOf(txns: Categorized[], accounts: Account[], opening: Record<string, number>, taxonomy: Taxonomy): Worth {
  let from = '9999-12-31';
  let to = '0000-01-01';
  for (const t of txns) {
    if (t.booked < from) from = t.booked;
    if (t.booked > to) to = t.booked;
  }
  if (from > to) return { days: [], layers: [] };
  const days = daysBetween(from, to);
  const index = new Map(days.map((d, i) => [d, i]));
  const has3a = accounts.some((a) => a.role === 'pillar3a');
  const layers = new Map<string, WorthLayer>();
  for (const a of accounts) {
    const label = a.role === 'pillar3a' ? 'Pillar 3a account' : a.name;
    layers.set(`account:${a.iban}`, { id: `account:${a.iban}`, label, atCost: false, node: null, values: new Array(days.length).fill(0) });
  }
  const payees = new Map<string, Set<string>>();
  for (const t of txns) {
    const i = index.get(t.booked)!;
    const account = layers.get(`account:${t.account}`);
    if (account) account.values[i] += t.amount;
    if (taxonomy.byGroup.get(groupOf(t.category))?.type !== 'savings') continue;
    if (t.kind === 'transfer' && t.counterparty === TO_PILLAR3A && has3a) continue;
    const id = `paid:${t.category}`;
    let paid = layers.get(id);
    if (!paid) layers.set(id, (paid = { id, label: '', atCost: true, node: `c:${t.category}`, values: new Array(days.length).fill(0) }));
    paid.values[i] -= t.amount;
    payees.set(id, (payees.get(id) ?? new Set()).add(t.merchant));
  }
  // Named for the one place the money went ("Index fund"), else for its category ("Investments").
  for (const [id, names] of payees) {
    const cat = id.slice('paid:'.length);
    layers.get(id)!.label = `${names.size === 1 ? [...names][0] : (taxonomy.byCategory.get(cat)?.name ?? cat)}, paid in`;
  }
  for (const l of layers.values()) {
    let s = l.id.startsWith('account:') ? (opening[l.id.slice('account:'.length)] ?? 0) : 0;
    for (let i = 0; i < days.length; i++) l.values[i] = s += l.values[i];
  }
  const all = [...layers.values()];
  const paid = all.filter((l) => l.atCost && l.values.some((v) => Math.abs(v) > 0.005)).sort((a, b) => b.values[days.length - 1] - a.values[days.length - 1]);
  return { days, layers: [...all.filter((l) => !l.atCost), ...paid] };
}

/** How far each day's total sits below the highest total before it (0 on a new high). */
export function drawdown(total: number[]): number[] {
  let peak = -Infinity;
  return total.map((v) => {
    peak = Math.max(peak, v);
    return v - peak;
  });
}
