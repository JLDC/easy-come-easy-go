import type { ReactNode } from 'react';
import type { DataPayload } from '../lib/types.ts';

export function FirstImport({ files, children }: { files: DataPayload['files']; children: ReactNode }) {
  // With no account transactions, only a card export can have rows.
  const hasCard = files.some((file) => file.rows > 0);
  return (
    <main className="card first-import">
      <div>
        <h2>{hasCard ? 'Add the account that paid your card bill' : 'Import your transactions'}</h2>
        <p>
          {hasCard
            ? 'Your card export is saved. Add an account CSV covering the payment date to match the purchases to your bill.'
            : 'Choose a CSV from your bank to see where your money goes. You can add several files at once, even if the dates overlap.'}
        </p>
        {files.length > 0 && !hasCard && <p>No completed transactions found. Try exporting a longer period.</p>}
        <div className="import-action">{children} or drop files anywhere on this page</div>
        <p className="import-path">This dashboard saves a local copy in <code>data/raw/</code>.</p>
      </div>
      <svg viewBox="0 0 280 156" aria-hidden="true" className="import-flow">
        <path fill="var(--income)" opacity=".32" d="M10 30H71V126H10Z" />
        <path fill="var(--expense)" opacity=".32" d="M80 30C123 30 126 8 169 8V64C126 64 123 86 80 86Z" />
        <path fill="var(--savings)" opacity=".32" d="M80 86C123 86 126 87 169 87V113C126 113 123 112 80 112Z" />
        <path fill="var(--balance)" opacity=".32" d="M80 112C123 112 126 134 169 134V148C126 148 123 126 80 126Z" />
        <rect fill="var(--income)" x="1" y="30" width="9" height="96" rx="2" />
        <rect fill="var(--balance)" x="71" y="30" width="9" height="96" rx="2" />
        <rect fill="var(--expense)" x="169" y="8" width="9" height="56" rx="2" />
        <rect fill="var(--savings)" x="169" y="87" width="9" height="26" rx="2" />
        <rect fill="var(--balance)" x="169" y="134" width="9" height="14" rx="2" />
        <g fill="var(--ink-2)" fontSize="13" fontWeight="500">
          <text x="0" y="20">Income</text>
          <text x="188" y="40">Spent</text>
          <text x="188" y="104">Saved</text>
          <text x="188" y="145">Kept</text>
        </g>
      </svg>
      <details>
        <summary>CSV example and supported columns</summary>
        <p>Try the original export first. If the column names differ, format a copy like this.</p>
        <pre>{'date,description,amount,balance\n2024-04-01,Pay,3000.00,3500.00\n2024-04-02,Market,-42.50,3457.50'}</pre>
        <p>Use CHF, with a minus sign for spending and the balance after each transaction. Add an <code>account</code> column if you use more than one account. Commas and semicolons both work.</p>
      </details>
    </main>
  );
}
