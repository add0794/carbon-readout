# Carbon Readout

A free browser extension that shows roughly how much CO₂e each web page uses, from the data it downloads. For Chrome 116+ (also Edge and Brave) and Firefox 140+.

## What you get

- **A badge on every page:** the page's grade from A+ to F, its CO₂e and its size, for example `● D  133.3 mg CO₂e  1.50 MB`. Drag it anywhere, or hide it in Settings.
- **The side panel** (click the badge, the toolbar icon, or ⌘⇧E / Ctrl+Shift+E): this page's grade and figures, what it is made of, this window's total, and Settings.
- **The meeting view** (**Present** in the panel): one full-screen page about a site, for clients. It shows the grade, each page view as a distance driven, a year of page views, what makes the site heavy, and the change since the last audit.
- **Site audits** (**Start audit** in the panel): browse a site's pages, logged-in areas included, then **Stop audit**. The report gives the site's grade, what to fix first, each page's weight and heaviest files, a budget, and a before-and-after comparison with an earlier audit. Starting an audit clears the browser's saved files, so the first page is measured as a true first visit.
- **Your browsing** (⌘⇧A / Ctrl+Shift+A): what your own browsing has cost over a period. It is off until you turn on browsing history in Settings.

The meeting view, audit reports and Your browsing all print to PDF. Audits and Your browsing also download as CSV or JSON.

## Install

The extension is the **`carbon-readout/`** folder. It is not on either browser's store: get it with **Code → Download ZIP** on this page, unzip it, and keep it somewhere it will stay.

- **Chrome, Edge, Brave:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the **`carbon-readout`** folder. It stays installed.
- **Firefox:** open `about:debugging` → **This Firefox** → **Load Temporary Add-on…** and choose **`carbon-readout/manifest.json`**. Firefox removes it on restart, so load it again each time. If the badge reads `0 mg` everywhere, turn on **Access your data for all websites** under **Permissions** in `about:addons`.

Choose the `carbon-readout` folder itself, not the project folder around it. To update, download again, replace the folder, and reload the extension.

Each browser lists two warnings about the other browser's settings (Chrome under **Errors**). They are expected: one manifest serves both.

## How much to trust the number

It is an estimate, not a measurement. Use it to compare pages, not to total what your browsing caused.

- **Data only.** It counts downloaded data, not processor work.
- **About 40% below Website Carbon by default** (0.089 g of CO₂e per MB, against 0.148 g), for two reasons:
  - **Making equipment.** Website Carbon adds a share of the energy used to build servers, networks and your device. Carbon Readout counts only the energy used to load the page, unless you turn on **Count making devices and networks too** in Settings. With it on, Carbon Readout reads 0.137 g.
  - **A newer grid figure.** Carbon Readout uses the 2025 world average for electricity (458 g of CO₂e per kWh, from Ember). Website Carbon uses the 2022 figure (494 g). This accounts for the remaining 7%.
- **Byte counts match Chrome's own:** a median 100.3% of Chrome DevTools across 20 sites.
- **Streaming and polling are under-counted,** because traffic without a stated size can't be measured.

The method, constants and sources are in **[METHODOLOGY.md](METHODOLOGY.md)**.

## Privacy

Everything stays in your browser, and nothing is sent to the developer. The one request it makes is the **Check green hosting** button in an audit report, which sends that site's hostname to the Green Web Foundation. Browsing history is off unless you turn it on. The full policy, with what is kept, for how long, and each permission, is in **[PRIVACY.md](PRIVACY.md)**.

## Changing it

```
carbon-readout/
├── manifest.json     one manifest for Chrome and Firefox; the version is written here
├── panel.html, present.html, audit.html, assessment.html
├── src/
│   ├── model.js      the carbon maths, grades and equivalents
│   ├── background.js counts bytes, holds sessions per window, audits
│   ├── content.js    draws the badge in every page
│   ├── grids.js      grid intensity by country and region
│   └── panel.js, present.js, audit.js, assessment.js
└── test/model.test.js
```

There is no build step. Edit the files, change `version` in `manifest.json`, and click reload on the extension. To run the tests (Node 18 or newer, nothing to install):

```bash
node --test carbon-readout/test/
```

Those check the maths. Before a release, also run the real-site check: it loads the extension in a test copy of Chromium, visits five public sites, runs audits and checks every screen. It needs a one-time setup that downloads about 400 MB into `e2e/`, kept out of git:

```bash
cd e2e
npm run setup   # once
npm test        # about 3 minutes; screenshots in e2e/out/
```

It depends on real sites, so a failure can be a site's change rather than the extension's: look at the screenshots.

Older tools (the build script, real-browser tests and calibration) are in git history at commit `a9bf282`. What changed in each version is in the [pull requests](https://github.com/add0794/carbon-readout/pulls?q=is%3Apr), and each version is [tagged](https://github.com/add0794/carbon-readout/tags).

## Licence

Apache License 2.0, see [LICENSE](LICENSE). Not affiliated with, or endorsed by, GreenFrame, Website Carbon or the Green Web Foundation.
