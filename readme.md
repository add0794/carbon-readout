# Carbon Readout

A Chrome extension that shows how much carbon dioxide a web page costs, and keeps a record of every page you measure so you can report on it.

**Version 8.14.0 · Chrome 116 or newer**

---

## What it does

Three parts, each doing a different job.

**A chip on every page** — top centre, no clicking:

```
● 140.8 mg CO₂e   1.5 MB   ×
```

That is this page's estimated CO₂e and the data it has downloaded. If it sits over a site's own header, the × shrinks it to a dot in the same spot; click the dot to bring it back.

**A side panel** — press ⌘⇧E, or click the toolbar icon. It shows the session total for *this window*, the tab count, your current page, and a ranked list of the sites you have visited with a `×N` marker for each repeat visit. It is also where the settings live.

**A dashboard** — a separate full-page report, opened from the panel or with ⌘⇧A. Four headline figures, a short method note, a summary, where the weight is, recommendations, and a table of every page measured. Printable to PDF.

---

## The repository

```
carbon-readout/
├── src/
│   ├── assessment.js     the dashboard page: reads the ledger, renders, polls
│   ├── background.js     the counter: bytes, sessions, the page ledger
│   ├── content.js        runs in every page: reads transfer sizes, draws the chip
│   └── panel.js          the side panel: session totals, site list, settings
├── assessment.html       the dashboard, full page, opened in its own tab
├── manifest.json         Chrome's instructions for loading the extension
├── panel.html            the side panel's markup
└── readme.md             this file
```

The four scripts live in `src/`. The two pages and the manifest sit at the top level, which is where Chrome expects to find them.

**Keep the folder exactly as it is.** The scripts must stay inside `src/` — do not flatten them into the top level, and do not move the HTML files down into `src/`. The manifest refers to each file by path, so changing the layout without changing those paths stops the extension loading.

---

## Install it

1. On this repository's page, click the green **Code** button, then **Download ZIP**. Unzip it — you get a folder called `carbon-readout` containing the files shown above.
2. In Chrome's address bar, type `chrome://extensions` and press Enter.
3. Switch **Developer mode** on, in the top right corner.
4. Click **Load unpacked**.
5. Select the `carbon-readout` folder — the one containing `manifest.json` at its top level.
6. Open any website. The chip appears within a second.

Chrome will ask once for permission to read data on websites. That permission is what lets the extension see how much a page downloads; it is the only one it needs.

**In that file dialog:** it accepts a folder, not a file. Every file is greyed out until you go up one level and highlight the folder itself, then press Select. Pick the folder that holds `manifest.json` — not `src/`, and not a folder above it.

---

## Using it

**The chip** counts as you browse. Nothing to do.

**The panel** shows what this window has cost so far, and which sites are responsible. The `×N` beside a site is how many times you have loaded a page on it.

**The Assessment section**, near the bottom of the panel, tells you how many pages and websites have been recorded so far, and has one button: **Open assessment**. It also has **Clear recorded pages**, which empties the whole record — there is no undo.

**After any change to the files**, three steps in this order:

1. `chrome://extensions` → the ↻ arrow on the card
2. Close the panel (✕) and reopen it
3. Refresh the tab you are measuring

Miss the second or third and you will see old figures and think the change did not apply.

---

## Recording pages

A page is measured while you browse it, but **written to the record when you leave it** — when you navigate away or close the tab. Its byte total is not knowable until the load has finished, so the number cannot be final while you are sitting on it.

That has one visible consequence: visit three sites and open the dashboard on the third, and it will say two. The dashboard states this on the page rather than leaving it to look like a bug.

Each page's record keeps four things:

| | Means |
|---|---|
| **Last load** | what a first-time visitor transfers |
| **Average per visit** | everything this page has ever transferred, divided by every visit |
| **Visits** | how many times you loaded it, cache hits included |
| **CO₂e per visit** | that average converted to carbon |

The two weights differ because of caching. A first visit downloads everything; a return visit downloads only what the browser did not already have. Both count, so the average reflects what visiting the page actually costs rather than the cost of the heaviest single load.

---

## The dashboard

Four figures at the top:

