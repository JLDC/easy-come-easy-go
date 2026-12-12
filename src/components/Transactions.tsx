import { useEffect, useMemo, useState } from 'react';
import { categoryOf, groupOf, roleOfGroup } from '../lib/aggregate.ts';
import { chf2, dateLabel, signedChf2 } from '../lib/format.ts';
import type { Categorized, Taxonomy } from '../lib/types.ts';
import { roleVar } from './Tooltip.tsx';

interface Props {
  title: string;
  lines: Categorized[];
  taxonomy: Taxonomy;
  netShared: boolean;
  onRecategorize: (scope: 'merchant' | 'transaction', key: string, category: string | null) => Promise<void>;
}

type SortKey = 'date' | 'amount';
const PAGE = 150;

export function Transactions({ title, lines, taxonomy, netShared, onRecategorize }: Props) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'date', desc: true });
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<Categorized | null>(null);

  useEffect(() => setLimit(PAGE), [lines, q]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const hit = (t: Categorized) =>
      !needle ||
      t.merchant.toLowerCase().includes(needle) ||
      t.text.toLowerCase().includes(needle) ||
      t.details.some((d) => d.toLowerCase().includes(needle)) ||
      (taxonomy.byCategory.get(categoryOf(t, netShared))?.name.toLowerCase().includes(needle) ?? false) ||
      chf2(Math.abs(t.amount)).includes(needle);
    const out = lines.filter(hit);
    const dir = sort.desc ? -1 : 1;
    out.sort((a, b) =>
      sort.key === 'date'
        ? dir * (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq)
        : dir * (Math.abs(a.amount) - Math.abs(b.amount)),
    );
    return out;
  }, [lines, q, sort, taxonomy, netShared]);

  const sum = rows.reduce((s, t) => s + t.amount, 0);
  const toggle = (key: SortKey) => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: true }));
  const arrow = (key: SortKey) => (sort.key === key ? (sort.desc ? ' ↓' : ' ↑') : '');

  return (
    <section className="card txns" aria-label="Transactions">
      <div className="card-head">
        <h2>Lines</h2>
        <span className="sub">{title}</span>
      </div>
      <div className="tools">
        <input type="search" placeholder="Search merchant, text, category or amount" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="hint">
          {rows.length.toLocaleString('de-CH')} lines · net {signedChf2(sum)} CHF
        </span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th style={{ width: 110 }}>
                <button onClick={() => toggle('date')}>Date{arrow('date')}</button>
              </th>
              <th>What</th>
              <th style={{ width: 290 }}>Category</th>
              <th className="num" style={{ width: 130 }}>
                <button onClick={() => toggle('amount')}>Amount{arrow('amount')}</button>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((t) => {
              const cat = categoryOf(t, netShared);
              const c = taxonomy.byCategory.get(cat);
              const g = taxonomy.byGroup.get(groupOf(cat));
              const role = g ? roleOfGroup(g.id, g.type) : 'unknown';
              return (
                <tr key={t.id}>
                  <td className="date" title={t.booked !== t.date ? `Booked ${dateLabel(t.booked)}` : undefined}>
                    {dateLabel(t.date)}
                    {t.time && <div className="raw">{t.time}</div>}
                  </td>
                  <td>
                    <div className="m">{t.merchant}</div>
                    <div className="raw">
                      {t.text}
                      {t.details.length > 0 && ` — ${t.details.join(' · ')}`}
                      {t.fx && ` (${t.fx.currency} ${t.fx.amount})`}
                    </div>
                  </td>
                  <td>
                    <button className="cat-btn" onClick={() => setEditing(t)} title="Change category">
                      <i className="dot" style={{ background: role === 'unknown' ? 'var(--ink-3)' : roleVar(role) }} />
                      <span>
                        {g && g.type === 'expense' ? `${g.name} › ` : ''}
                        {c?.name ?? cat}
                      </span>
                      {t.via === 'merchant' || t.via === 'transaction' ? <span className="badge">set by you</span> : null}
                    </button>
                  </td>
                  <td className={`num${t.amount > 0 ? ' in' : ''}`}>{signedChf2(t.amount)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="foot">
        {rows.length > limit && (
          <button className="btn" onClick={() => setLimit(limit + PAGE * 4)}>
            Show more ({rows.length - limit} left)
          </button>
        )}
        {rows.length === 0 && <span>No lines.</span>}
      </div>
      {editing && <CategoryEditor line={editing} taxonomy={taxonomy} onClose={() => setEditing(null)} onSave={onRecategorize} />}
    </section>
  );
}

function CategoryEditor({
  line,
  taxonomy,
  onClose,
  onSave,
}: {
  line: Categorized;
  taxonomy: Taxonomy;
  onClose: () => void;
  onSave: Props['onRecategorize'];
}) {
  const [category, setCategory] = useState(line.category);
  const [scope, setScope] = useState<'merchant' | 'transaction'>('merchant');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = async (value: string | null, s = scope) => {
    setBusy(true);
    setError('');
    try {
      await onSave(s, s === 'merchant' ? line.merchant : line.id, value);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Change category" onClick={(e) => e.stopPropagation()}>
        <h4>Change category</h4>
        <div className="hint">
          {line.merchant} · {dateLabel(line.date)} · {signedChf2(line.amount)} CHF
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)} autoFocus>
          {taxonomy.groups
            .filter((g) => g.type !== 'internal')
            .map((g) => (
              <optgroup key={g.id} label={g.name}>
                {g.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            ))}
        </select>
        <label>
          <input type="radio" checked={scope === 'merchant'} onChange={() => setScope('merchant')} />
          <span>
            Every line from <b>{line.merchant}</b>, now and in future exports
          </span>
        </label>
        <label>
          <input type="radio" checked={scope === 'transaction'} onChange={() => setScope('transaction')} />
          <span>Only this line</span>
        </label>
        {line.via !== 'rule' && line.via !== 'default' && (
          <button className="link-btn" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => save(null, line.via === 'merchant' ? 'merchant' : 'transaction')}>
            Undo your change and go back to the rules
          </button>
        )}
        {error && <div style={{ color: 'var(--bad)' }}>{error}</div>}
        <div className="actions">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => save(category)}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
