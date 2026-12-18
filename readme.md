# Carbon Readout

A free extension that shows roughly how much carbon dioxide the web page you are looking at has used.

![badge](https://img.shields.io/badge/version-8.22.0-5ed18f)

Chrome 116+ and Firefox 140+. Safari is not supported.

---

## What you get

A small badge on every page, at the bottom right until you move it:

```
● D  133.3 mg CO₂e   1.50 MB   ×
```

Left to right: this page's grade from A+ to F, the 133.3 milligrams of CO₂e it has used, and the 1.5 megabytes it has downloaded. The dot and grade are green for A+ to B, amber for C and D, and red for E and F; on a site with a budget, they show the budget instead. The window's total is in the side panel.

Click the badge, press ⌘⇧E (Ctrl+Shift+E on Windows), or click the toolbar icon, for the side panel. In Firefox, which opens its sidebar only from the extension's own controls, clicking the badge shows the shortcut instead. The side panel has:

- **This page:** a grade from A+ to F and what it means ("heavier than half of web pages"), its CO₂e in the grade's colour, its size, and each page view as a distance driven; the energy is in the hover text
- **Present**, **Start audit** and **Measure caching**
- Folded away: **What this page is made of** (this site against other domains, the three largest other domains, anything worth a look, its heaviest files with where each comes from), **This window** (its total and how many tabs are open, the top five sites with their visits, and **Reset**), and **Settings**, in three groups: **Badge** (where it sits, or Hidden), **Calculation** (where you are, by country or region, and whether to count making devices and networks too) and **Your browsing history**
- **Audit reports** and **Your browsing** buttons, with how many pages Your browsing holds

**For a client meeting, press Present.** It opens a full-screen page about one site, written for people who don't think in megabytes:

- **A grade** from A+ to F, from the Sustainable Web Design digital carbon ratings: "lighter than 70% of web pages".
- **Each page view** in CO₂e, and as a distance driven, at the weight of a first visit.
- **A year of page views:** enter monthly page views from the site's analytics for a yearly total that updates as you type, shown as kilometres driven, smartphones charged and trees absorbing CO₂ for a year (US EPA equivalencies).
- **What makes it heavy:** up to three causes in plain words, such as "Video and audio are 37% of every page view".
- **Since the last audit:** with two audits of the same site, the change in weight and what it saves over a year.

From the panel it shows the page you are on, live; from an audit report it shows the whole audit. Either prints to PDF with the browser's Print (⌘P or Ctrl+P).

**For a site you build or run, use a site audit.** In the panel, press **Start audit** on that site, browse its pages and journeys — logged-in areas and single-page apps included, which URL-based checkers cannot reach — then **Stop audit**. Starting an audit clears the browser's saved files and reloads the page, so the first page is measured as a true first visit; the pages after it are measured as a visitor clicking through, reusing files saved earlier in the audit. The audit is named after the site and the day; **Rename** in the report changes it, for example to "before redesign". The report shows each page's weight and CO₂e, its ten heaviest files, how much comes from other domains (analytics, tag managers, embeds, CDNs), images over 200 KB, JPEG/PNG files that could be AVIF or WebP, and font load, with the site's grade and a "what to fix first" list near the top; this site's settings fold away at the bottom. It prints and downloads as CSV or JSON. The panel shows the same breakdown live for whatever page you are on.

The report also holds the site's own settings and what follows from them:

- **Budget.** Set a page-weight budget: pages over it are flagged in the report, and the badge turns amber within 20% of it and red over it on that site.
- **First and returning visits.** **Measure caching** in the panel loads a page without and then with the cache, so you see what caching saves; an audit keeps the figures for each page.
- **Before and after.** Run a second audit after a change and tick **Compare with** under the audit's name, which names the other audit of that site for you: page-by-page change in weight and CO₂e, averaged over the pages in both.
- **A year of page views.** Enter monthly page views (under **This site's settings**) for a yearly CO₂e estimate, as kilometres driven, with the range caching makes once pages are measured.
- **Where visitors are.** Set an audience mix of countries and regions; the report uses its weighted grid intensity.
- **Green hosting.** **Check green hosting** asks the Green Web Foundation about that one site; a verified green host drops data-centre running emissions, as the model specifies.

Press ⌘⇧A (Ctrl+Shift+A), or **Your browsing** at the foot of the panel, for the page about your own browsing (once you turn on browsing history; it is off by default): the total for a period, as CO₂e, km driven and phone charges; your average page as downloaded (files your browser reused from its cache are not downloaded, so this is lighter than the first-visit weight audits use); what the pages are made of; and where it comes from, one row per site, largest share first, with each site's pages folded inside. **Clear history** is at the bottom of this page. Choose the period and where you are at the top. It is for your own browsing, not client work. It prints to PDF and downloads as CSV or JSON.

Drag the badge anywhere, or pick a corner or edge under **Badge** in the panel's settings; it stays there on every site, whatever the window size. The × shrinks it to a dot on that site; click the dot to bring it back.

---

## Install and share

The extension is the **`carbon-readout/`** folder, for Chrome (also Edge and Brave) and Firefox 140 or newer. It is not on either browser's store: people get it from this GitHub page with **Code → Download ZIP** (or by cloning the project), then load the folder into their browser.

- **Chrome, Edge, Brave:** unzip the download and keep it somewhere it will stay. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the **`carbon-readout`** folder inside it. It stays installed.
- **Firefox:** open `about:debugging` → **This Firefox** → **Load Temporary Add-on…** and choose **`carbon-readout/manifest.json`**. Firefox removes it on restart, so load it again each time. If the badge reads `0 mg` on every page, turn on **Access your data for all websites** under **Permissions** in `about:addons`.

Either way, choose the `carbon-readout` folder itself, not the project folder around it: that is where `manifest.json` is.

There are no automatic updates: for a new version, download again, replace the folder and click reload (Chrome) or load it again (Firefox).

**Expected warnings.** One manifest serves both browsers, so each lists the other's settings as warnings: Chrome shows an **Errors** button with two lines about `background.scripts` and `sidebar_action`, and Firefox two about `sidePanel` and `side_panel`. The extension works normally.

Keeping it installed in Firefox would need it signed by Mozilla, which can be done without a public listing but needs an add-on ID in `browser_specific_settings` in `carbon-readout/manifest.json`.

---

## What's in the folder

```
carbon-readout/
├── manifest.json         one manifest for Chrome and Firefox; the version is written here
├── panel.html            side panel
├── present.html          meeting view
├── audit.html            site audit report
├── assessment.html       Your browsing: the page about your own browsing
├── src/
│   ├── model.js          the carbon maths, grades and equivalents
│   ├── background.js     counts bytes, holds sessions per window, audits
│   ├── content.js        runs in every page, draws the badge
│   ├── panel.js, present.js, audit.js, assessment.js
│   └── grids.js          grid intensity by country and region
└── test/
    └── model.test.js     unit tests for model.js; the browser never runs them
```

There is no build step and nothing to install: the files run as they are.

**Changing it.** Edit the files in `carbon-readout/` and change `version` in `manifest.json`. With the folder loaded in Chrome, click reload on the extension to try each change.

**Checking a change.** The unit tests check the carbon maths, grades, equivalents, audits and history rules. From the project folder, with Node 18 or newer and nothing to install:

```bash
node --test carbon-readout/test/
```

The project's earlier history in git also holds the build script, the real-browser tests, command-line journey check and the calibration and CO2.js cross-check tools, last present in commit `a9bf282`.

---

## How much to trust the number

It is an estimate, not a measurement.

- **It counts downloaded data only.** No CPU or GPU work, and no hardware manufacturing cost unless you switch it on.
- **It reads about 40% below Website Carbon by default.** 0.089 g per MB here against 0.148 g there. Most of the gap is that this counts the electricity used to run things and leaves out what it cost to build the equipment; a switch in the panel includes it (0.137 g/MB). The rest is the grid figure: 458 gCO₂e/kWh here, Ember's 2025 world average, against the 494 (2022) Website Carbon still uses.
- **Byte counts match Chrome's own.** Across 20 public sites the extension's total was a median 100.3% of what Chrome DevTools reported for the same load, with 13 of 20 within 5% (METHODOLOGY.md, section 2).
- **Streaming and polling are under-counted.** Traffic that arrives without a stated size cannot be measured.
- **Compare, don't total.** Excellent at showing one site is ten times heavier than another; not precise enough to claim what your browsing caused.

## Privacy

_Last updated: 17 December 2026_

Carbon Readout estimates the carbon footprint of the pages you load from the amount of data they transfer. This is what it reads, what it keeps, and where that goes.

- Everything stays in your browser. Carbon Readout sends nothing to the developer, and makes one kind of network request of its own, only when you ask: **Check green hosting** in an audit report sends that one site's hostname to the Green Web Foundation.
- It does not sell, share or transfer data, and it shows no ads.
- The browsing history behind the Your browsing page is **off unless you turn it on** in Settings, and you choose how much it keeps and for how long.

### What the extension reads

To measure a page, Carbon Readout reads, for each tab:

- the address of the page and of the files it loads (images, scripts, styles, fonts and so on);
- the size of each file as it crosses the network, and whether it came from the cache.

It does not read page content, form fields, passwords, cookies or anything you type.

### What it keeps, and where

**While you browse (always).** Per-tab and per-window totals — bytes, page views, and which sites they came from — so the badge and the side panel can show figures. These are held in the browser's session storage and are cleared when the browser closes.

**Browsing history (only if you turn it on).** When you leave a page, the extension records:

- its address, such as `bbc.com/news` and `bbc.com/sport` (**Every page**), or just the site, `bbc.com` (**Sites only**);
- how much it transferred, by file type;
- how many times you visited, and on which days.

This history is stored in the browser's local extension storage, on your device only. It is deleted automatically after the period you choose in the side panel (90 days by default; 30 days, 1 year or never are the other options). Switching to Sites only merges existing pages into their sites and deletes the pages.

**Site audits (only when you start one).** When you press **Start audit** in the side panel, the extension records the pages of that one site you visit until you press **Stop audit**: each page's address, its size, and its heaviest files with their addresses and sizes. Starting an audit clears the browser's saved files (its cache, for every site, not cookies, logins or history) so the audit measures first visits. Audits are stored locally, ignore the browsing-history setting because starting one is an explicit choice, and are kept until you delete them in the audit report.

**Site settings (only for sites you audit or present).** A page-weight budget, monthly page views, where visitors are, and the green-hosting result, entered in the audit report (monthly page views also in the meeting view). Stored locally until you press **Clear this site's settings** in an audit report of that site, or remove the extension. Deleting an audit does not clear them.

**First and returning visit.** **Measure caching** in the side panel reloads the current page twice, once without the cache. The result is kept with the tab, and with the running audit if there is one; the two loads are not added to your browsing history.

**Settings.** Where you are (or your own grid figure), whether to count making devices and networks too, history choices, and where the badge sits or whether it is hidden, stored locally.

### Your controls

In the side panel (⌘⇧E or Ctrl+Shift+E), under **Settings → Your browsing history**:

- **Keep:** Off (the default); **Every page**, which keeps each page you visit (`bbc.com/news` and `bbc.com/sport` separately); or **Sites only**, which keeps one total per site (`bbc.com`) but not which pages.
- **Delete history after:** 30 days, 90 days (the default), 1 year, or never. Shown once browsing history is on.

On the **Your browsing** page (⌘⇧A, or **Your browsing** at the foot of the panel), **Clear history** deletes the browsing history immediately.

Under **This window**, **Reset** clears this window's totals.

Elsewhere:

- **Start audit / Stop audit,** at the top of the panel, records one site's pages. **Delete this audit**, under **This site's settings** at the bottom of the audit report, removes an audit.
- **Clear this site's settings,** in an audit report, removes that site's budget, page views, visitor mix and green-hosting result.

Removing the extension deletes everything it stored.

### The green-hosting check

When you press **Check green hosting** in an audit report, the extension asks the Green Web Foundation's public API (`api.thegreenwebfoundation.org`) whether that site's host runs on renewable energy. The request contains the site's hostname, such as `shop.example.com`, and nothing else: no page address, no cookies, no identifier. Your browser's IP address is visible to the Green Web Foundation, as with any web request; their privacy policy is at <https://www.thegreenwebfoundation.org/privacy-statement/>. In Firefox you are asked for permission the first time. Nothing is sent unless you press the button.

### Exports

The Your browsing page and the audit report can download your figures as CSV or JSON. Those files are created on your device at your request; what happens to them afterwards is up to you.

### Permissions, and why

| Permission | Why |
|---|---|
| Access to all websites | To measure the data every page transfers and show the badge on it |
| `webRequest` | To read the size of files the page itself cannot report |
| `storage`, `unlimitedStorage` | To keep totals, settings and the optional history on your device |
| `sidePanel` (Chrome) / sidebar (Firefox) | To show the panel |
| `browsingData` | To clear the browser's saved files when an audit starts, so it measures first visits. Only the cache; never cookies, logins or history |

### Changes and contact

Changes to this policy are made in this section, with a new date at its top. Questions: open an issue at <https://github.com/add0794/carbon-readout/issues>.

---

The method, the constants, their sources and the assumptions are set out in full in **[METHODOLOGY.md](METHODOLOGY.md)**.

What changed in each version is described in the project's [pull requests](https://github.com/add0794/carbon-readout/pulls?q=is%3Apr). Earlier versions are tagged: `v8.14.0`, `v8.17.0` to `v8.21.0`.

---

## Licence

Apache License 2.0 — see [LICENSE](LICENSE). Not affiliated with, or endorsed by, GreenFrame, Website Carbon or the Green Web Foundation.
