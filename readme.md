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

## Giving it to someone

Carbon Readout is not on the Chrome Web Store or Mozilla's add-on store: each person loads it into their own browser. To make the files to send:

```bash
sh source/build.sh zip
```

This writes `carbon-readout-chrome.zip` and `carbon-readout-firefox.zip` at the top of the project, replacing the previous pair. Each holds the extension, `INSTALL.txt` with the steps below in plain terms, and `PRIVACY.md`. Send the one for their browser:

- **Chrome, Edge, Brave:** they unzip it, keep the folder somewhere it will stay, and choose **Load unpacked** in `chrome://extensions` with **Developer mode** on. It stays installed.
- **Firefox:** they choose **Load Temporary Add-on…** in `about:debugging` and pick the zip itself. Firefox removes it on restart, so they load it again each time.

There are no automatic updates: send the new zip, and they replace the folder and click reload (Chrome) or load the new zip (Firefox).

Keeping it installed in Firefox would need it signed by Mozilla, which can be done without a public listing but needs an add-on ID in `source/manifest.firefox.json`.

---

## Install — Chrome

You will need Chrome 116 or newer. These steps build from the code; someone with a zip follows its `INSTALL.txt`.

1. `sh source/build.sh chrome` — builds `source/dist/chrome/`, with `manifest.chrome.json` copied in as `manifest.json`
2. Open `chrome://extensions` and switch on **Developer mode**
3. Click **Load unpacked** and choose the **`source/dist/chrome`** folder
4. Open any site. The badge appears within a second

`source/dist/chrome/` is a copy, so rebuild after any change and click the reload icon on the extension's card. `sh source/build.sh chrome --watch` rebuilds automatically on every save until you press Ctrl+C; you still click reload.

Chrome asks once for permission to read data on websites. That permission is what lets it measure how much a page downloads.

The dialog accepts a folder, not a file — every file is greyed out until you go up a level and highlight the folder itself.

---

## Install — Firefox

You will need Firefox 140 or newer. These steps build from the code; someone with a zip follows its `INSTALL.txt`.

1. `sh source/build.sh firefox` — builds `source/dist/firefox/`, with `manifest.firefox.json` copied in as `manifest.json`
2. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on…**
3. Select `source/dist/firefox/manifest.json`

`source/dist/firefox/` is a copy, so rebuild after any change and click **Reload** in `about:debugging`. `sh source/build.sh firefox --watch` rebuilds automatically on every save until you press Ctrl+C.

The panel opens on the **left** in Firefox.

If the badge reads `0 mg` on every page, Firefox has not granted access to websites: **`about:addons` → Carbon Readout → Permissions → enable "Access your data for all websites"**.

Two limits: a temporary add-on disappears when Firefox restarts, and the panel opens in the active window only.

---

## The repository

```
carbon-readout/
├── readme.md
├── LICENSE                   Apache 2.0
├── CHANGELOG.md
├── METHODOLOGY.md            how the number is calculated
├── carbon-readout-chrome.zip     ready to send (made by the build, not kept in git)
├── carbon-readout-firefox.zip
└── source/
    ├── src/
    │   ├── model.js          the carbon maths, grades and equivalents
    │   ├── background.js     counts bytes, holds sessions per window, audits
    │   ├── content.js        runs in every page, draws the badge
    │   ├── panel.js          side panel
    │   ├── present.js        meeting view
    │   ├── audit.js          site audit report
    │   ├── assessment.js     assessment of your own browsing
    │   └── grids.js          grid intensity by country and region
    ├── panel.html, present.html, audit.html, assessment.html
    ├── VERSION               the version number: the one place to change it
    ├── manifest.chrome.json, manifest.firefox.json
    ├── build.sh              zip packs both browsers; chrome|firefox builds one into dist/
    ├── PRIVACY.md            privacy policy (shipped in each zip)
    ├── test/model.test.js    unit tests
    ├── tools/
    │   ├── journey.js        command line: load a journey in headless Chrome, check a budget
    │   ├── e2e.js            loads the built extension in headless Chrome and tests it
    │   ├── e2e-firefox.js    the same checks in headless Firefox
    │   ├── site.js           the local test site both use
    │   ├── calibrate.js      compares the extension's byte counts with Chrome DevTools
    │   ├── crosscheck.js     compares the carbon maths with CO2.js
    │   ├── install/          the INSTALL.txt put in each zip, one per browser
    │   └── cdp.js            shared: drives Chrome over the DevTools protocol
    └── dist/                 unpacked builds (generated, not kept in git)
```

