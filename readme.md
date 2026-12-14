# Carbon Readout

A free extension that shows roughly how much carbon dioxide the web page you are looking at has used.

![badge](https://img.shields.io/badge/version-8.17.0-5ed18f)

Chrome 116+ and Firefox 140+. Safari is not supported.

---

## What you get

A small badge at the top centre of every page:

```
● 133.3 mg CO₂e   this page · 1.50 MB   ×
```

Left to right: this page has used 133.3 milligrams of CO₂e and has downloaded 1.5 megabytes. The window's total is in the side panel.

Press ⌘⇧E (Ctrl+Shift+E on Windows), or click the toolbar icon, for the side panel:

- **Session total** for this window, with the time it started
- **Open tabs** in this window
- **This page** — its CO₂e, this site's session total, visit count, size and energy
- **By site** — every site ranked, with `×3`-style markers for repeat visits and a `now` tag on the current one
- **Settings** — show or hide the badge, include embodied energy, grid intensity, reset

**For a site you build or run, use a site audit.** In the panel, press **Start audit** on that site, browse its pages and journeys — logged-in areas and single-page apps included, which URL-based checkers cannot reach — then **Stop audit**. The report shows each page's weight and CO₂e, its ten heaviest files, how much comes from other domains (analytics, tag managers, embeds, CDNs), images over 200 KB, JPEG/PNG files that could be AVIF or WebP, and font load, with a "what to fix first" list. It prints and downloads as CSV or JSON. The panel's **This page** section shows the same breakdown live for whatever page you are on.

Press ⌘⇧A (Ctrl+Shift+A), or **Open assessment** in the panel, for the assessment: every page you have left, averaged per visit (once you turn on page history — the panel asks the first time you open it), filterable by period, with type breakdown and recommendations. It prints to PDF and downloads as CSV or JSON.

Nothing to click while browsing. If the badge covers a site's own header, the × shrinks it to a dot; click the dot to bring it back.

---

## Install — Chrome

You will need Chrome 116 or newer.

1. `sh build.sh chrome` — builds `dist/chrome/`, with `manifest.chrome.json` copied in as `manifest.json`
2. Open `chrome://extensions` and switch on **Developer mode**
3. Click **Load unpacked** and choose the **`dist/chrome`** folder
4. Open any site. The badge appears within a second

`dist/chrome/` is a copy, so rebuild after any change and click the reload icon on the extension's card. `sh build.sh chrome --watch` rebuilds automatically on every save until you press Ctrl+C; you still click reload.

Chrome asks once for permission to read data on websites. That permission is what lets it measure how much a page downloads.

The dialog accepts a folder, not a file — every file is greyed out until you go up a level and highlight the folder itself.

---

## Install — Firefox

You will need Firefox 140 or newer.

1. `sh build.sh firefox` — builds `dist/firefox/`, with `manifest.firefox.json` copied in as `manifest.json`
2. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on…**
3. Select `dist/firefox/manifest.json`

`dist/firefox/` is a copy, so rebuild after any change and click **Reload** in `about:debugging`. `sh build.sh firefox --watch` rebuilds automatically on every save until you press Ctrl+C.

The panel opens on the **left** in Firefox.

Then the step that catches everyone — **`about:addons` → Carbon Readout → Permissions → enable "Access your data for all websites"**. Without it, Firefox grants no network events and the badge reads `0 mg` on every page.

Two limits: a temporary add-on disappears when Firefox restarts, and the panel opens in the active window only.

---

## The repository

```
carbon-readout/
├── src/
│   ├── model.js          the carbon maths and the average rule
│   ├── background.js     counts bytes, holds sessions per window
│   ├── content.js        runs in every page, draws the badge
│   ├── panel.js          side panel logic
│   ├── assessment.js     assessment dashboard logic
│   └── audit.js          site audit report logic
├── test/model.test.js    node --test test/
├── panel.html
├── assessment.html
├── audit.html            site audit report
├── manifest.chrome.json
├── manifest.firefox.json
├── build.sh              copies one browser's build into dist/<browser>/; --watch rebuilds on save
├── METHODOLOGY.md        how the number is calculated
├── CHANGELOG.md
├── PRIVACY.md            privacy policy (store listings link to it)
├── LICENSE               Apache 2.0
└── readme.md
```

Both browsers require the file to be named exactly `manifest.json` at the root of the folder you load, so each build copies its manifest into `dist/<browser>/` under that name. `dist/` is generated: never edit it. There is no bundler and nothing to install.

---

## How much to trust the number

It is an estimate, not a measurement.

- **It counts downloaded data only.** No CPU or GPU work, and no hardware manufacturing cost unless you switch it on.
- **It reads about 40% below Website Carbon by default.** 0.089 g per MB here against 0.148 g there. Most of the gap is that this counts the electricity used to run things and leaves out what it cost to build the equipment; a switch in the panel includes it (0.137 g/MB). The rest is the grid figure: 458 gCO₂e/kWh here, Ember's 2025 world average, against the 494 (2022) Website Carbon still uses.
- **Streaming and polling are under-counted.** Traffic that arrives without a stated size cannot be measured.
- **Compare, don't total.** Excellent at showing one site is ten times heavier than another; not precise enough to claim what your browsing caused.

## Privacy

Nothing leaves your browser: the extension makes no network requests of its own. The badge and the session totals live in memory and session storage and are gone when the browser closes. The **page history** behind the assessment is off until you turn it on in the panel; you can keep full addresses or sites only, and it is deleted after 90 days unless you choose otherwise. The full policy is in **[PRIVACY.md](PRIVACY.md)**.

---

The method, the constants, their sources and the assumptions are set out in full in **[METHODOLOGY.md](METHODOLOGY.md)**. Version history is in **[CHANGELOG.md](CHANGELOG.md)**.

---

## Licence

Apache License 2.0 — see [LICENSE](LICENSE). Not affiliated with, or endorsed by, GreenFrame, Website Carbon or the Green Web Foundation.