- **Websites assessed** — distinct hosts
- **Pages assessed** — distinct pages, with the visit count underneath
- **Average weight per visit** — across every visit, caching included
- **Average carbon per visit** — at the grid intensity you set

Below that: a two-paragraph method note, a written summary, a breakdown of where the bytes go (images, scripts, CSS, fonts, media), recommendations ranked by what the measurements support, and the page table.

Two controls sit in the toolbar. **Period** filters which pages appear — all time, or the last 7, 30 or 90 days. **Grid** is the carbon intensity of your electricity in gCO₂e per kWh; changing it re-renders every figure without touching the measurements.

The period filter chooses which *pages* appear. Visits and weights are lifetime figures per page, so a page you visited twice last month and once today carries all three visits into a seven-day window.

---

## How the number is worked out

Estimated from data transferred, not measured from a wall socket.

```
energy (kWh) = gigabytes downloaded × 0.194
CO₂e (grams) = kilowatt-hours × grid intensity
```

The 0.194 kWh/GB is the published Sustainable Web Design Model v4 figure, the sum of three parts: data centres 0.055, networks 0.059, user devices 0.080.

At the default grid intensity of 494 gCO₂e/kWh — the global average — that works out at roughly **0.096 grams of CO₂e per megabyte**.

**Two boundaries, one switch.** Add the energy that went into *manufacturing* the hardware (0.106 kWh/GB) and the intensity becomes 0.300, which raises every figure by about 35%. That is the whole difference between this number and the one Website Carbon publishes for the same page. The **Include embodied energy** switch in the panel chooses between them; it is off by default, because manufacturing cost is attached to the device existing rather than to the page you loaded.

---

## Known limits

Read these before quoting a figure.

- **Byte-based only.** No processor or graphics work in the browser, so it reads lower than a tool that instruments a device directly.
- **Cache hits transfer nothing, so they cost nothing.** This is correct in network terms, but it means a repeat visit reads cheaper than a first visit.
- **Streaming is under-counted.** Responses that arrive without a stated size cannot be measured.
- **Pages over 3,000 distinct URLs** stop deduplicating, to bound memory.
- **Chrome-internal pages** — `chrome://`, the Web Store, other extensions — are invisible.
- **The record holds up to 2,000 pages**, dropping the least recently seen beyond that.
- **This is a sample, not an inventory.** It covers pages actually loaded in this browser, not an organisation's estate.

---

## If something looks wrong

**Chrome says "Manifest file is missing or unreadable".** You selected the wrong folder. Pick the one containing `manifest.json` — not `src/`, and not a folder above it.

**Chrome loads but the chip never appears, or the panel is empty.** The paths inside `manifest.json` no longer match where the files are. It must name `src/background.js`, `src/content.js`, `src/panel.js`, `panel.html` and `assessment.html`. Check the extension card for a red **Errors** button, which names the file it could not find.

**The chip says "waiting for data…"** and never resolves. Open `chrome://extensions` → *service worker* and look for a red error. A manifest that fails to parse shows as a load error on the card itself.

**The panel is blank or shows dashes.** Close it and reopen it. The panel keeps its own page alive, so an old copy can linger after a reload.

**The dashboard counts one fewer site than you visited.** Expected: the page you are on is not recorded until you leave it.

**A page shows "not measured" instead of a weight.** Every load of it came from cache, so nothing crossed the network and there was nothing to weigh. It still counts as a visit.

**The dashboard will not open.** `assessment.html` must sit at the top level of the folder you loaded, beside `panel.html`.

---

## Credits

The method is the [Sustainable Web Design Model v4](https://sustainablewebdesign.org/estimating-digital-emissions/), published by Wholegrain Digital, Mightybytes, Footsprint, EcoPing and the Green Web Foundation. Grid intensity data is from [Ember](https://ember-climate.org/data/data-explorer/) under CC BY-SA 4.0. Energy figures are from the International Energy Agency (2022), Jens Malmodin (2023) and the International Telecommunication Union (2023).

Not affiliated with, or endorsed by, GreenFrame, Website Carbon or the Green Web Foundation.

## License

See [LICENSE](LICENSE) for terms. Not affiliated with, or endorsed by, GreenFrame, Website Carbon or the Green Web Foundation.