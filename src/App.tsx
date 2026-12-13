import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildFlow, inflowsOf, inPeriod, matches, monthly, periodsFor, shareOf, type FlowNode, type Period, type Rate, type View } from './lib/aggregate.ts';
import { buildTaxonomy, categorize, UNCATEGORIZED } from './lib/categorize.ts';
import { averagedOver, dateLabel, monthEnd, monthLabel } from './lib/format.ts';
import { breakdownOf, chainOf, linesOf, refFromId, refundInView, revealPath, type NodeRef } from './lib/nodes.ts';
import type { Account, AccountRole, DataPayload } from './lib/types.ts';
import { Detail } from './components/Detail.tsx';
import { FirstImport } from './components/FirstImport.tsx';
import { importExports } from './lib/import.ts';
import { Kpis } from './components/Kpis.tsx';
import { OverTime, TIME_MODES, titleOf, type TimeMode } from './components/OverTime.tsx';
import { Sankey } from './components/Sankey.tsx';
import { Timeline } from './components/Timeline.tsx';
import { Transactions } from './components/Transactions.tsx';
import { ViewControls } from './components/ViewControls.tsx';
import { Worth } from './components/Worth.tsx';
import { seriesRoot } from './lib/series.ts';

type Theme = 'system' | 'light' | 'dark';

function savedTheme(): Theme {
  try {
    const value = localStorage.getItem('theme');
    if (value === 'dark' || value === 'light') return value;
  } catch {
    // Embedded browsers can deny access to storage altogether.
  }
  return 'system';
}

/** What the main card shows: the flow diagram, the selected block over time, or the equity curve. */
type Tab = 'flow' | 'time' | 'worth';

const TABS: [Tab, string][] = [
  ['flow', 'Flow'],
  ['time', 'Over time'],
  ['worth', 'Equity curve'],
];

const add = (s: Set<string>, ...ids: string[]) => {
  const n = new Set(s);
  for (const id of ids) n.add(id);
  return n;
};

const customPeriod = (from: string, to: string): Period => ({
  id: 'custom',
  label: from === to ? monthLabel(from) : `${monthLabel(from)} – ${monthLabel(to)}`,
  from: `${from}-01`,
  to: monthEnd(to),
});

/** The view as it is kept in the URL hash, so a drill-down can be bookmarked or reloaded. */
interface ViewState {
  periodId: string;
  custom: Period | null;
  rate: Rate;
  netShared: boolean;
  expanded: Set<string>;
  showAll: Set<string>;
  selectedId: string;
  tab: Tab;
  timeMode: TimeMode;
  /** Parts hidden from the over-time charts and the equity curve. */
  hidden: Set<string>;
  /** Over-time parts as shares of the parts shown, not francs. */
  share: boolean;
}

const DEFAULT_VIEW: ViewState = {
  periodId: 'last12',
  custom: null,
  rate: 'total',
  netShared: true,
  expanded: new Set(),
  showAll: new Set(),
  selectedId: 'spent',
  tab: 'flow',
  timeMode: 'r12',
  hidden: new Set(),
  share: false,
};

const MONTH = /^\d{4}-\d{2}$/;

function readHash(): ViewState {
  const q = new URLSearchParams(location.hash.slice(1));
  const from = q.get('from') ?? '';
  const to = q.get('to') ?? '';
  return {
    periodId: q.get('p') ?? DEFAULT_VIEW.periodId,
    custom: MONTH.test(from) && MONTH.test(to) && from <= to ? customPeriod(from, to) : null,
    // Bookmarks from before Per week carry "pm=1" for per month.
    rate: q.get('rate') === 'month' || q.get('rate') === 'week' ? (q.get('rate') as Rate) : q.get('pm') === '1' ? 'month' : 'total',
    netShared: q.get('net') !== '0',
    expanded: new Set(q.getAll('exp')),
    showAll: new Set(q.getAll('all')),
    selectedId: q.get('sel') ?? DEFAULT_VIEW.selectedId,
    tab: TABS.find(([t]) => t === q.get('v'))?.[0] ?? DEFAULT_VIEW.tab,
    timeMode: TIME_MODES.find(([m]) => m === q.get('tm'))?.[0] ?? DEFAULT_VIEW.timeMode,
    hidden: new Set(q.getAll('hide')),
    share: q.get('pct') === '1',
  };
}

