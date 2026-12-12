import { useMemo, useState, type ReactNode } from 'react';
import { coveredMonths, type Period } from '../lib/aggregate.ts';
import { chf, dateLabel, monthEnd, pct } from '../lib/format.ts';
import { dayRange } from '../lib/series.ts';
import type { Account, Categorized, Taxonomy } from '../lib/types.ts';
import { drawdown, worthOf } from '../lib/worth.ts';
import { monthTicks } from './OverTime.tsx';
import { StackChart, type Layer } from './StackChart.tsx';

interface Props {
  txns: Categorized[];
  accounts: Account[];
  opening: Record<string, number>;
  taxonomy: Taxonomy;
  period: Period;
  hidden: Set<string>;
  onToggle: (id: string) => void;
  onShowAll: () => void;
  onPick: (id: string) => void;
}

type Every = 'month' | 'day';

const H = 340;
const H_DIP = 110;

const signed = (v: number) => `${v >= 0 ? '+' : '−'}${chf(Math.abs(v))}`;

/** The equity curve: what you have, at each month's end or every day, and how far it sits below its last high. */
export function Worth({ txns, accounts, opening, taxonomy, period, hidden, onToggle, onShowAll, onPick }: Props) {
  const [every, setEvery] = useState<Every>('month');
  const { days, layers: all } = useMemo(() => worthOf(txns, accounts, opening, taxonomy), [txns, accounts, opening, taxonomy]);
  // The days drawn: every one, or each month's last. A month still going has no end yet, so it is left out.
  const at = useMemo(
    () =>
      every === 'day'
        ? days.map((_, i) => i)
        : days.flatMap((d, i) => ((i < days.length - 1 ? days[i + 1].slice(0, 7) !== d.slice(0, 7) : d === monthEnd(d.slice(0, 7))) ? [i] : [])),
    [days, every],
  );
  const ticks = useMemo(() => monthTicks(every === 'day' ? days : at.map((i) => days[i].slice(0, 7))), [days, at, every]);
  if (!days.length) return <p className="empty">No bookings yet.</p>;

  const colored = all.map((l, k) => ({ ...l, color: `var(--s${(k % 8) + 1})` }));
  const visible = colored.filter((l) => !hidden.has(l.id));
  const totalOn = (i: number) => visible.reduce((s, l) => s + l.values[i], 0);
  const total = at.map(totalOn);
  const dip = drawdown(total);

  // The period as points drawn, and the facts about it from the daily figures.
  const range = dayRange(days, period);
  const a = range ? at.findIndex((i) => i >= range[0]) : -1;
  const b = range ? at.findLastIndex((i) => i <= range[1]) : -1;
  const shade: [number, number] | null = a >= 0 && b >= a ? [a, b] : null;
  const facts: [string, ReactNode][] = [];
  if (range) {
    const [i0, i1] = range;
    // Just before the period: the day before it, or the opening balances when it starts with the data.
    const before = i0 > 0 ? totalOn(i0 - 1) : visible.reduce((s, l) => s + (l.atCost ? 0 : (opening[l.id.slice('account:'.length)] ?? 0)), 0);
    const change = totalOn(i1) - before;
    facts.push([`On ${dateLabel(days[i1])}`, chf(totalOn(i1))]);
    facts.push([`Change, ${period.label}`, `${signed(change)} · ${signed(change / coveredMonths(period, { from: days[0], to: days[days.length - 1] }))} a month`]);
  }
  if (shade) {
    let low = shade[0];
    for (let j = shade[0]; j <= shade[1]; j++) if (dip[j] < dip[low]) low = j;
    if (dip[low] < -0.5) {
      let peak = low;
      while (peak > 0 && dip[peak] < 0) peak--;
      facts.push([
        every === 'month' ? 'Deepest dip, month-ends' : 'Deepest dip',
        `−${chf(-dip[low])} · ${pct(-dip[low] / total[peak])} below ${dateLabel(days[at[peak]])}, on ${dateLabel(days[at[low]])}`,
      ]);
    } else facts.push([every === 'month' ? 'Month-ends' : 'Every day', 'never below an earlier high']);
  }

  const layers: Layer[] = visible.map((l) => ({ id: l.id, label: l.label, color: l.color, values: at.map((i) => l.values[i]), hatch: l.atCost, pickable: !!l.node }));
  const tip = (j: number, id: string | null) => (
    <>
      <div className="tl" style={{ marginBottom: 4 }}>
        {dateLabel(days[at[j]])}
      </div>
      {[...visible].reverse().map((l) => (
        <div className={`row${l.id === id ? ' on' : ''}`} key={l.id}>
          <span>
            <i className="key sq" style={{ background: l.color }} />
            {l.label}
          </span>
          <b>{chf(l.values[at[j]])}</b>
        </div>
      ))}
      {visible.length > 1 && (
        <>
          <hr />
          <div className="row">
            <span>Together</span>
            <b>{chf(total[j])}</b>
          </div>
        </>
      )}
      {dip[j] < -0.5 && (
        <div className="row muted">
          <span>Below the last high</span>
          <b>−{chf(-dip[j])}</b>
        </div>
      )}
    </>
  );

  return (
    <div className="over-time">
      <div className="view-head">
        <div className="seg" role="group" aria-label="Points">
          <button aria-pressed={every === 'month'} onClick={() => setEvery('month')} title="Each month's last day: the salary-to-rent swing within a month drops out">
            Month-ends
          </button>
          <button aria-pressed={every === 'day'} onClick={() => setEvery('day')} title="Every day, with the swing from payday to payday">
            Every day
          </button>
        </div>
        <span className="sub">
          <b>What you have</b> · CHF · accounts at their balance, savings held elsewhere (hatched) at what you paid in
        </span>
      </div>
      {facts.length > 0 && (
        <div className="facts">
          {facts.map(([k, v]) => (
            <div key={k}>
              <span>{k}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      )}
      <div className="chips" role="group" aria-label="Show or hide parts">
        {colored.map((l) => (
          <button key={l.id} className="chip" aria-pressed={!hidden.has(l.id)} onClick={() => onToggle(l.id)} title={hidden.has(l.id) ? 'Show it again' : 'Hide it: the line and figures redo without it'}>
            <i className={`sw${l.atCost ? ' hatched' : ''}`} style={{ background: l.color }} />
            {l.label}
          </button>
        ))}
        {colored.some((l) => hidden.has(l.id)) && (
          <button className="link-btn" onClick={onShowAll}>
            Show all
          </button>
        )}
      </div>
      <StackChart
        layers={layers}
        n={at.length}
        height={H}
        ticks={ticks}
        shade={shade}
        total={visible.length > 1}
        label="What you have, stacked by account and by savings held elsewhere"
        tip={tip}
        onPick={onPick}
      />
      <div className="view-head small">
        <span className="sub">
          <b>Below the last high</b> · how far the line above sits under the highest it had reached
        </span>
      </div>
      <StackChart
        layers={[{ id: 'dip', label: 'Below the last high', color: 'var(--bad)', values: dip }]}
        n={at.length}
        height={H_DIP}
        ticks={ticks}
        shade={shade}
        label="How far what you have sits below its last high"
        tip={tip}
      />
      <p className="note">
        Hatched parts count what you paid in, less what came back: not market or surrender value, so fund gains and losses and policy costs do not
        show. Card purchases count when the card bill is paid. Click a hatched part to open its lines.
      </p>
    </div>
  );
}
