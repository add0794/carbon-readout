/* ============================================================================
   grids.js — Carbon Readout

   Average grid carbon intensity (gCO₂e/kWh) for world regions and major
   countries, used for an audit's audience mix. Values are Ember's annual
   averages, latest year per country, as shipped in CO2.js 0.19.0
   (@tgwf/co2, averageIntensity), rounded. Ember data: CC BY 4.0.
   Names are ours. Regenerate from a newer CO2.js when it updates.
   ========================================================================= */

(function (root) {
  "use strict";
  var GRIDS = {
    source: "Ember annual averages via CO2.js 0.19.0",
    data: {
    "WORLD": { name: "World", g: 473 },
    "AFRICA": { name: "Africa", g: 545 },
    "ASIA": { name: "Asia", g: 572 },
    "EUROPE": { name: "Europe", g: 285 },
    "EU": { name: "European Union", g: 213 },
    "LATIN AMERICA AND CARIBBEAN": { name: "Latin America and Caribbean", g: 254 },
    "MIDDLE EAST": { name: "Middle East", g: 637 },
    "NORTH AMERICA": { name: "North America", g: 358 },
    "OCEANIA": { name: "Oceania", g: 495 },
    "ARG": { name: "Argentina", g: 345 },
    "AUS": { name: "Australia", g: 554 },
    "AUT": { name: "Austria", g: 103 },
    "BEL": { name: "Belgium", g: 118 },
    "BRA": { name: "Brazil", g: 106 },
    "CAN": { name: "Canada", g: 185 },
    "CHE": { name: "Switzerland", g: 37 },
    "CHL": { name: "Chile", g: 266 },
    "CHN": { name: "China", g: 558 },
    "COL": { name: "Colombia", g: 286 },
    "CZE": { name: "Czechia", g: 414 },
    "DEU": { name: "Germany", g: 342 },
    "DNK": { name: "Denmark", g: 143 },
    "EGY": { name: "Egypt", g: 575 },
    "ESP": { name: "Spain", g: 146 },
    "FIN": { name: "Finland", g: 72 },
    "FRA": { name: "France", g: 44 },
    "GBR": { name: "United Kingdom", g: 216 },
    "GRC": { name: "Greece", g: 320 },
    "HUN": { name: "Hungary", g: 183 },
    "IDN": { name: "Indonesia", g: 682 },
    "IND": { name: "India", g: 709 },
    "IRL": { name: "Ireland", g: 280 },
    "ISR": { name: "Israel", g: 567 },
    "ITA": { name: "Italy", g: 288 },
    "JPN": { name: "Japan", g: 484 },
    "KEN": { name: "Kenya", g: 85 },
    "KOR": { name: "South Korea", g: 416 },
    "MEX": { name: "Mexico", g: 483 },
    "MYS": { name: "Malaysia", g: 604 },
    "NGA": { name: "Nigeria", g: 508 },
    "NLD": { name: "Netherlands", g: 253 },
    "NOR": { name: "Norway", g: 31 },
    "NZL": { name: "New Zealand", g: 120 },
    "PAK": { name: "Pakistan", g: 399 },
    "PHL": { name: "Philippines", g: 613 },
    "POL": { name: "Poland", g: 615 },
    "PRT": { name: "Portugal", g: 112 },
    "ROU": { name: "Romania", g: 246 },
    "SAU": { name: "Saudi Arabia", g: 692 },
    "SGP": { name: "Singapore", g: 499 },
    "SWE": { name: "Sweden", g: 36 },
    "THA": { name: "Thailand", g: 555 },
    "TUR": { name: "Türkiye", g: 470 },
    "TWN": { name: "Taiwan", g: 635 },
    "UKR": { name: "Ukraine", g: 250 },
    "ARE": { name: "United Arab Emirates", g: 468 },
    "USA": { name: "United States", g: 384 },
    "VNM": { name: "Vietnam", g: 486 },
    "ZAF": { name: "South Africa", g: 714 }
    }
  };
  root.CR_GRIDS = GRIDS;
  if (typeof module !== "undefined" && module.exports) module.exports = GRIDS;
})(typeof globalThis !== "undefined" ? globalThis : this);
