# Estimating the carbon footprint of a web page

**Carbon Readout — methodology paper, version 8.17.0**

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

At those values a page costs roughly **0.089 grams of CO₂e per megabyte**. Adding the embodied (manufacturing) share, always at the world-average grid, brings it to 0.137 g/MB. Website Carbon publishes 0.148 g/MB because it still uses 494 gCO₂e/kWh, Ember's 2022 figure (section 4).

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

`performance.getEntriesByType("resource")[]` in each frame gives `transferSize`: the true compressed size on the wire, headers included. This is the most accurate measurement available.

It is only populated in two cases:

- the file is same-origin, or
- the cross-origin host sends a `Timing-Allow-Origin` header permitting it

### Source B: `webRequest`

`chrome.webRequest.onCompleted` reports `Content-Length` for every completed request, including cross-origin assets, iframes and workers. This is the **uncompressed** body size, so for gzipped HTML, CSS and JavaScript it overstates what actually crossed the network.

### The resolution rule

| Situation | Bytes used |
|---|---|
| URL measured by Resource Timing | `transferSize` (exact) |
| URL only seen by `webRequest` | `Content-Length` (an overestimate) |
| Both, arriving in that order | `transferSize` replaces the estimate, even downward |

Three refinements apply:

**Cache hits are skipped.** A response with `fromCache: true` transferred nothing over the network, so it contributes zero. This is why a repeat visit measures cheaper than a first — correctly, in network terms.

**Repeats within two seconds count once.** A URL requested again inside that window is treated as a retry or a range request. Beyond two seconds it is counted afresh, which is how video segments, autoplay loops and live-updating pages get charged.

**Deduplication stops above 3,000 URLs per tab.** Beyond that, repeats are counted again, bounding memory at the cost of over-counting pathological pages.

### Consequences

Pages that load scripts from many third parties will read **high**, because most of those requests fall back to uncompressed size. Streaming media and server-sent events will read **low**, because such responses often carry no `Content-Length` at all.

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

The panel's grid field replaces it with a regional or national figure for **operational** energy. Embodied energy stays at the world average whatever the field says: hardware is manufactured elsewhere, and the model recommends the global figure for it. Some reference values:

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

**Green hosting.** The full model multiplies data-centre *operational* emissions by (1 − green hosting factor), with the factor 1 for a host verified by the Green Web Foundation; embodied emissions are not adjusted. That term is at most 0.055 of the 0.194 kWh/GB, so a verified host would read up to about 28% lower. Carbon Readout does not check hosts, because doing so would send every site you visit to an outside service, so such sites are charged the grid average and their figure is conservative.

**New versus returning visitors.** To estimate a page view without measuring it, the model blends a first visit with a return visit through a new-visitor ratio, a return-visitor ratio and a data-cache ratio, for which it gives no defaults. Carbon Readout needs none of them: it measures what actually crossed the network on each visit, so a cache-served return visit is counted as the small transfer it really was.

**Time-of-day grid variation.** One annual average, as noted in section 4.

**Device and network diversity.** A phone on 4G and a desktop on fibre are charged identically per gigabyte.

The first three are the reason to describe this as an upper-bound estimate of operational emissions, not a measurement of a specific visit.

---

## 8. Precision and display

**Units are decimal throughout.** 1 MB is 1,000,000 bytes; 1 GB is 1,000,000,000. Some software uses 1,048,576. Decimal is chosen so that the megabytes on screen and the carbon figure on screen agree when multiplied by hand — an earlier version mixed the two, printing 6.28 MB as "6.0 MB" beside a figure derived from the decimal value.

**Rounding follows magnitude.** Below one gram the display switches to milligrams with one decimal; above, grams with three. This keeps small pages legible without implying precision the model does not have. Treat the last digit as indicative: the constants themselves carry more uncertainty than the display suggests.

**The two halves of the extension are version-checked.** The panel prints its own build number and the background worker's. A mismatch means one is stale, which is the most common cause of figures that do not update.

---

## 9. Reproducing any figure by hand

Given a page's transferred size and your grid intensity:

```
grams CO₂e = (bytes ÷ 1,000,000,000) × 0.194 × grid intensity
```

Add 0.106 to the 0.194 for the embodied-inclusive figure.

The panel's **Bytes** row gives the size the extension used, so any reported number can be checked against this formula directly. If the two disagree, one of the settings — grid intensity or the embodied switch — was changed after the figure was rendered.

---

## Sources

- **Sustainable Web Design Model v4** — methodology and constants. Wholegrain Digital, Mightybytes, Footsprint, EcoPing, Green Web Foundation. <https://sustainablewebdesign.org/estimating-digital-emissions/>
- **IEA (2022)** — electricity consumption for data centres and networks. <https://www.iea.org/energy-system/buildings/data-centres-and-data-transmission-networks>
- **Malmodin et al. (2023)** — user device energy and the embodied split. <https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4424264>
- **ITU (2023)** — total internet traffic, 5.29 ZB. <https://www.itu.int/itu-d/reports/statistics/>
- **Ember** — grid carbon intensity, CC BY-SA 4.0. <https://ember-climate.org/data/data-explorer/>
- **HTTP Archive Web Almanac** — page weight growth. <https://almanac.httparchive.org/en/2022/page-weight>