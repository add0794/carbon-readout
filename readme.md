# Carbon Readout

**Carbon Readout** is a Chrome extension that estimates the greenhouse gas emissions associated with webpages you visit. It tracks data transfer, converts measurements into estimated CO₂e, and provides a summary of your browsing activity.

## Features

- **Page indicator:** Displays estimated CO₂e and data transfer for the current page.
- **Session panel:** Shows session emissions, open tabs, current-page measurements, and frequently visited sites.
- **Assessment dashboard:** Summarizes recorded pages, estimated emissions, resource breakdowns, and potential areas for improvement.
- **Export:** Print the assessment dashboard or save it as a PDF.
- **Custom settings:** Adjust grid carbon intensity and optionally include embodied energy.

## Installation

Carbon Readout requires Chrome 116 or later.

1. Download and unzip the repository.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Select **Load unpacked**.
5. Choose the `carbon-readout` folder containing `manifest.json`.
6. Grant the requested permission to read data on websites.

## Usage

**Page indicator**

The indicator appears near the top of a webpage and displays estimated emissions and data transfer. It can be collapsed.

**Session panel**

Open the panel using the toolbar icon or `⌘⇧E`. It displays session totals, open tabs, current-page figures, and a ranked list of visited sites.

**Assessment dashboard**

Open the dashboard from the panel or with `⌘⇧A`. It summarizes recorded browsing activity, including:

- Total websites and pages assessed
- Average data transfer per visit
- Average estimated CO₂e per visit
- Resource breakdowns and potential optimization opportunities
- Individual page measurements and visit counts

The dashboard includes filters for all recorded activity, the last 7 days, 30 days, and 90 days.

## Understanding page records

A page is measured while you browse, but its final record is saved when you navigate away, close the tab, or otherwise leave the page. This allows the extension to capture data transferred during the visit.

As a result, the page you are currently viewing may not appear in the dashboard until you leave it.

Records distinguish between:

- **Last load:** Data transferred during the most recent visit.
- **Average per visit:** Cumulative data transfer divided by the number of visits.
- **Visits:** The number of recorded visits, including visits served from cache.
- **CO₂e per visit:** Estimated emissions based on average data transfer.

Repeat visits may transfer less data because of browser caching. The average reflects the measurements observed across visits.

The dashboard's date filters determine which pages appear, but page-level visit and transfer totals remain cumulative.

## Methodology

Carbon Readout uses the **Sustainable Web Design Model (SWDM), version 4**, to estimate emissions associated with data transfer across data centers, networks, and visitor devices. Estimates are influenced by the selected electricity grid carbon intensity.

Because these figures are modeled estimates, not direct measurements of electricity consumption or emissions, they should be interpreted with caution. In turn, they should not be used as the basis for formal carbon accounting or disclosure.

## Repository structure

```text
carbon-readout/
├── src/
│   ├── assessment.js
│   ├── background.js
│   ├── content.js
│   └── panel.js
├── assessment.html
├── panel.html
├── manifest.json
├── LICENSE
└── readme.md
```

## Credits and license

Carbon Readout draws on the following resources:

- [Sustainable Web Design Model v4](https://sustainablewebdesign.org/estimating-digital-emissions/) — Wholegrain Digital, Mightybytes, Footsprint, EcoPing, and Green Web Foundation.
- [Ember Data Explorer](https://ember-climate.org/data/data-explorer/) — electricity grid carbon intensity data, licensed under CC BY-SA 4.0.
- Energy-related references include the International Energy Agency (2022), Jens Malmodin (2023), and the International Telecommunication Union (2023).

Carbon Readout is licensed under the **Apache License 2.0**. See [LICENSE](LICENSE) for details.

Carbon Readout is not affiliated with or endorsed by GreenFrame, Website Carbon, or the Green Web Foundation.