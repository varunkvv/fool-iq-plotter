# Fool IQ Plotter

A Chrome extension that adds the charting Fool IQ's financials pages are missing:
click any row in a financials table and it plots, right above the table.

Works on **Income Statement, Balance Sheet, Cash Flow, Ratios, Growth,
Estimates and Valuation Multiples** — annual and quarterly views, any ticker.

## Install (about a minute)

```bash
git clone https://github.com/varunkvv/fool-iq-plotter.git
```

(Or download the zip and unzip it instead.) Then, in the `fool-iq-plotter` folder:

1. Keep the folder somewhere permanent — Chrome loads the extension from it.
2. In Chrome, go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the `fool-iq-plotter` folder.
5. Open any Fool IQ financials page — the chart card sits right above the table.

To update later: `git pull`, click the reload arrow on the extension's card at
`chrome://extensions`, and refresh the page.

## Use

- **Click a row** to add it to the chart; click again (or the × on its chip) to
  remove it. Up to 6 metrics at once.
- **Auto / Line / Bars** — in Auto, percentages, ratios, yields and valuation
  multiples draw as lines and nominal numbers as bars. Line or Bars forces
  everything one way.
- **Range shortcuts** — All / 10Y / 5Y / 3Y / 1Y trim the chart to the most
  recent years (TTM always stays). CSV and PNG exports respect the range.
- **Values / Indexed / Growth** — raw values, indexed to 100 from the first
  period, or period-over-period % change. Growth always draws as lines.
- **Cross-tab charting** — selections are saved per company, so you can pick
  Revenue on the Income Statement, switch to the Balance Sheet, add Cash, and
  chart them together. Chips from another tab carry a small IS / BS / CF tag,
  and selections survive closing the page.
- Mixing dollars and percentages (e.g. Revenue + Gross Margin) automatically
  gets a second axis. Metrics on wildly different scales are indexed
  automatically, with a note explaining why.
- **Smooth**, **Area** fill and **Log scale** toggles; **hover** the chart for
  exact values; **PNG** exports the chart image, **CSV** exports the data.
- Section headers (like "Assets") aren't plottable — clicking them does
  nothing, as it should.

## Notes

- The extension reads the numbers from the page itself; nothing is sent
  anywhere. Selections are stored locally in the extension's own storage.
- The table parser tries three strategies — ARIA roles, a native HTML table,
  then on-screen geometry — so it can keep up if Fool changes their markup.
- Not affiliated with The Motley Fool.

## License

MIT — see [LICENSE](LICENSE).
