# Easy come, easy go

Import transactions from your bank, see where the money goes, and follow any amount down to the individual payments. Compare spending month by month or track your balances and savings over time. The dashboard runs on your computer and uses CHF.

[Try the live demo](https://jldc.github.io/easy-come-easy-go/) with a fictional Swiss household, or [import your own transactions](#import-your-transactions).

[![Open the live demo showing a fictional household’s 2024 income, spending, savings and cash left in the account](docs/household-flow.svg)](https://jldc.github.io/easy-come-easy-go/)

## From one prompt to a running dashboard

Paste this into a coding agent that can run commands **on your computer**. It can host the dashboard locally and help adapt a CSV from any bank.

```text
Set up and host Easy come, easy go on this computer. Clone
https://github.com/JLDC/easy-come-easy-go.git unless we're already
in the repo. Check for Node.js 22.12 or newer. Run npm ci, then
npm run dev. Keep it running on 127.0.0.1 only. Verify the home page
responds and give me the local URL, plus how to stop and restart it.

Walk me through importing transactions. I'll choose the files myself.
If my bank's CSV doesn't load, ask for just the header and invented rows.
Use those to write and test a local converter to the README format.
Show me how to run it on a copy without overwriting my originals.

Don't read personal exports, data/, config/categories.yaml, the API,
dashboard contents or audit reports. Don't upload or commit any data.
```

**Keep your exports out of chat.** A hosted agent can send what it reads to its provider. Git ignores your exports, category changes and personal rules, but that doesn't restrict an agent's access. Screenshots, audit reports and bookmarked URLs can also contain personal details.

<details>
<summary>Run it yourself without an agent</summary>

With Node.js 22.12 or newer and npm installed, run these commands in a terminal. Skip the first two if you're already in the repo.

```sh
git clone https://github.com/JLDC/easy-come-easy-go.git
cd easy-come-easy-go
npm ci
npm run dev
```

Open [127.0.0.1:5180](http://127.0.0.1:5180). Leave the terminal running while you use the app. Press **Ctrl+C** to stop it. Next time, run `npm run dev` in the same folder.

</details>

## Import your transactions

1. **Export account transactions as CSV** from your bank for the dates you want. Include booking details and a running balance if offered.
2. **Choose CSV files** on the first screen, or drop files anywhere on the page. Use **Add CSV files** for later imports. Overlapping dates are fine. The same booking counts once.
3. **Check the dates and balances** at the top. **Balances reconcile** means each running balance follows from the previous one. If you see a gap, check for missing dates or transactions.
4. **Select All time** to include the latest partial month. **Last 12 months** usually ends with the last complete month in your data.

### If your bank uses different columns

Try the original CSV first. If the dashboard doesn't recognise it, make a copy with these columns or use the prompt above to build a converter.

```csv
date,description,amount,balance
2024-04-01,Pay,3000.00,3500.00
2024-04-02,Market,-42.50,3457.50
```

- Use `YYYY-MM-DD` dates and signed CHF amounts. Spending is negative. `balance` is the account balance **after** each transaction.
- For multiple accounts, add an `account` column and use a consistent name per account across files. An optional `currency` column must contain `CHF`.
- Use commas or semicolons between fields and a decimal point in amounts. Quote descriptions that contain the separator.
- If your export lacks balances, use a known opening balance and add the signed amounts in booking order. Check the closing balance against your statement.

The picker checks the format before saving a copy in `data/raw/` (up to 20 MiB per file). You can also create that folder and copy CSVs directly into it. If a manual copy stops the page loading, move the new file out and check its format.

## Make the categories yours

If you see a count of transactions that need a category, select it to review them across all dates. In **Lines**, click a category, choose a new one and decide whether it applies to **Only this line** or every transaction from that merchant, including future imports. Click a category marked **set by you** to undo a change.

For recurring payments such as salary or rent, edit `config/categories.yaml`. The app creates it from the [starter rules](config/categories.example.yaml) on first load. Find the commented examples under `rules:` and add a rule like this using the name from your own statement.

```yaml
  - when: { counterparty: 'Example Homes', direction: out }
    category: home.rent
```

The first matching rule wins. A merchant change in the app overrides the rules, and a single-line change overrides both. These changes live in `data/overrides.json` and survive new imports.

Check the result in your own terminal. The reports can include account identifiers, merchant names and amounts.

```sh
npm run audit              # category totals and uncategorized merchants
npm run audit -- --all     # every merchant and its category
npm run audit -- --unused  # rules that matched nothing
```

## Explore the dashboard

Use **Explore a category** to jump directly to one category and see its transactions. **Back to** takes you up a level without changing the period. **Collapse all** closes the flow breakdowns.

| To answer a question | Try this |
| --- | --- |
| Where did my money go? | In **Flow**, open a group such as **Groceries**, then a category. The detail panel and **Lines** follow your selection. Click the selected block again to fold it. |
| Am I spending more? | With a group selected, switch to **Over time**. Compare individual months, running totals, rolling 12-month totals or calendar years. Choose **%** to compare shares. Select a legend name to hide it and **Show all** to bring the hidden parts back. |
| How much have I put aside? | **Equity curve** combines account balances with savings held elsewhere at the amount paid in less withdrawals. It doesn't track market prices. Choose month-ends or daily balances. |

Drag across the timeline for a custom period or select a year. **Per month** and **Per week** show averages for the summary and flow. **Net shared costs** applies reimbursements with an `offset` rule against the corresponding expense, such as a flatmate's share of rent.

**Reset view** returns to **Flow → Spent**, **Last 12 months** and **Total**. It clears the search, expansions and hidden series while keeping your exports and categories. Bookmark the URL to return to a particular selection later.

## Try the demo

[Open the live demo](https://jldc.github.io/easy-come-easy-go/) to explore 810 invented transactions for a fictional Swiss household. Try **Explore a category → Supermarkets**, then **Over time → Month by month**. You can change categories until you reload the page. The demo has no file imports.

To run the demo offline, use `npm ci` and `npm run build:demo` in the repo, then open `dist-demo/index.html` in a browser. This file works on its own, without a server.

The monthly budgets use the Swiss Federal Statistical Office’s Household Budget Survey for [2023](https://dam-api.bfs.admin.ch/hub/api/dam/assets/36192825/master) and [2024](https://statistik.admin.ch/en/asset/36825325). Regular income represents disposable income after compulsory deductions. Occasional income is separate. Savings include both investments and cash left in the account. All names, dates, opening balances and individual amounts are fictional.

## Development

`npm run dev` reloads data when CSVs or rules change. `npm start` builds and serves the app at [127.0.0.1:5181](http://127.0.0.1:5181). Refresh that page after changing files on disk.

To publish the fictional demo from a fork, choose **GitHub Actions** in **Settings → Pages**, then run the [Household demo workflow](.github/workflows/pages.yml) on `main`. It publishes only `dist-demo/`. Keep the personal dashboard on `127.0.0.1`.

```sh
npm run typecheck
npm test
npm run build
```

A fresh checkout uses synthetic examples. With `data/raw/` present, the test suite also checks local balances and money flows. Run agent-assisted checks in a clean copy without personal files. For shared rule improvements, edit only the [starter rules](config/categories.example.yaml) and use fictitious examples in tests.
