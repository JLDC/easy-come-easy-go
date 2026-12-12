# easy-come-easy-go

A local dashboard for your own bank exports: where the money comes from, where it goes, and every line behind each number. It reads Raiffeisen account exports, and optionally a Viseca credit-card export and a Revolut statement. Amounts are in CHF.

The repository holds no financial data. You bring your own exports, and they never leave your machine:

- The server binds to `127.0.0.1` only.
- Your exports and the categories you set in the app stay in `data/`, which git ignores.
- Your rules live in `config/categories.yaml`, which git also ignores, since they name your employer, landlord and friends.

## Run it

Needs Node 22 or later.

```sh
npm install
npm run dev        # http://127.0.0.1:5180, reloads when exports or rules change
```

`npm start` builds and serves the production bundle at http://127.0.0.1:5181.

## Start with your own data

1. Run the app and drop your CSV exports on the page (see [Add exports](#add-exports)).
2. On the first run, `config/categories.yaml` starts as a copy of [`config/categories.example.yaml`](config/categories.example.yaml). The copy knows common Swiss shops, transport, insurers and the like, but nothing about you yet.
3. Run `npm run audit` to list the lines no rule matched. Add rules to your `config/categories.yaml` for your employer, your rent, the people you share costs with and your regular shops; the commented examples near the top show how. The page reloads as you save.
4. Anything left over, re-categorize in the app: click a category in the lines list.

## Add exports

In Raiffeisen e-banking, export the account's transactions as CSV, with booking details if offered. Either drop the files on the page or copy them into `data/raw/`.

- **Overlaps are fine.** A line that appears in two exports is counted once, and the copy with booking details wins.
- **Grouped payments** ("Paiement groupé") are split into their items when the export carries the details.
- **Viseca credit card.** Export the card's transactions as CSV at one.viseca.ch and add the file the same way. Each monthly Viseca debit on the bank account is replaced by the purchases and refunds of the statement it paid, but only when they add up to the debit to the cent. A debit from before the card export starts stays whole, under "Not itemized".
- **Revolut.** In the Revolut app, get the account's statement as Excel (a CSV file) and add it the same way. Revolut becomes an account beside the private one: its card payments, transfers and fees are itemized, and a top-up from the bank or card is a move between own accounts while the statement spans its day (otherwise it stays under "Not itemized"). Each fee becomes a line of its own under bank fees. Lines from before the bank exports begin are left out, so spending never shows without the income beside it. The statement has amounts in CHF only, so it cannot tell purchases abroad apart; if you use the Revolut card mainly on trips, the example rules end with a commented rule that files its unknown shops as spending abroad.
- **Pillar 3a.** The 3a account is recognised from the private account's transfers to it ("prévoyance 3a CH…"), so add the private account's exports too. Transfers into it count as savings.
- **Balance check.** The header says "Balances reconcile" when every line's balance follows from the previous one. A gap means a missing export.

## Reading the page

- **Period chips and the timeline** choose the period. Drag across months for a custom range, or click a year label.
- **The flow** runs income → Total → spent or saved → groups → categories → merchants. Click a block to break it down; click it again to collapse it. When the columns run out of room, the side you are not looking at folds away and a note says so.
- **Over time** (tab beside Flow) stacks the selected block's parts (Spent by group, a group by category, a category by merchant) four ways: the running total over the period, month by month, the twelve months to each month (a steady rise there is spending creeping up), and each year from 1 January on one calendar. Click a name above the chart to hide it (Home, say) and the chart and figures redo without it, the next part in "Everything else" coming out in its colour; click a part of the chart to open it. **CHF | %** shows each part as its share of what the parts shown sent out, so the stack always reaches 100%: in Cumulative, the share of your spending so far on each day.
- **Equity curve** (third tab) stacks what you have at each month's end, or every day: each account's balance, plus savings held elsewhere (funds, a 3a policy, a rent deposit) at what you paid in, less what came back. It is not market value. The strip below shows how far the total sits under its last high.
- **The panel** on the right shows the selected block: its share, monthly history and ranked breakdown.
- **Lines** lists the transactions behind the selection. Click a category to change it.
- **Net shared costs** (on by default) counts money others pay you for shared costs, such as a flatmate's rent share, against that cost instead of as income.
- **Per month** divides every figure by the months in the period. **Per week** divides it by the weeks in those months (365.25 / 7 a year), so a weekly figure is the monthly one divided by about 4.35.
- **Bookmarks.** The URL keeps the whole view (period, selection, expanded blocks), so a drill-down can be bookmarked.

## Categories

Rules live in `config/categories.yaml`, your own copy of [`config/categories.example.yaml`](config/categories.example.yaml): the taxonomy of groups and categories, then an ordered list of rules where the first match wins. The file's header documents every condition. Git ignores your copy; to share an improvement to the starter rules, change the example.

A change made in the app goes to `data/overrides.json`, either for every line from one merchant or for a single line. It beats the rules and survives new exports. A "set by you" badge marks those lines, and the category dialog can undo the change.

```sh
npm run audit                # totals and the lines no rule matched
npm run audit -- --all       # every merchant and the category it gets
npm run audit -- --unused    # rules that match nothing
```

## Checks

```sh
npm test           # parsers, flow math and the example rules; real-data invariants when data/raw exists
npm run typecheck
```

The tests use made-up lines only. With your exports in `data/raw/`, the real-data tests also check that balances chain with no gaps, that the flow conserves money at every block for every period, and that all-time income − spent − saved equals the growth of the account balances.