function writeHash(v: ViewState) {
  const q = new URLSearchParams();
  if (v.custom) {
    q.set('from', v.custom.from.slice(0, 7));
    q.set('to', v.custom.to.slice(0, 7));
  } else if (v.periodId !== DEFAULT_VIEW.periodId) q.set('p', v.periodId);
  if (v.rate !== 'total') q.set('rate', v.rate);
  if (!v.netShared) q.set('net', '0');
  if (v.selectedId !== DEFAULT_VIEW.selectedId) q.set('sel', v.selectedId);
  for (const id of v.expanded) q.append('exp', id);
  for (const id of v.showAll) q.append('all', id);
  if (v.tab !== DEFAULT_VIEW.tab) q.set('v', v.tab);
  if (v.timeMode !== DEFAULT_VIEW.timeMode) q.set('tm', v.timeMode);
  for (const id of v.hidden) q.append('hide', id);
  if (v.share) q.set('pct', '1');
  const hash = q.toString();
  if (hash === location.hash.slice(1)) return;
  try {
    history.replaceState(null, '', hash ? `#${hash}` : location.pathname + location.search);
  } catch (error) {
    // A sandboxed viewer can forbid updating the URL. Keep the chart usable in memory.
    if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error;
  }
}

export function App({ demo }: { demo?: DataPayload }) {
  const [data, setData] = useState<DataPayload | null>(demo ?? null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState('');
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (import.meta.env.MODE === 'demo' || demo) return;
    setLoading(true);
    try {
      const r = await fetch('/api/data');
      const body = await r.json();
      if (!r.ok) throw new Error(body.error ?? r.statusText);
      setData(body as DataPayload);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [demo]);

  useEffect(() => {
    load();
    const hot = import.meta.hot;
    if (!hot) return;
    const onChange = () => load();
    hot.on('accounting:changed', onChange);
    return () => hot.off('accounting:changed', onChange);
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // ── Theme ──
  const [theme, setTheme] = useState<Theme>(savedTheme);
  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }, [theme]);

  function cycleTheme() {
    const next = theme === 'system' ? 'dark' : theme === 'dark' ? 'light' : 'system';
    setTheme(next);
    try {
      localStorage.setItem('theme', next);
    } catch {
      // The theme still works for this visit if storage is blocked or full.
    }
  }

  // ── Derived data ──
  const taxonomy = useMemo(() => (data ? buildTaxonomy(data.config.taxonomy) : null), [data]);
  const txns = useMemo(
    () => (data && taxonomy ? categorize(data.transactions, data.accounts, data.config.rules, taxonomy, data.overrides) : []),
    [data, taxonomy],
  );
  const periods = useMemo(() => (txns.length ? periodsFor(txns) : []), [txns]);

  // ── View state ──
  const [initial] = useState(readHash);
  const [periodId, setPeriodId] = useState(initial.periodId);
  const [custom, setCustom] = useState<Period | null>(initial.custom);
  const [rate, setRate] = useState<Rate>(initial.rate);
  const [netShared, setNetShared] = useState(initial.netShared);
  const [expanded, setExpanded] = useState<Set<string>>(initial.expanded);
  const [showAll, setShowAll] = useState<Set<string>>(initial.showAll);
  const [selectedId, setSelectedId] = useState(initial.selectedId);
  const [tab, setTab] = useState<Tab>(initial.tab);
  const [timeMode, setTimeMode] = useState<TimeMode>(initial.timeMode);
  const [hidden, setHidden] = useState<Set<string>>(initial.hidden);
  const [share, setShare] = useState(initial.share);
  // Bumped by "Reset view" to start the panels' own state (search, sort, "show all") afresh.
  const [fresh, setFresh] = useState(0);

  useEffect(() => {
    writeHash({ periodId, custom, rate, netShared, expanded, showAll, selectedId, tab, timeMode, hidden, share });
  }, [periodId, custom, rate, netShared, expanded, showAll, selectedId, tab, timeMode, hidden, share]);

  useEffect(() => {
    // A hash typed or pasted into the address bar replaces the whole view.
    const apply = () => {
      const v = readHash();
      setPeriodId(v.periodId);
      setCustom(v.custom);
      setRate(v.rate);
      setNetShared(v.netShared);
      setExpanded(v.expanded);
      setShowAll(v.showAll);
      setSelectedId(v.selectedId);
      setTab(v.tab);
      setTimeMode(v.timeMode);
      setHidden(v.hidden);
      setShare(v.share);
    };
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, []);

  const period = custom ?? periods.find((p) => p.id === periodId) ?? periods[0];
  const view: View | null = period ? { period, netShared, rate } : null;

  const flow = useMemo(
    () => (taxonomy && view ? buildFlow(txns, taxonomy, view, { expanded, showAll }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [txns, taxonomy, period, netShared, rate, expanded, showAll],
  );

  const flowNode = flow?.nodes.find((n) => n.id === selectedId);
  const ref: NodeRef | null = useMemo(() => {
    if (!taxonomy) return null;
    if (flowNode && (flowNode.kind === 'more' || flowNode.kind === 'refund')) {
      return { id: flowNode.id, label: flowNode.label, kind: flowNode.kind, role: flowNode.role, filter: flowNode.filter, note: flowNode.note };
    }
    const r = refFromId(selectedId, taxonomy) ?? refFromId('spent', taxonomy);
    // Spent and Saved leave out members that net to money coming back in the period; the flow says which.
    if (r && flowNode && (flowNode.kind === 'spent' || flowNode.kind === 'saved')) return { ...r, filter: flowNode.filter, note: flowNode.note };
    return r && view ? refundInView(r, txns, taxonomy, view) : r;
  }, [selectedId, taxonomy, flowNode, txns, period, netShared]); // eslint-disable-line react-hooks/exhaustive-deps

  // A selection that opens as another block (a refund that no longer nets to money back, an id the data
  // lacks) becomes that block's, so its share, its highlight and clicking it again all go by one id.
  useEffect(() => {
    if (ref && ref.id !== selectedId) setSelectedId(ref.id);
  }, [ref, selectedId]);

  // The block the over-time charts break down: Spent for Total and the balance blocks.
  const root = useMemo(() => (taxonomy && ref ? seriesRoot(ref, taxonomy) : null), [ref, taxonomy]);

  // A refund stands for money coming back: its lines sum negative in their group's direction.
  const sign = ref?.kind === 'refund' || ref?.id.endsWith('|refund') ? -1 : 1;

  const points = useMemo(() => {
    if (!taxonomy || !ref) return [];
    const pts = monthly(txns, taxonomy, netShared, ref.filter);
    if (ref.kind === 'kept') return pts.map((p) => ({ ...p, selected: p.income - p.spent - p.saved }));
    if (ref.kind === 'drawn') return pts.map((p) => ({ ...p, selected: p.spent + p.saved - p.income }));
    return sign < 0 ? pts.map((p) => ({ ...p, selected: -p.selected })) : pts;
  }, [txns, taxonomy, netShared, ref, sign]);

  const lines = useMemo(() => (taxonomy && ref && view ? linesOf(ref, txns, taxonomy, view) : []), [txns, taxonomy, ref, period, netShared]); // eslint-disable-line react-hooks/exhaustive-deps

  const parts = useMemo(() => {
    if (!taxonomy || !ref || !view || !flow) return [];
    if (ref.kind === 'total') {
      // Each inflow counts the lines its own block lists; what came out of the balance stands for none.
      return inflowsOf(flow).map((x) => {
        const f = flow.nodes.find((n) => n.id === x.id)?.filter;
        return { ...x, count: f ? txns.filter((t) => inPeriod(t, view.period) && matches(t, f, taxonomy, view.netShared)).length : 0 };
      });
    }
    // A part that nets to money coming back is its own refund block: clicking it opens that block.
    const p = breakdownOf(ref, txns, taxonomy, view).map((x) => ({ ...x, value: x.value * sign, id: x.value < 0 ? `${x.id}|refund` : x.id }));
    return p.sort((a, b) => b.value - a.value);
  }, [txns, taxonomy, ref, period, netShared, flow, sign]); // eslint-disable-line react-hooks/exhaustive-deps

  const nodeValue = useMemo(() => {
    if (!ref || !flow) return 0;
    if (flowNode) return flowNode.value;
    if (ref.kind === 'kept') return Math.max(0, flow.totals.net);
    if (ref.kind === 'drawn') return Math.max(0, -flow.totals.net);
    const s = lines.reduce((sum, t) => sum + (ref.type === 'income' ? t.amount : -t.amount), 0);
    return (sign * s) / flow.totals.per;
  }, [ref, flow, flowNode, lines, sign]);

  const balance = useMemo(() => {
    if (!data || !period) return null;
    const { opening, months } = data.balances;
    // All time runs to the last booking, which can fall in the month after the last purchase.
    const upTo = period.id === 'all' ? months : months.filter((b) => b.month <= period.to.slice(0, 7));
    if (!upTo.length) return null;
    // An account with no booking yet holds its opening balance.
    const at = { ...opening, ...upTo[upTo.length - 1].byAccount };
    // Balances just before the period: the last month-end before it, else each account's opening balance.
    const before = { ...opening, ...upTo.filter((b) => b.month < period.from.slice(0, 7)).pop()?.byAccount };
    const sum = (r: Record<string, number>) => Object.values(r).reduce((s, v) => s + v, 0);
    // Spending money: what the flow's "kept" measures. The 3a account is savings, counted in the flow.
    const cash = data.accounts.filter((a) => a.role !== 'pillar3a');
    const order: Record<AccountRole, number> = { main: 0, revolut: 1, pillar3a: 2 };
    const accounts = [...data.accounts].sort((a, b) => order[a.role] - order[b.role]);
    const label = (a: Account) => (a.role === 'main' ? 'Account' : a.role === 'pillar3a' ? '3a' : a.name);
    return {
      cashLabel: cash.map(label).join(' + '),
      cash: cash.reduce((s, a) => s + (at[a.iban] ?? 0), 0),
      cashStart: cash.reduce((s, a) => s + (before[a.iban] ?? 0), 0),
      accounts: accounts.map((a) => ({ label: label(a), value: at[a.iban] ?? 0 })),
      total: sum(at),
      // The period's month-ends, starting from where it began.
      series: [sum(before), ...upTo.filter((b) => b.month >= period.from.slice(0, 7)).map((b) => sum({ ...opening, ...b.byAccount }))],
    };
  }, [data, period]);

  const uncategorized = useMemo(() => txns.filter((t) => t.category === UNCATEGORIZED).length, [txns]);

  // ── Actions ──
  const select = useCallback(
    (id: string) => {
      if (!taxonomy) return;
      const { expand, showAll: all } = revealPath(id, taxonomy);
      if (expand.length) setExpanded((s) => add(s, ...expand));
      if (all.length) setShowAll((s) => add(s, ...all));
      setSelectedId(id);
    },
    [taxonomy],
  );

  const activate = (n: FlowNode) => {
    if (n.kind === 'more') {
      if (n.parent) setShowAll((s) => add(s, n.parent!));
      return;
    }
    if (n.expandable) {
      if (!n.expanded) setExpanded((s) => add(s, n.id));
      else if (selectedId === n.id) {
        setExpanded((s) => {
          const next = new Set(s);
          next.delete(n.id);
          return next;
        });
      }
    }
    setSelectedId(n.id);
  };

  const pickPeriod = (id: string) => {
    setCustom(null);
    setPeriodId(id);
  };

  /** Back to the page as it first opens: nothing expanded, selected or searched. */
  const reset = () => {
    setPeriodId(DEFAULT_VIEW.periodId);
    setCustom(null);
    setRate(DEFAULT_VIEW.rate);
    setNetShared(DEFAULT_VIEW.netShared);
    setExpanded(new Set());
    setShowAll(new Set());
    setSelectedId(DEFAULT_VIEW.selectedId);
    setTab(DEFAULT_VIEW.tab);
    setTimeMode(DEFAULT_VIEW.timeMode);
    setHidden(new Set());
    setShare(DEFAULT_VIEW.share);
    setFresh((n) => n + 1);
    setToast('View reset to Spent · Last 12 months · Total. Your data is unchanged.');
    window.scrollTo({ top: 0 });
  };

  const toggleHidden = (id: string) =>
    setHidden((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const pickRange = (from: string, to: string) => {
    const year = from.slice(0, 4);
    if (from === `${year}-01` && to === `${year}-12` && periods.some((p) => p.id === year)) {
      pickPeriod(year);
      return;
    }
    setCustom(customPeriod(from, to));
  };

  const recategorize = async (scope: 'merchant' | 'transaction', key: string, category: string | null) => {
    if (demo) {
      setData((current) => {
        if (!current) return current;
        const name = scope === 'merchant' ? 'merchants' : 'transactions';
        const table = { ...current.overrides[name] };
        if (category) table[key] = { category };
        else delete table[key];
        return { ...current, overrides: { ...current.overrides, [name]: table } };
      });
      setToast('Demo category updated. Reload to restore the example.');
      return;
    }
    if (import.meta.env.MODE === 'demo') return;
    const r = await fetch('/api/overrides', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope, key, category }),
    });
    const body = await r.json();
    if (!r.ok) throw new Error(body.error ?? r.statusText);
    await load();
    setToast(category ? `Saved: ${scope === 'merchant' ? key : 'this line'} → ${taxonomy?.byCategory.get(category)?.name}` : 'Back to the rules');
  };

  const importFiles = async (files: FileList) => {
    if (import.meta.env.MODE === 'demo') return;
    if (importing || !files.length) return;
    setImporting(true);
    setImportErrors([]);
    setToast('');
    const { saved, errors } = await importExports([...files]);
    if (saved.length) {
      await load();
      setToast(`Added ${saved.length === 1 ? saved[0] : `${saved.length} exports`}. Overlapping lines count once.`);
    }
    setImportErrors(errors);
    setImporting(false);
  };

  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        if (!demo) setDragging(true);
      }
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      setDragging(false);
      if (demo) setToast('The demo only uses fictional transactions. Run the dashboard locally to import your own.');
      else if (e.dataTransfer?.files.length) importFiles(e.dataTransfer.files);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  });

  if (error && !data) return <div className="error">Could not load data: {error}</div>;
  if (!data) return <div className="app">Loading…</div>;

  const empty = !data.transactions.length;
  const picker = demo ? (
    <a className="pill demo-link" href="https://github.com/JLDC/easy-come-easy-go#readme" rel="noreferrer" target="_blank">Use your own data</a>
  ) : (
    <>
      <button className={empty ? 'btn primary' : 'pill'} disabled={importing} onClick={() => fileInput.current?.click()}
        title="Choose transaction exports or drop them on this page">
        {importing ? 'Importing…' : empty ? 'Choose CSV files' : 'Add CSV files'}
      </button>
      <input ref={fileInput} type="file" accept=".csv" multiple hidden onChange={(e) => {
        if (e.target.files) importFiles(e.target.files);
        e.target.value = '';
      }} />
    </>
  );
  const feedback = (
    <>
      {dragging && <div className="drop">Drop CSV exports to add them</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
      {error && <div role="alert" className="import-error">Could not refresh the dashboard. {error}</div>}
      {importErrors.length > 0 && (
        <div className="import-error" role="alert">
          <button className="link-btn" onClick={() => setImportErrors([])}>Dismiss</button>
          <b>Could not import {importErrors.length === 1 ? 'this file' : 'these files'}</b>
          {importErrors.map((message, i) => <div key={i}>{message}</div>)}
          <div>Check your CSV against the example in the README and try again.</div>
        </div>
      )}
    </>
  );

  // With no exports there is no period or flow to derive, so this comes before waiting on them.
  if (empty) {
    return (
      <div className="app onboarding">
        <div className="top">
          <h1>Easy come, easy go</h1>
        </div>
        <FirstImport files={data.files}>{picker}</FirstImport>
        {feedback}
      </div>
    );
  }
  if (!taxonomy || !view || !flow || !ref || !period) return <div className="app">Loading…</div>;

  const first = data.files.map((f) => f.from).filter(Boolean).sort()[0];
  const last = data.files.map((f) => f.to).sort().pop()!;
  const breaks = data.checks.reduce((s, c) => s + c.breaks, 0);
  const chain = chainOf(ref.id, taxonomy);
  const parent = chain[chain.length - 2];
  const explore = (id: string) => {
    const path = revealPath(id, taxonomy);
    setExpanded(new Set(path.expand));
    setShowAll(new Set(path.showAll));
    setSelectedId(id);
    if (tab === 'worth') setTab('time');
    // A previous merchant search shouldn't make the new category look empty.
    setFresh((n) => n + 1);
  };
  const tabHints = {
    flow: 'Income and spending',
    time: root ? titleOf(root) : 'Compare periods',
    worth: 'Balances and savings',
  };
  const emphasis = ref.filter && !['total', 'spent', 'saved'].includes(ref.kind) ? { role: ref.role, label: ref.label } : null;

  return (
    <div className={`app${loading ? ' loading' : ''}`}>
      <header className="top">
        <h1>Easy come, easy go</h1>
        <div className="status">
          {demo && <strong className="demo-label">Demo · Fictional Swiss household</strong>}
          <span>
            {!demo && `${data.files.length} ${data.files.length === 1 ? 'export' : 'exports'} · `}{dateLabel(first)} – {dateLabel(last)} · {data.transactions.length.toLocaleString('de-CH')} lines
          </span>
          <span className={breaks ? 'warn' : 'ok'} title="Each line's balance follows from the previous one, so no booking is missing.">
            {breaks ? `${breaks} balance gaps: an export may be missing` : 'Balances reconcile'}
          </span>
          {uncategorized > 0 && (
            <button
              className="pill attention"
              onClick={() => {
                pickPeriod('all');
                select('g:other');
              }}
            >
              {uncategorized} lines need a category
            </button>
          )}
        </div>
        <span className="spacer" />
        {picker}
        <button
          className="pill"
          onClick={cycleTheme}
          title="Colour theme"
        >
          {theme === 'system' ? 'Theme: system' : theme === 'dark' ? 'Theme: dark' : 'Theme: light'}
        </button>
      </header>
      {feedback}

      <ViewControls
        periods={periods}
        period={period}
        rate={rate}
        netShared={netShared}
        txns={txns}
        taxonomy={taxonomy}
        selectedId={ref.id}
        onPeriod={pickPeriod}
        onRate={setRate}
        onNetShared={setNetShared}
        onExplore={(id) => {
          explore(id);
          document.getElementById('charts')?.scrollIntoView({ block: 'start' });
        }}
        onReset={reset}
      />

      <Kpis totals={flow.totals} rate={rate} balance={balance} periodLabel={period.label} />

      <Timeline points={points} period={period} emphasis={emphasis} onPick={pickRange} />

      <div className="main">
        <section id="charts" className="card flow-card" aria-label="Money">
          <div className="tabs" role="tablist" aria-label="Chart">
            {TABS.map(([t, label], i) => (
              <button key={t} id={`tab-${t}`} role="tab" aria-selected={tab === t} aria-controls="chart" tabIndex={tab === t ? 0 : -1}
                onClick={() => setTab(t)}
                onKeyDown={(e) => {
                  const keys: Record<string, number> = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 };
                  if (!(e.key in keys)) return;
                  e.preventDefault();
                  const next = TABS[(keys[e.key] + TABS.length) % TABS.length][0];
                  setTab(next);
                  document.getElementById(`tab-${next}`)?.focus();
                }}>
                {label}
                <small>{tabHints[t]}</small>
              </button>
            ))}
          </div>
          <div role="tabpanel" id="chart" aria-labelledby={`tab-${tab}`}>
            {tab !== 'worth' && (
              <div className="chart-tools">
                {parent && (
                  <button className="back" onClick={() => {
                    explore(parent.id);
                    if (parent.id === 'total') setTab('flow');
                  }}>
                    Back to {parent.id === 'total' ? 'Total' : parent.label}
                  </button>
                )}
                {tab === 'flow' ? (
                  <>
                    <span>{period.label}{rate !== 'total' ? ` · ${averagedOver(rate, flow.totals.per)}` : ''} · Select a block or label to explore it.</span>
                    <button className="link-btn" disabled={!expanded.size && !showAll.size} onClick={() => explore('spent')}>
                      Collapse all
                    </button>
                  </>
                ) : (
                  <span>{TIME_MODES.find(([m]) => m === timeMode)?.[2]}</span>
                )}
              </div>
            )}
            {tab === 'flow' && (
              <div className="flow-scroll">
                <Sankey flow={flow} selectedId={ref.id} rate={rate} onActivate={activate} />
              </div>
            )}
            {tab === 'time' && root && (
              <OverTime
                root={root}
                txns={txns}
                taxonomy={taxonomy}
                netShared={netShared}
                period={period}
                rate={rate}
                mode={timeMode}
                onMode={setTimeMode}
                hidden={hidden}
                onToggle={toggleHidden}
                onShowAll={() => setHidden(new Set())}
                onPick={select}
                share={share}
                onShare={setShare}
              />
            )}
            {tab === 'worth' && (
              <Worth
                txns={txns}
                accounts={data.accounts}
                opening={data.balances.opening}
                taxonomy={taxonomy}
                period={period}
                hidden={hidden}
                onToggle={toggleHidden}
                onShowAll={() => setHidden(new Set())}
                onPick={select}
              />
            )}
          </div>
        </section>
        <Detail
          key={fresh}
          node={ref}
          chain={chain.length ? chain : [{ id: ref.id, label: ref.label }]}
          value={nodeValue}
          count={lines.length}
          parts={parts}
          history={points}
          period={period}
          totals={flow.totals}
          share={flowNode ? shareOf(flowNode, flow) : null}
          rate={rate}
          onSelect={select}
        />
      </div>

      <Transactions
        key={fresh}
        title={`${ref.label} · ${period.label}${ref.filter ? '' : ' · every line that moved money'}`}
        lines={lines}
        taxonomy={taxonomy}
        netShared={netShared}
        onRecategorize={recategorize}
      />

      <footer className="hint">
        {demo ? (
          <>
            All payments are fictional. Category edits last until you reload. Monthly budgets follow the Swiss Federal Statistical Office’s Household Budget Survey for{' '}
            <a href="https://dam-api.bfs.admin.ch/hub/api/dam/assets/36192825/master" rel="noreferrer" target="_blank">2023</a> and{' '}
            <a href="https://statistik.admin.ch/en/asset/36825325" rel="noreferrer" target="_blank">2024</a>.
          </>
        ) : (
          <>Categories come from <code>config/categories.yaml</code>. Your changes are saved in <code>data/overrides.json</code>. Amounts are in CHF, with refunds deducted from spending.</>
        )}
      </footer>
    </div>
  );
}
