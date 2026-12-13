# Easy come, easy go

See where your money went, down to the transaction. Import Swiss bank CSVs, follow a payment from **Spent** to a merchant, or compare your grocery bill month by month. The dashboard runs on your computer and shows amounts in CHF.

Start with a **Raiffeisen** account or a **Revolut CHF** statement. A **Viseca** export can break a Raiffeisen card bill into individual purchases.

## Start with a coding agent

Give your agent this prompt in a terminal on the computer where you want to run the dashboard. You can also [set it up yourself](#run-it-yourself).

```text
Set up https://github.com/JLDC/easy-come-easy-go on this computer.
Use the current checkout if we're already in it. Otherwise clone the repo.
Check for Node.js 22.12 or newer, run npm ci, then start npm run dev.
Give me the local URL and tell me which CSV to choose for my bank.
I'll open the dashboard and import the files myself.

Keep the server on 127.0.0.1. Don't open the dashboard, query the API,
read data/ or config/categories.yaml, or run the audit or test suite.
Don't ask me to share bank files, screenshots or transaction details.
```

**Keep your exports out of chat.** The dashboard saves files locally, but a hosted agent can send what it reads to its provider. Git ignores `data/` and `config/categories.yaml`. That doesn't restrict an agent's access. Audit output, screenshots and bookmarked URLs can also contain personal details.

## Run it yourself

With Node.js 22.12 or newer and npm installed, run these commands in a terminal. Skip the first two if you're already in the repo.

```sh
git clone https://github.com/JLDC/easy-come-easy-go.git
cd easy-come-easy-go
npm ci
npm run dev
```

Open [127.0.0.1:5180](http://127.0.0.1:5180). Leave the terminal running while you use the app. Press **Ctrl+C** to stop it. Next time, run `npm run dev` in the same folder.

## Import your transactions

1. **Get the original CSV** for the period you want. Choose the export below that matches your account.
2. **Choose CSV files** on the first screen, or drop one or more files anywhere on the page. For later imports use **Add CSV files**. Overlapping exports are fine. The same booking counts once.
3. **Check the dates and balances** at the top. **Balances reconcile** means each running balance follows from the previous one. If you see a gap, check the dates around it and add any missing exports.
4. **Select All time** to include the latest partial month. The default **Last 12 months** usually ends with the last complete month in your data.

| Account | Which file to choose |
| --- | --- |
| Raiffeisen | Export account transactions as CSV with booking details if offered. The parser expects English column names and recognises French booking descriptions. |
| Revolut | For a CHF account, choose **Statement → Excel** in English. Use the resulting `.csv` file. Only completed transactions count. |
| Viseca | Download the transactions CSV from [one.viseca.ch](https://one.viseca.ch). Also add the Raiffeisen export covering the **payment date** of the card bill. The card file alone can't show a balance. |

The file picker checks the format before saving a copy in `data/raw/` (up to 20 MiB per file). You can also create that folder and copy CSVs directly into it. If the page stops loading after a manual copy, move the new file out and check its format.

<details>
<summary>Format errors, grouped payments and transfers</summary>

- **Missing column** usually means the wrong export or language. Raiffeisen uses semicolons and these headings. Leave the original separator, dates and decimal points intact.

  ```csv
  IBAN;Booked At;Text;Credit/Debit Amount;Balance;Valuta Date
  ```

- **Grouped payments** split when the booking details add up to the total. For overlapping Raiffeisen files the copy with more detail wins.
- **Viseca** replaces a card debit with purchases and refunds only if they match to the cent. Otherwise the debit stays under **Not itemized**. Include the full statement period as well as the payment.
- **Revolut** fees appear separately. When a Raiffeisen export is present, earlier Revolut bookings are omitted. Top-ups count as transfers between your accounts when the Revolut statement covers the date.
- **Pillar 3a** detection uses transfers marked `prévoyance 3a` in the private account. Include that account's export too. Contributions count as savings.

For a different format, give an agent the header and a few **invented** rows with the same structure. Ask it to add a parser and tests using those rows. Renaming a PDF or workbook to `.csv` won't work.

</details>

## Make the categories yours

Click **lines need a category** to find uncategorized transactions across all dates. In **Lines**, click a category, choose a new one and decide whether it applies to **Only this line** or every transaction from that merchant, including future imports. Click a category marked **set by you** to undo a change.

For recurring payments such as salary or rent, the app creates `config/categories.yaml` from the [starter rules](config/categories.example.yaml) on first load. Ask an agent for a rule using a made-up name.

```text
Read only config/categories.example.yaml. Draft a rule for outgoing
payments to "Example Homes" to count as home.rent. Show me where
to paste it in my private copy and how to check it. Use only the
example name and leave my files unchanged.
```

Under `rules:` in **your copy**, find the commented personal examples and add the rule there, replacing the example name locally.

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

| To answer a question | Try this |
| --- | --- |
| Where did my money go? | In **Flow**, open a group such as **Groceries**, then a category. The detail panel and **Lines** follow your selection. Click the selected block again to fold it. |
| Am I spending more? | With a group selected, switch to **Over time**. Compare individual months, running totals, rolling 12-month totals or calendar years. Choose **%** to compare shares. Select a legend name to hide it and **Show all** to bring the hidden parts back. |
| How much have I put aside? | **Equity curve** combines account balances with savings held elsewhere at the amount paid in less withdrawals. It doesn't track market prices. Choose month-ends or daily balances. |

Drag across the timeline for a custom period or select a year. **Per month** and **Per week** show averages for the summary and flow. **Net shared costs** applies reimbursements with an `offset` rule against the corresponding expense, such as a flatmate's share of rent.

**Reset view** returns to **Flow → Spent**, **Last 12 months** and **Total**. It clears the search, expansions and hidden series while keeping your exports and categories. Bookmark the URL to return to a particular selection later.

## Development

`npm run dev` reloads data when CSVs or rules change. `npm start` builds and serves the app at [127.0.0.1:5181](http://127.0.0.1:5181). Refresh that page after changing files on disk.

```sh
npm run typecheck
npm test
npm run build
```

A fresh checkout uses synthetic examples. With `data/raw/` present, the test suite also checks local balances and money flows. Run agent-assisted checks in a clean copy without personal files. For shared rule improvements, edit only the [starter rules](config/categories.example.yaml) and use fictitious examples in tests.
