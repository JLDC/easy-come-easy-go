import { useMemo } from 'react';
import { categoryOf, type Period, type Rate } from '../lib/aggregate.ts';
import type { Categorized, Taxonomy } from '../lib/types.ts';

const RATES: [Rate, string][] = [
  ['total', 'Total'],
  ['month', 'Per month'],
  ['week', 'Per week'],
];

interface Props {
  periods: Period[];
  period: Period;
  rate: Rate;
  netShared: boolean;
  txns: Categorized[];
  taxonomy: Taxonomy;
  selectedId: string;
  onPeriod: (id: string) => void;
  onRate: (rate: Rate) => void;
  onNetShared: (net: boolean) => void;
  onExplore: (id: string) => void;
  onReset: () => void;
}

export function ViewControls({ periods, period, rate, netShared, txns, taxonomy, selectedId, onPeriod, onRate, onNetShared, onExplore, onReset }: Props) {
  // Keep categories available even when the selected period has no spending in them.
  const groups = useMemo(() => {
    const used = new Set(txns.map((t) => categoryOf(t, netShared)));
    return taxonomy.groups.filter((g) => g.type !== 'internal')
      .map((g) => ({ ...g, categories: g.categories.filter((c) => used.has(c.id)) }))
      .filter((g) => g.categories.length);
  }, [txns, taxonomy, netShared]);
  const custom = period.id === 'custom';
  const compact = custom || periods.length > 5;
  return (
    <div className="filters" role="group" aria-label="View">
      <div className={`field period${compact ? ' compact' : ''}`}>
        <span>Period</span>
        {!compact && (
          <div className="seg" role="group" aria-label="Period">
            {periods.map((p) => (
              <button key={p.id} aria-pressed={p.id === period.id} onClick={() => onPeriod(p.id)}>{p.label}</button>
            ))}
          </div>
        )}
        <select aria-label="Period" value={period.id} onChange={(e) => onPeriod(e.target.value)}>
          {custom && <option value="custom">{period.label}</option>}
          {periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </div>
      <div className="field amounts">
        <span>Amounts</span>
        <div className="seg" role="group" aria-label="Amounts">
          {RATES.map(([r, label]) => (
            <button key={r} aria-pressed={rate === r} onClick={() => onRate(r)}>{label}</button>
          ))}
        </div>
        <select aria-label="Amounts" value={rate} onChange={(e) => onRate(e.target.value as Rate)}>
          {RATES.map(([r, label]) => <option key={r} value={r}>{label}</option>)}
        </select>
      </div>
      <label className="check" title="Count a flatmate’s share of rent against rent instead of adding it to income">
        <input type="checkbox" checked={netShared} onChange={(e) => onNetShared(e.target.checked)} />
        Net shared costs
      </label>
      <select className="explore" aria-label="Explore a category" value={selectedId.startsWith('c:') ? selectedId : ''} onChange={(e) => onExplore(e.target.value)}>
        <option value="" disabled>Explore a category</option>
        <option value="spent">All spending</option>
        {groups.map((g) => (
          <optgroup key={g.id} label={g.name}>
            {g.categories.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}
          </optgroup>
        ))}
      </select>
      <button className="reset" onClick={onReset} title="Restore the last 12 months, totals and spending flow. Your imports and categories stay as they are.">
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 3v5h5M3.5 8a7 7 0 1 1 .8 6" />
        </svg>
        Reset view
      </button>
    </div>
  );
}
