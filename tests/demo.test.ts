import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { App } from '../src/App.tsx';
import { household } from '../src/demo/household.ts';
import { buildFlow, periodsFor } from '../src/lib/aggregate.ts';
import { buildTaxonomy, categorize } from '../src/lib/categorize.ts';

describe('fictional household', () => {
  const { taxonomy } = parse(readFileSync('config/categories.example.yaml', 'utf8'));
  const data = household(taxonomy);
  const tax = buildTaxonomy(taxonomy);
  const txns = categorize(data.transactions, data.accounts, data.config.rules, tax, data.overrides);

  it('opens the dashboard when browser storage is blocked', () => {
    vi.stubGlobal('location', { hash: '#v=time' });
    vi.stubGlobal('localStorage', {
      getItem() { throw new DOMException('Storage blocked', 'SecurityError'); },
    });
    try {
      const html = renderToStaticMarkup(createElement(App, { demo: data }));
      expect(html).toContain('Theme: system');
      expect(html).toContain('Rolling 12 months');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reconciles every booking and reproduces the same example without local files', () => {
    expect(data).toEqual(household(taxonomy));
    expect(data.checks).toEqual([{ account: 'Household', rows: txns.length, breaks: 0 }]);
    expect(data.balances.months).toHaveLength(24);
    expect(txns.every((t) => t.via === 'rule')).toBe(true);
    expect(new Set(txns.map((t) => t.id)).size).toBe(txns.length);
  });

  it.each([
    ['2023', 7186, 1449, 638, 1736],
    ['2024', 7209, 1546, 654, 1578],
  ] as const)('matches the %s survey averages within rounding', (year, disposable, home, food, savings) => {
    const period = periodsFor(txns).find((p) => p.id === year)!;
    const flow = buildFlow(txns, tax, { period, rate: 'month', netShared: true }, { expanded: new Set(), showAll: new Set() });
    const regular = txns.filter((t) => t.date.startsWith(year) && ['income.salary', 'income.side'].includes(t.category));
    expect(regular.reduce((sum, t) => sum + t.amount, 0) / 12).toBeCloseTo(disposable, 2);
    expect(flow.nodes.find((n) => n.id === 'g:home')?.value).toBeCloseTo(home, 2);
    expect(flow.nodes.find((n) => n.id === 'g:groceries')?.value).toBeCloseTo(food, 2);
    expect(flow.totals.saved + flow.totals.net).toBeCloseTo(savings, 2);
  });
});
