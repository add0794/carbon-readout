# Changelog

## 8.17.0

### For client meetings
- **Present** opens a full-screen meeting view of a site, from the panel (the page you are on, live) or from an audit report (the whole audit). It shows a grade from A+ to F, each visit as a distance driven, a year of visits as kilometres driven, phones charged and trees absorbing CO₂, up to three causes in plain words, and the change since the previous audit of the same site.
- Grades are the Sustainable Web Design digital carbon ratings, by page transfer size against the HTTP Archive; equivalents are the US EPA Greenhouse Gas Equivalencies.
- The side panel leads with the grade and **Present**; the breakdown, this window's sites and settings fold away.
- **The badge can be moved.** Drag it anywhere, or choose top or bottom, left, centre or right under **Badge position** in Settings. The position applies on every site and keeps its corner or edge when the window is resized.
- Browsing history, for the assessment of your own browsing, is now off by default with no prompt; turn it on in Settings.

### Site audits
- **Start audit / Stop audit** in the panel records one site's pages, with what each is made of, independently of page history. Pages still open when the audit stops are included.
- **Audit report** (`audit.html`): headline cards, a "what to fix first" list (large images, other-domain share and the largest other domains, JPEG/PNG that could be AVIF/WebP, font count, heaviest files across the site), and every page with its ten heaviest files. Prints, and downloads as CSV or JSON with the method and settings.
- **Live breakdown in the panel**: this site vs other domains, the five heaviest files, and flags for large or legacy-format images and font load.
- Stored one key per audited page; up to 1,000 pages per audit.
- **Budgets** per audited site: pages over budget are flagged in the report, and the badge turns amber within 20% of the budget and red over it.
- **Measure caching** in the panel reloads the page without the cache, then loads it normally, and reports both; an audit keeps them per page. The measuring loads are not recorded as visits.
- **Compare with** an earlier audit of the same site: page-by-page change in weight and CO₂e, with averages over the pages in both.
- **A year of visits**: monthly page views give a yearly CO₂e estimate, with the range caching makes once pages are measured.
- **Audience mix**: countries and regions with shares give a weighted grid for the report (`src/grids.js`, Ember data via CO2.js).
- **Check green hosting** asks the Green Web Foundation about the audited site's host, on request only; a verified green host drops data-centre operational emissions, as SWD v4 and CO2.js specify. Firefox declares this as optional data collection and asks first.

### Tools
- `sh source/build.sh` builds the extension and `carbon-readout.zip` at the top of the project, one zip for both browsers, with plain install steps and the privacy policy inside. Carbon Readout is not listed on either store; each person loads it themselves.
- **One manifest for both browsers,** `source/manifest.json`: Chrome reads `service_worker` and `side_panel`, Firefox reads `background.scripts` and `sidebar_action`. Each lists the other's keys as warnings (two in each); `INSTALL.txt` explains them. The version is written only there, and the scripts read it from the manifest.
- **Layout:** the top of the project holds only the readme, licence, changelog, methodology and the zip; the code, manifest, build script, tests, tools and privacy policy are in `source/`, and unpacked builds in `source/dist/`.
- `tools/journey.js`: loads a journey of pages in headless Chrome and reports weight and CO₂e with the extension's own model; exits 1 over budget, for deploy pipelines.
- `tools/e2e.js`: loads the built extension in headless Chrome against a local test site of known sizes and checks counting, the badge, consent, audits, measurement, budgets and the extension pages.
- `tools/e2e-firefox.js`: the same checks in headless Firefox, as a temporary add-on over WebDriver BiDi. 17 of 17 pass in Firefox 162, with byte counts within 0.1% of Firefox's own network log. `source/tools/site.js` is the test site both share.
- `tools/calibrate.js`: compares the extension's byte counts with Chrome DevTools on public sites. Median 100.3% across 20 sites.
- `tools/crosscheck.js`: compares the carbon arithmetic with CO2.js 0.19.0; 120 of 120 checks agree.

### Method
- **Default grid is 458 gCO₂e/kWh**, Ember's 2025 world average, replacing 494 (Ember 2022, still the Sustainable Web Design Model's own default). Figures read about 8% lower than tools that keep 494. The source is named in the assessment and the export.
- **Embodied energy always uses the global grid.** A local grid setting now applies to operational energy only, as the model recommends; it had understated embodied emissions several times over for clean-grid countries.
- **Every screen shows the same formula**, from `CR_MODEL.formula()`. The assessment's caveat no longer says "operational energy only" with embodied energy on.
- **Exports carry the extension version, method, formula and grid source**; CSV rows carry the grid and embodied setting.

### Privacy
- **Page history is off until you turn it on.** The panel asks once; nothing is recorded to the ledger before that. Users upgrading from an earlier version are asked too, and recording pauses until they answer.
- **History is deleted after 90 days by default** (30 days, 1 year or never are the other choices). Per-day totals let old days be removed without losing recent ones.
- **Sites only** keeps origins instead of full addresses, and folds existing records into their sites.
- `PRIVACY.md`: a privacy policy, shipped in each zip (date and contact to fill in).

