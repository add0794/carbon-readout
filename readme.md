# Carbon Readout

A free extension that shows roughly how much carbon dioxide the web page you are looking at has used.

![badge](https://img.shields.io/badge/version-8.17.0-5ed18f)

Chrome 116+ and Firefox 140+. Safari is not supported.

---

## What you get

A small badge on every page, at the top centre until you move it:

```
● 133.3 mg CO₂e   this page · 1.50 MB   ×
```

Left to right: this page has used 133.3 milligrams of CO₂e and has downloaded 1.5 megabytes. The window's total is in the side panel.

Press ⌘⇧E (Ctrl+Shift+E on Windows), or click the toolbar icon, for the side panel:

- **This page:** a grade from A+ to F against the web, its CO₂e, size and energy, and a distance driven for scale
- **Present**, **Start audit** and **Measure caching**
- Folded away: **What this page is made of** (this site against other domains, anything worth a look, its heaviest files), **This window** (its total and the top five sites), and **Settings** (the badge and its position, embodied energy, grid intensity, browsing history)
- **Audit reports**

**For a client meeting, press Present.** It opens a full-screen page about one site, written for people who don't think in megabytes:

- **A grade** from A+ to F, from the Sustainable Web Design digital carbon ratings: "lighter than 70% of web pages".
- **Each visit** in CO₂e, and as a distance driven.
- **A year of visits:** enter monthly visits from the site's analytics for a yearly total, shown as kilometres driven, smartphones charged and trees absorbing CO₂ for a year (US EPA equivalencies).
- **What makes it heavy:** up to three causes in plain words, such as "Video and audio are 37% of every visit".
- **Since the last audit:** with two audits of the same site, the change in weight and what it saves over a year.

From the panel it shows the page you are on, live; from an audit report it shows the whole audit. Both print to PDF.

**For a site you build or run, use a site audit.** In the panel, press **Start audit** on that site, browse its pages and journeys — logged-in areas and single-page apps included, which URL-based checkers cannot reach — then **Stop audit**. The report shows each page's weight and CO₂e, its ten heaviest files, how much comes from other domains (analytics, tag managers, embeds, CDNs), images over 200 KB, JPEG/PNG files that could be AVIF or WebP, and font load, with a "what to fix first" list. It prints and downloads as CSV or JSON. The panel shows the same breakdown live for whatever page you are on.

The report also holds the site's own settings and what follows from them:

- **Budget.** Set a page-weight budget: pages over it are flagged in the report, and the badge turns amber within 20% of it and red over it on that site.
- **First and returning visits.** **Measure caching** in the panel loads a page without and then with the cache, so you see what caching saves; an audit keeps the figures for each page.
- **Before and after.** Run a second audit after a change and **Compare with** the first: page-by-page change in weight and CO₂e, averaged over the pages in both.
- **A year of visits.** Enter monthly page views for a yearly CO₂e estimate, with the range caching makes once pages are measured.
- **Where visitors are.** Set an audience mix of countries and regions; the report uses its weighted grid intensity.
- **Green hosting.** **Check green hosting** asks the Green Web Foundation about that one site; a verified green host drops data-centre running emissions, as the model specifies.

Press ⌘⇧A (Ctrl+Shift+A), or **Assessment** under Settings in the panel, for the assessment: every page you have left, averaged per visit (once you turn on browsing history in Settings; it is off by default), filterable by period, with type breakdown and recommendations. It is for your own browsing, not client work. It prints to PDF and downloads as CSV or JSON.

Nothing to click while browsing. Drag the badge anywhere, or pick a corner or edge under **Badge position** in the panel's settings; it stays there on every site, whatever the window size. The × shrinks it to a dot on that site; click the dot to bring it back.

---

## Install and share

Carbon Readout is one file, **`carbon-readout.zip`**, for Chrome (also Edge and Brave) and Firefox 140 or newer. It is not on either browser's store: each person loads it into their own browser, and to share it you send them the zip. Its `INSTALL.txt` gives these steps in plain terms.

- **Chrome, Edge, Brave:** unzip it and keep the folder somewhere it will stay. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the folder. It stays installed.
- **Firefox:** open `about:debugging` → **This Firefox** → **Load Temporary Add-on…** and choose the zip itself. Firefox removes it on restart, so load it again each time. If the badge reads `0 mg` on every page, turn on **Access your data for all websites** under **Permissions** in `about:addons`.

There are no automatic updates: for a new version, replace the folder and click reload (Chrome) or load the new zip (Firefox).

**Expected warnings.** One manifest serves both browsers, so each lists the other's settings as warnings: Chrome shows an **Errors** button with two lines about `background.scripts` and `sidebar_action`, and Firefox two about `sidePanel` and `side_panel`. The extension works normally.

Keeping it installed in Firefox would need it signed by Mozilla, which can be done without a public listing but needs an add-on ID in `browser_specific_settings` in the zip's `manifest.json`.

---

## What's in the zip

```
carbon-readout.zip
├── manifest.json         one manifest for Chrome and Firefox; the version is written here
├── panel.html            side panel
├── present.html          meeting view
├── audit.html            site audit report
├── assessment.html       assessment of your own browsing
├── src/
│   ├── model.js          the carbon maths, grades and equivalents
│   ├── background.js     counts bytes, holds sessions per window, audits
│   ├── content.js        runs in every page, draws the badge
│   ├── panel.js, present.js, audit.js, assessment.js
│   └── grids.js          grid intensity by country and region
├── INSTALL.txt           install steps for both browsers
└── PRIVACY.md            privacy policy
```

There is no build step and nothing to install: the files run as they are.

**Changing it.** Unzip it, edit the files, change `version` in `manifest.json`, and zip the folder's contents again with the files at the top of the zip (Firefox needs `manifest.json` there), for example:

```bash
cd carbon-readout && zip -r -X ../carbon-readout.zip . -x '.*'
```

Load the unzipped folder in Chrome to try each change: click reload on the extension after editing.

The project's earlier history in git also holds the build script, tests, command-line journey check and the calibration and CO2.js cross-check tools, last present in commit `a9bf282`.

---

## How much to trust the number

It is an estimate, not a measurement.

- **It counts downloaded data only.** No CPU or GPU work, and no hardware manufacturing cost unless you switch it on.
- **It reads about 40% below Website Carbon by default.** 0.089 g per MB here against 0.148 g there. Most of the gap is that this counts the electricity used to run things and leaves out what it cost to build the equipment; a switch in the panel includes it (0.137 g/MB). The rest is the grid figure: 458 gCO₂e/kWh here, Ember's 2025 world average, against the 494 (2022) Website Carbon still uses.
- **Byte counts match Chrome's own.** Across 20 public sites the extension's total was a median 100.3% of what Chrome DevTools reported for the same load, with 13 of 20 within 5% (METHODOLOGY.md, section 2).
- **Streaming and polling are under-counted.** Traffic that arrives without a stated size cannot be measured.
- **Compare, don't total.** Excellent at showing one site is ten times heavier than another; not precise enough to claim what your browsing caused.

## Privacy

Nothing leaves your browser unless you ask: the only request the extension makes of its own is **Check green hosting** in an audit report, which sends that one site's hostname to the Green Web Foundation. The badge and the session totals live in memory and session storage and are gone when the browser closes. The **browsing history** behind the assessment is off unless you turn it on in the panel's settings; you can keep full addresses or sites only, and it is deleted after 90 days unless you choose otherwise. The full policy is `PRIVACY.md`, inside the zip.

---

The method, the constants, their sources and the assumptions are set out in full in **[METHODOLOGY.md](METHODOLOGY.md)**. Version history is in **[CHANGELOG.md](CHANGELOG.md)**.

---

## Licence

Apache License 2.0 — see [LICENSE](LICENSE). Not affiliated with, or endorsed by, GreenFrame, Website Carbon or the Green Web Foundation.
