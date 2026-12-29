# Estimating the carbon footprint of a web page

**Carbon Readout — methodology paper**

This paper explains exactly how the number in Carbon Readout is produced: what is measured, what is assumed, what is left out, and where the constants come from. It exists so that anyone can check the arithmetic rather than take the figure on trust.

---

## Summary

Carbon Readout estimates the carbon dioxide equivalent (CO₂e) of a web page from the volume of data it transfers. Three multiplications and two constants:

```
bytes  →  gigabytes  →  kilowatt-hours  →  grams of CO₂e
```

| Constant | Value | Meaning |
|---|---|---|
| Energy intensity | **0.194 kWh/GB** | Electricity to move and render one gigabyte, operational only |
| Grid intensity | **458 gCO₂e/kWh** | Carbon emitted per kilowatt-hour, world average for 2025 (Ember) |

At those values a page costs roughly **0.089 grams of CO₂e per megabyte**, about 40% below the 0.148 g/MB Website Carbon publishes, for two reasons: Website Carbon always includes the energy used to make equipment (section 5), and it uses 494 gCO₂e/kWh, Ember's 2022 figure, where this uses 2025's 458 (section 4). With making equipment switched on here, the figure is 0.137 g/MB; the remaining 7% is the grid year.

The model is the [Sustainable Web Design Model version 4](https://sustainablewebdesign.org/estimating-digital-emissions/), used by the Website Carbon Calculator and maintained by Wholegrain Digital, Mightybytes, Footsprint, EcoPing and the Green Web Foundation. This project applies it with two deliberate differences — embodied emissions are optional and off by default (section 5), and the grid default is Ember's latest year rather than the model's 2022 figure (section 4).

---

## 1. What is being measured

A **page view**: one document loaded and rendered, from the visitor's browser.

The functional unit is one gigabyte transferred, and every figure is derived from that. This is an attributional, top-down model. It asks "what share of the internet's total energy is attributable to this much data?" rather than instrumenting a particular server.

The model covers three system segments:

- **Data centres** — the energy to serve the data
- **Networks** — the energy to transmit it
- **User devices** — the energy to receive and display it

The boundary stops there. It does not include the visitor's broadband router, corporate infrastructure upstream of the CDN, or any avoided emissions.

---

## 2. Step one — how many bytes did the page download?

Two sources report file sizes, and one rule resolves them.

### Source A: Resource Timing

`performance.getEntriesByType("resource")[]` in each frame gives `transferSize`: the true compressed size of the body on the wire, plus the headers. Chrome does not report the headers' real size: it adds a fixed 300 bytes to every response. Real headers are often 500 bytes to 2 KB, so Chrome's figure runs a few per cent low on most sites.

It is only populated in two cases:

- the file is same-origin, or
- the cross-origin host sends a `Timing-Allow-Origin` header permitting it

### Source B: `webRequest`

`chrome.webRequest.onCompleted` reports `Content-Length` and the response headers for every completed request, including cross-origin assets, iframes and workers. `Content-Length` is the **uncompressed** body size, so for gzipped HTML, CSS and JavaScript it overstates what actually crossed the network. The headers are counted at their real size, written out as HTTP/1.1 would send them.

### The resolution rule

| Situation | Bytes used |
|---|---|
| URL measured by Resource Timing | `transferSize` (exact) |
| URL only seen by `webRequest` | `Content-Length` (an overestimate) |
| Both, arriving in that order | `transferSize` replaces the estimate, even downward |
| Both, and Chrome's 300-byte header figure | the 300 bytes are replaced by the headers' real size, whichever report arrives first |

Three refinements apply:

**Cache hits are skipped.** A response with `fromCache: true` transferred nothing over the network, so it contributes zero. This is why a repeat visit measures cheaper than a first — correctly, in network terms.

**Repeats within two seconds count once.** A URL requested again inside that window is treated as a retry or a range request. Beyond two seconds it is counted afresh, which is how video segments, autoplay loops and live-updating pages get charged.

**Deduplication stops above 3,000 URLs per tab.** Beyond that, repeats are counted again, bounding memory at the cost of over-counting pathological pages.

### Consequences

Pages that load scripts from many third parties will read **high**, because most of those requests fall back to uncompressed size. Streaming media and server-sent events will read **low**, because such responses often carry no `Content-Length` at all. Over HTTP/2 and HTTP/3, headers are compressed on the wire, so counting them at their written-out size reads slightly **high**.

### Calibration against Chrome DevTools

A calibration tool (`tools/calibrate.js`, kept in the project's git history at commit `a9bf282`) loaded sites in headless Chrome with the extension installed and compared its total for each page with the sum of DevTools' `encodedDataLength` for the same load: the figure the Network panel calls "transferred". It counted cross-site iframes, loaded from an empty cache, and restarted the count when the top-level document changes, as the extension does.

On 14 December 2026, across 20 public sites (news, government, documentation, retail and software home pages):

| | Before the header correction | After |
|---|---|---|
| Median, extension ÷ DevTools | 97.0% | 100.3% |
| Within 2% | 4 | 6 |
| Within 5% | 9 | 13 |
| Within 10% | 16 | 16 |
| Range | 85.1–111.0% | 87.4–113.4% |

The largest differences have known causes:
- **GitHub, 113%:** a video still streaming when the count was taken. The extension had counted it; DevTools counts a request only once it finishes.
- **Stack Overflow, 87%:** headless Chrome was shown a bot check that reloads itself.
- **Booking and NASA, 89% and 92%:** long-running media and polling requests.

On a local test site whose files are a known size (`tools/e2e.js`, in the same history), the extension's total was within 0.1% of DevTools' in Chrome, and of Firefox's own network log in Firefox.

Sites change daily, so these figures are a snapshot of how the counting compares with the browser's, not of the sites themselves. Rerun the script to check a build.

---

## 3. Step two — bytes become electricity

One multiplication:

```
electricity (kWh) = gigabytes downloaded × 0.194
```

The 0.194 is not a measured constant. It is derived top-down by dividing each segment's annual electricity consumption by the total data the internet carried, and summing the three:

| Segment | Annual consumption | Source | Per gigabyte |
|---|---|---|---|
| Data centres | 290 TWh | IEA 2022 | **0.055 kWh** |
| Networks | 310 TWh | IEA 2022 | **0.059 kWh** |
| User devices | 421 TWh | Malmodin 2023 | **0.080 kWh** |
| **Total** | **1,021 TWh** | | **0.194 kWh** |

Divided by **5.29 zettabytes** of traffic in the same period (ITU 2023).

Two things follow from this construction, and both matter:

**It is a global average, not your page's actual electricity.** It cannot distinguish a page served from a hydro-powered facility from one served by a coal plant. It assumes every gigabyte costs the same.

**It allocates by data volume, not by work done.** A CPU-heavy page and a static page of equal weight are charged identically. That is the model's central simplification, and the reason a browser-instrumented tool such as GreenFrame will report higher figures for the same page.

---

## 4. Step three — electricity becomes carbon

Also one multiplication:

```
CO₂e (grams) = kilowatt-hours × grid intensity
```

Grid intensity defaults to **458 gCO₂e/kWh**, the 2025 world average in Ember's [Global Electricity Review 2026](https://ember-energy.org/latest-insights/global-electricity-review-2026/electricity-demand-and-supply-trends/) (CO₂-equivalent). The Sustainable Web Design Model's own page still uses 494 gCO₂e/kWh, Ember's 2022 figure; Ember reported 473 for 2024. Tools that keep 494 read about 8% higher than this one for the same bytes. The IEA's 2025 figure, 435 gCO₂/kWh, is lower because it counts CO₂ alone.

The panel's **Where you are** setting replaces it with a regional or national figure (Ember annual averages via CO2.js, the same list as an audit's audience mix), or a number of your own, for **operational** energy. Embodied energy stays at the world average whatever the field says: hardware is manufactured elsewhere, and the model recommends the global figure for it. Some reference values:

| Region | Approximate intensity |
|---|---|
| World average, 2025 | 458 gCO₂e/kWh |
| United States | ~370 gCO₂e/kWh |
| France | far lower, given nuclear generation |

Published tables exist from Ember, [Electricity Maps](https://www.electricitymaps.com/) and the IPCC. Changing the field re-renders every figure immediately; nothing is cached.

Note that intensity varies by **time of day** as well as by region — solar depresses it around midday, gas peakers raise it in the evening. A single annual average cannot express that, which is why this tool's figure does not move with the clock.

---

## 5. The two boundaries

Anything digital carries two kinds of energy, and they answer different questions.

### Running energy — 0.194 kWh/GB

What devices draw while working: servers serving the page, networks carrying it, your machine rendering it. This is what a page view *causes*.

### Manufacturing energy — 0.106 kWh/GB

What it cost to build the hardware in the first place: mining, fabrication, assembly, shipping. The model calls this **embodied** energy and allocates it per gigabyte too:

| Segment | Embodied share | Per gigabyte |
|---|---|---|
| Data centres | 11% (62 TWh) | **0.012 kWh** |
| Networks | 12% (68 TWh) | **0.013 kWh** |
| User devices | 77% (430 TWh) | **0.081 kWh** |
| **Total** | | **0.106 kWh** |

Note where the weight sits: **0.081 of 0.106 is the visitor's own device**, not the servers. The model's authors justify this by pointing at page bloat as a driver of hardware replacement — mobile page weight grew 594% between 2012 and 2022 according to the HTTP Archive, and manufacturing is the single largest component of a device's lifetime footprint.

### Why Carbon Readout defaults to operational only

| Mode | Intensity | Per MB at 458 | Per MB at 370 |
|---|---|---|---|
| Operational (default) | 0.194 kWh/GB | 0.089 g | 0.072 g |
| With embodied | 0.194 + 0.106 kWh/GB | 0.137 g | 0.120 g |

With embodied energy on, the 0.106 kWh/GB is always multiplied by the 458 world average; only the operational 0.194 follows the grid field, which is why the 370 column is not simply 370/458 of the first.

Running energy is caused by loading the page. Manufacturing energy is caused by the device existing, and would have been spent whether the page loaded or not. Attributing a slice of a laptop's factory emissions to a page you happened to open is a defensible allocation convention for corporate reporting; it is a strange claim about a single visit.

Both figures are legitimate. The switch exists because the choice should be visible rather than hidden inside a constant, and because the larger figure is what published sources report — so anyone comparing against Website Carbon can switch embodied energy on and see 0.137 g/MB against their 0.148; the remaining gap is the grid year (458 here, 494 there).

---

## 6. Worked example

A page that downloads **2.4 MB**, operational only, world-average grid:

```
2.4 MB   →  0.0024 GB
0.0024 × 0.194   =  0.0004656 kWh  (≈ 0.47 Wh)
0.0004656 × 458  =  0.213 g CO₂e
```

Per megabyte: `0.213 ÷ 2.4 = 0.089 g/MB`.

The same page with embodied energy included:

```
0.0024 × 0.106   =  0.0002544 kWh embodied
0.0002544 × 458  =  0.117 g CO₂e
0.213 + 0.117    =  0.330 g CO₂e   (0.137 g/MB)
```

For scale: a thousand views of the first page total about 213 grams, which is a real quantity but small beside the carbon embodied in the laptop displaying it.

---

## 7. What the model excludes

Read this before quoting a figure publicly.

**CPU and GPU work.** There is no term for it. A page that runs heavy JavaScript costs more in reality than its bytes imply, and this model cannot see that. GreenFrame, which instruments a real browser, will report higher for exactly this reason.

**Green hosting, except for sites you audit.** The full model multiplies data-centre *operational* emissions by (1 − green hosting factor), with the factor 1 for a host verified by the Green Web Foundation; embodied emissions are not adjusted. That term is 0.055 of the 0.194 kWh/GB, so a verified host reads about 28% lower on operational energy alone. Carbon Readout does not check every site you visit, because that would send each one to an outside service; those sites are charged the grid average, so their figure is conservative. For a site you audit, **Check green hosting** asks the Green Web Foundation about that one host, and a verified green host is then charged 0.139 kWh/GB, there and on the badge, as CO2.js does.

**New versus returning visitors.** To estimate a page view without measuring it, the model blends a first visit with a return visit through a new-visitor ratio, a return-visitor ratio and a data-cache ratio, for which it gives no defaults. Carbon Readout needs none of them: it measures what actually crossed the network on each visit, so a cache-served return visit is counted as the small transfer it really was. **Measure caching** in the side panel measures both ends directly: the page reloaded without the cache, then loaded normally. An audit's yearly estimate uses those two figures as its range.

**Time-of-day grid variation.** One annual average, as noted in section 4.

**Device and network diversity.** A phone on 4G and a desktop on fibre are charged identically per gigabyte.

These leave the estimate off in both directions: processor work, left out, makes the real figure higher; green hosting, where not checked, makes it lower. Treat it as a standard estimate for comparing pages, not a measurement of any one visit.

---

## 8. Precision and display

**Units are decimal throughout.** 1 MB is 1,000,000 bytes; 1 GB is 1,000,000,000. Some software uses 1,048,576. Decimal is chosen so that the megabytes on screen and the carbon figure on screen agree when multiplied by hand — an earlier version mixed the two, printing 6.28 MB as "6.0 MB" beside a figure derived from the decimal value.

**Rounding follows magnitude.** Below one gram every screen shows milligrams with one decimal. Above it, grams with three decimals, except on Your browsing, which shows one decimal and switches to kilograms above 1,000 g. Yearly estimates, in the audit report and meeting view, are in kilograms. This keeps small pages legible without implying precision the model does not have. Treat the last digit as indicative: the constants themselves carry more uncertainty than the display suggests.

**The two halves of the extension are version-checked.** The foot of the panel shows the version. If the panel and the background worker are different builds, it shows both and "different builds": one is stale, which is the most common cause of figures that do not update. Reloading the extension fixes it.

---

## 9. Reproducing any figure by hand

Given a page's transferred size and your grid intensity:

```
grams CO₂e = (bytes ÷ 1,000,000,000) × 0.194 × grid intensity
```

Add 0.106 × 458 (the global grid, whatever your own) for the embodied-inclusive figure. For a verified green host, use 0.139 in place of 0.194.

The panel shows the size the extension used under the page's figure, so any reported number can be checked against this formula directly. If the two disagree, look at the version at the foot of the panel (section 8): if it reads "different builds", part of the extension is out of date and needs reloading.

---

## 10. Site audits

**Audience grid.** Operational emissions happen where visitors' devices and networks are, so an audit can use a mix of countries and regions instead of one grid figure. Each share weights that place's average grid intensity, and the report uses the weighted figure for every number on it. Embodied energy stays at the global grid.
- **Source of the table:** `src/grids.js` holds 59 entries (world regions and major countries), taken from Ember's annual averages as shipped in CO2.js 0.19.0, mostly for 2024.
- **The table's world figure is 473,** where the default of 458 is Ember's 2025 world figure. An audience of "World" therefore reads about 3% higher than the default; that is the difference between the two years.

**Yearly estimate.**
- **Default:** the pages' average first-visit weight (the same figure the grade uses) × monthly page views × 12, at the audit's grid.
- **With first and returning visits measured:** the range runs from every view being a returning visit to every view being a first visit.

It is meant for following a site over time, not as a figure to report on its own.

**Budgets.** A budget applies to a page's measured transfer on its last load, in decimal kilobytes. The badge turns amber at 80% of it and red over it.

**Fresh start.** Starting an audit clears the browser's cache and reloads the open page, so the first page is a true first visit, whatever was browsed before. Without it, a BBC home page measured 3.41 MB on its own and 937 KB in an audit run straight after. Later pages in the audit are measured as a visitor clicking through: they reuse files saved earlier in the same audit, so they read lighter than a direct visit. **Measure caching** gives any single page's first-visit weight. The real-site check in `e2e/` (see the README) tests the fresh start on every run: it visits the BBC home page first, so its files are saved, then checks that an audit still measures the full first visit.

**Before and after.** Two audits are matched page by page by address. The headline averages use only pages measured in both, so adding or dropping pages does not move them. Both audits are shown at the current report's grid and settings, so a change in settings is never mistaken for a change in the site. A change under 5% is reported as "about the same", with no saving claimed: the same page varies by a few per cent between loads. With fewer than 3 pages in both audits, the comparison adds a caution to audit more pages or repeat, because one page can swing far more on a site with rotating adverts (a BBC home page measured 3.94 MB and 6.06 MB minutes apart).

**Cross-check with CO2.js.** A cross-check (`tools/crosscheck.js`, in the project's git history at commit `a9bf282`) compared this extension's arithmetic with CO2.js 0.19.0, the Green Web Foundation's implementation of the same model. The comparison covered four page sizes, five grid intensities, and green hosting on and off, segment by segment.
- **Operational:** all figures agree within 0.01%, including the green-hosting rule.
- **Embodied:** agrees exactly once CO2.js's fixed 494 gCO₂e/kWh is replaced by this extension's 458.

## 11. Grades and everyday equivalents

**Grades.** The badge, side panel, meeting view and audit report grade a page with the Sustainable Web Design digital carbon ratings. Each band is a percentile of page transfer size in the HTTP Archive's June 2023 crawl:

| Grade | Up to | Lighter than |
|---|---|---|
| A+ | 272.51 KB | 95% of pages |
| A | 531.15 KB | 90% |
| B | 975.85 KB | 80% |
| C | 1,410.39 KB | 70% |
| D | 1,875.01 KB | 60% |
| E | 2,419.56 KB | 50% |
| F | more | — |

The ratings also publish these thresholds as grams (0.040 g for A+ up to 0.359 g for E): the same sizes at the model's reference settings, 494 gCO₂e/kWh with operational and embodied energy and every visit a first visit. Carbon Readout grades on the size, so a grade does not change with the grid setting. A verified green host is graded as the lighter page with the same reference grams: its size is scaled by 0.245/0.300, the model's energy per GB without and with data-centre running energy.

An audit is graded on its pages' average first-visit weight: the measured first visit where **Measure caching** was used, otherwise the last load. A live page is graded on what it has downloaded so far.

**Equivalents.** The meeting view converts CO₂e with the US EPA Greenhouse Gas Equivalencies (updated August 2026):

- **Distance driven:** 393 g CO₂e per mile in an average US petrol car (3.93 × 10⁻⁴ t), so 244 g per km.
- **Smartphones charged:** 12.4 g per charge (1.24 × 10⁻⁵ t).
- **Trees for a year:** 60 kg per urban tree per year (0.060 t).

These are US averages, for scale rather than precision. The yearly figure uses the same per-visit CO₂e as the audit report, at the audience grid if one is set.

---

## Sources

- **CO2.js** — the Green Web Foundation's implementation of the model, used for the cross-check and for the audience grid table (Ember data, CC BY 4.0). <https://www.thegreenwebfoundation.org/co2-js/>
- **Green Web Foundation Greencheck API** — the green-hosting check. <https://developers.thegreenwebfoundation.org/api/greencheck/v3/check-single-domain/>
- **Sustainable Web Design Model v4** — methodology and constants. Wholegrain Digital, Mightybytes, Footsprint, EcoPing, Green Web Foundation. <https://sustainablewebdesign.org/estimating-digital-emissions/>
- **IEA (2022)** — electricity consumption for data centres and networks. <https://www.iea.org/energy-system/buildings/data-centres-and-data-transmission-networks>
- **Malmodin et al. (2023)** — user device energy and the embodied split. <https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4424264>
- **ITU (2023)** — total internet traffic, 5.29 ZB. <https://www.itu.int/itu-d/reports/statistics/>
- **Ember** — grid carbon intensity, CC BY 4.0. <https://ember-energy.org/data/electricity-data-explorer>
- **Sustainable Web Design digital carbon ratings** — the grade bands. <https://sustainablewebdesign.org/digital-carbon-ratings/>
- **US EPA Greenhouse Gas Equivalencies** — distance driven, phone charges and trees. <https://www.epa.gov/energy/greenhouse-gas-equivalencies-calculator-calculations-and-references>
- **HTTP Archive Web Almanac** — page weight growth. <https://almanac.httparchive.org/en/2022/page-weight>