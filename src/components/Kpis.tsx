import type { ReactNode } from 'react';
import type { Rate, Totals } from '../lib/aggregate.ts';
import { chf, pct, unitOf } from '../lib/format.ts';

interface Props {
  totals: Totals;
  rate: Rate;
  balance: Balance | null;
  periodLabel: string;
}

/** Booked balances: the spending accounts (all but the 3a) and each account at the period's end. */
export interface Balance {
  cashLabel: string; // "Account + Revolut"
  cash: number;
  cashStart: number;
  accounts: { label: string; value: number }[];
  total: number;
  series: number[];
}

export function Kpis({ totals, rate, balance, periodLabel }: Props) {
  const unit = unitOf(rate);
  const other = (v: number) => (rate !== 'total' ? `${chf(v * totals.per)} in total` : `${chf(v / totals.months)} a month`);
  // The flow dates card payments by purchase; the balance moves when the bank books them, a few days later.
  const edge = balance ? balance.cash - balance.cashStart - totals.net * totals.per : 0;
  const parts = balance?.accounts.map((a) => `${a.label} ${chf(a.value)}`).join(' · ');
  const accountFoot = balance ? (
    <>
      {balance.cashLabel} {chf(balance.cashStart)} → {chf(balance.cash)}
      {Math.abs(edge) >= 0.5 && <span className="more">{chf(Math.abs(edge))} booked days after purchase</span>}
    </>
  ) : (
    ''
  );
  return (
    <div className="kpis">
      <Tile color="var(--income)" label="Income" value={totals.income} unit={unit} foot={totals.months > 1 || rate !== 'total' ? other(totals.income) : periodLabel} />
      <Tile
        color="var(--expense)"
        label="Spent"
        value={totals.spent}
        unit={unit}
        foot={totals.income > 0 ? `${pct(totals.spent / totals.income)} of income · ${other(totals.spent)}` : other(totals.spent)}
      />
      <Tile
        color="var(--savings)"
        label="Saved & invested"
        value={totals.saved}
        unit={unit}
        foot={
          totals.income > 0 ? `Savings rate ${pct((totals.income - totals.spent) / totals.income)} · ${other(totals.saved)}` : other(totals.saved)
        }
        title="Savings rate: the share of income not spent. Saving and investing can exceed it when money also came out of the existing balance."
      />
      <Tile
        color="var(--balance)"
        label={totals.net >= 0 ? 'Kept in account' : 'Taken from balance'}
        value={Math.abs(totals.net)}
        unit={unit}
        foot={accountFoot}
        title="Change of the booked balance of the accounts you spend from (all but the 3a) over the period. Card payments count on their purchase date above, but move the balance when booked, which can fall the other side of the period's first or last day."
      />
      <div className="card kpi" title="Booked balances of every account loaded. Investments held elsewhere are not included.">
        <div className="label">Accounts at period end</div>
        {balance ? (
          <>
            <div className="value" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>
                {chf(balance.total)}
                <small>CHF</small>
              </span>
              <span style={{ marginLeft: 'auto', display: 'flex' }}>
                <Spark values={balance.series} />
              </span>
            </div>
            <div className="foot" style={{ whiteSpace: 'normal' }}>
              {parts}
            </div>
          </>
        ) : (
          <div className="value">–</div>
        )}
      </div>
    </div>
  );
}

function Tile({ color, label, value, unit, foot, title }: { color: string; label: string; value: number; unit: string; foot: ReactNode; title?: string }) {
  return (
    <div className="card kpi" title={title}>
      <div className="label">
        <i className="key" style={{ background: color }} />
        {label}
      </div>
      <div className="value">
        {chf(value)}
        <small>{unit}</small>
      </div>
      <div className="foot" title={title || typeof foot !== 'string' ? undefined : foot}>
        {foot}
      </div>
    </div>
  );
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const w = 64;
  const h = 18;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)}`).join('');
  return (
    <svg width={w} height={h} aria-hidden="true" style={{ flex: 'none' }}>
      <path d={d} fill="none" stroke="var(--ink-3)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