Commands below run from the top of the project.

### Checks and the command line

All need Node 18+ and Google Chrome, except the Firefox test (or Chromium; set `CHROME=/path/to/chrome` if it is elsewhere). Nothing to install.

```bash
node --test source/test/
```

```bash
sh source/build.sh chrome && node source/tools/e2e.js
```

Set `EXTENSION_DIR` to test another copy, such as an unzipped Chrome zip before sending it.

The same checks in Firefox 140+, which it drives over its built-in WebDriver BiDi (`FIREFOX=/path/to/firefox` if it is elsewhere; Node 22+ needs no flag):

```bash
sh source/build.sh firefox && node --experimental-websocket source/tools/e2e-firefox.js
```

```bash
node source/tools/journey.js --budget 1000 --returning https://example.com/ https://example.com/about
```

```bash
sh source/build.sh chrome && node source/tools/calibrate.js
```

`journey.js` is for a deploy pipeline: it loads the pages in order in one tab, as a visitor would, and exits with 1 if any page is over budget. It takes `--journey file.json` (name, pages, budgetKB, grid, embodied, green) and `--json`. `crosscheck.js` needs a copy of CO2.js (`npm pack @tgwf/co2`); its usage is at the top of the file.

Both browsers require the file to be named exactly `manifest.json` at the root of the folder you load, so each build copies its manifest into `source/dist/<browser>/` under that name, stamping in the version from `source/VERSION`. For a new version, change that file and rebuild. `source/dist/` is generated: never edit it. There is no bundler and nothing to install.

---

## How much to trust the number

It is an estimate, not a measurement.

- **It counts downloaded data only.** No CPU or GPU work, and no hardware manufacturing cost unless you switch it on.
- **It reads about 40% below Website Carbon by default.** 0.089 g per MB here against 0.148 g there. Most of the gap is that this counts the electricity used to run things and leaves out what it cost to build the equipment; a switch in the panel includes it (0.137 g/MB). The rest is the grid figure: 458 gCO₂e/kWh here, Ember's 2025 world average, against the 494 (2022) Website Carbon still uses.
- **Byte counts match Chrome's own.** Across 20 public sites the extension's total was a median 100.3% of what Chrome DevTools reported for the same load, with 13 of 20 within 5% (METHODOLOGY.md, section 2). `source/tools/calibrate.js` repeats the check.
- **Streaming and polling are under-counted.** Traffic that arrives without a stated size cannot be measured.
- **Compare, don't total.** Excellent at showing one site is ten times heavier than another; not precise enough to claim what your browsing caused.

## Privacy

Nothing leaves your browser unless you ask: the only request the extension makes of its own is **Check green hosting** in an audit report, which sends that one site's hostname to the Green Web Foundation. The badge and the session totals live in memory and session storage and are gone when the browser closes. The **browsing history** behind the assessment is off unless you turn it on in the panel's settings; you can keep full addresses or sites only, and it is deleted after 90 days unless you choose otherwise. The full policy is in **[PRIVACY.md](source/PRIVACY.md)**.

---

The method, the constants, their sources and the assumptions are set out in full in **[METHODOLOGY.md](METHODOLOGY.md)**. Version history is in **[CHANGELOG.md](CHANGELOG.md)**.

---

## Licence

Apache License 2.0 — see [LICENSE](LICENSE). Not affiliated with, or endorsed by, GreenFrame, Website Carbon or the Green Web Foundation.