### Fixed
- **A navigation could begin twice, and a reload be missed, with page history on.** The new view was set up only after the page being left had been written to the ledger, and the new document's first message could arrive in between. Found by the browser test.
- **Headers are counted at their real size.** Chrome reports every response's headers as 300 bytes; the real headers from `webRequest` now replace that figure. In calibration this moved the median from 97.0% to 100.3% of DevTools.
- **Single-page apps re-charged earlier routes.** A route change cleared `seen`, so every Resource Timing entry still in the buffer was reported again and charged to the new route, along with the document download. A `startTime` watermark now excludes earlier routes; the document download counts once.
- **A page was still recorded twice on navigation.** `tabs.onUpdated` began the view and the document's `hello` began it again, recording a partial visit. The `hello` now claims a view `tabs.onUpdated` began.
- **Ledger writes were lost.** `recordPage` read, changed and wrote the whole ledger with no ordering, so closing a window kept only the last tab's write. Writes (and Clear) now run one at a time.
- **"Last N days" counted all-time bytes.** Each ledger page now keeps per-day bytes, visits and types; the assessment sums only days in the period. Older records fall back to `lastSeen`.
- **An open tab on an already-recorded page added bytes but no visit**, overstating its average.
- **Cache hits were counted twice** (content script and `webRequest`). `webRequest` alone counts them.
- **The per-tab URL cap did not cap.** Past 3,000 URLs each request got a new key; they now fold into one entry per type.
- **An uncompressed `Content-Length` estimate could overwrite an exact transfer size.**
- **Heavy pages were under-counted:** polling the Resource Timing list stopped at its 250-entry buffer. A `PerformanceObserver` now receives every entry.
- **The assessment's Clear prompt counted open tabs as recorded pages.**
- **The panel ignored settings changed elsewhere** (the assessment's grid box); it now listens.
- **The panel said "operational energy only" with embodied energy on.**
- **A tab closing after its window could recreate that window's session.**

### Performance
- **Session state is saved per tab, every 2 s, only for tabs that changed** (`tab:<id>` keys), instead of every tab's full byte map every 0.5 s. In a test with 20 tabs of 1,000 files each, a routine save fell from 1.9 MB to 95 KB.
- **The ledger is stored one key per page** (`page:<url>`) and kept in memory, so leaving a page writes that page alone (325 bytes instead of 483 KB with 1,500 pages recorded) and panel and assessment polls never read disk. Existing `tabs` and `pages` data is split into the new keys on first run.
- **The content script no longer polls.** A `PerformanceObserver` delivers each resource once; reports are batched to at most one message a second and none when idle.
- **The badge and the side panel refresh every 2 s** instead of every 1 s and 0.8 s; the panel still refreshes at once on tab events.

### Added
- Firefox manifest declares `data_collection_permissions: none`, now required for new add-ons, and requires Firefox 140.
- The on-page badge is no longer a live region (it flooded screen readers with an announcement every update) and uses a closed shadow root, so page scripts cannot read it.
- `build.sh`, which builds the extension folder and zip.
- CSV and JSON export in the assessment.
- Tests for the byte merge, the route filter, URL keys and day keys.

### Changed
- **The side panel is about half as tall.** This page and this window are two headline figures; the measure and audit tools are one row; explanations moved into tooltips; settings fold away; the assessment is one line. "Show on-page readout" is now "Show badge on pages", and the warning box about the × is gone.
- **The assessment says less around its numbers.** The closing summary (which repeated the cards) and the column notes are gone; column definitions and each recommendation's reasoning are tooltips; the method collapses to its formula; types under 3% fold into Other. "Priority opportunities" is now "What to look at".
- `model.js` is the single home of the arithmetic, formatting, URL keys and the average rule; the content script, panel and assessment no longer keep copies.
- The assessment builds its summary as text, not HTML, since it quotes visited URLs.

### Removed
- The fallback copy of `summariseLedger` in `background.js`, `AUTO_COLD` and the `cold` fields, the `pageviews` setting, the `snapshot-self` message and `requests` field, and the empty `#alert` elements.

## 8.16.0
- Route handler: content script sends `{type: "route"}`; one guard (`ROUTE_MIN_MS`) commits the view, so badge and panel agree.
- Average denominator: cumulative bytes ÷ measured visits, not ÷ every visit (one 640 KB page beside three cache-served visits had printed 160 KB). Arithmetic moved to `model.js`; average gated at 3 measured pages.
- Panel version line reads the manifest instead of a hardcoded number that never matched the worker.
- The assessment honours the embodied-energy switch; Clear asks first and says how much it deletes; the method is printed beside the figures.

## 8.15.0
- Every page was getting two visits: `tabs.onUpdated {status: "loading"}` pre-set the tab's URL, so `beginView` recorded the incoming page as a 0-byte visit. `beginView` now records only when the key changed, the page has bytes, or a second has passed.

## 8.14.1
- `recordPage` refuses a repeat for the same page inside the settle window, so a navigation and a tab close close together are one visit.
