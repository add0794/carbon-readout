#!/usr/bin/env node
/* ============================================================================
   crosscheck.js — Carbon Readout

   Compares src/model.js with CO2.js (the Green Web Foundation's library) on
   the same byte counts, grid intensities and green-hosting settings, segment
   by segment. Not part of `node --test`: it needs a copy of CO2.js.

     npm pack @tgwf/co2 && tar xzf tgwf-co2-*.tgz
     node source/tools/crosscheck.js package

   Where the two are designed to differ, the expected difference is computed
   and checked rather than ignored:
     - embodied energy: both use a fixed global grid, CO2.js 494 gCO₂e/kWh
       (Ember 2022), this extension 458 (Ember 2025).
   Exit code 1 if any figure differs by more than 0.01%.
   ========================================================================= */

"use strict";

const path = require("path");
const M = require(path.join(__dirname, "..", "src", "model.js"));

const pkg = process.argv[2];
if (!pkg) {
  console.error("usage: node source/tools/crosscheck.js <path to the unpacked @tgwf/co2 package>");
  process.exit(2);
}
const { SustainableWebDesign } = require(path.resolve(pkg, "dist", "cjs", "sustainable-web-design-v4.js"));
const version = require(path.resolve(pkg, "package.json")).version;
const swd = new SustainableWebDesign();

const CO2JS_EMBODIED_GRID = 494;
const TOLERANCE = 1e-4;

let failures = 0, checks = 0;
function check(label, ours, theirs) {
  checks++;
  const rel = theirs === 0 ? Math.abs(ours) : Math.abs(ours - theirs) / theirs;
  if (rel > TOLERANCE) {
    failures++;
    console.log(`DIFFERS  ${label}: ours ${ours.toPrecision(8)}, CO2.js ${theirs.toPrecision(8)}`);
  }
}

for (const bytes of [1000, 802000, 2.4e6, 1e9]) {
  for (const grid of [30, 216, 458, 494, 714]) {
    for (const green of [false, true]) {
      const opts = { gridIntensity: { device: { value: grid }, network: { value: grid }, dataCenter: { value: grid } } };
      const seg = swd.perByte(bytes, green, true, false, opts);
      const embodied = seg.dataCenterEmbodiedCO2e + seg.networkEmbodiedCO2e + seg.consumerDeviceEmbodiedCO2e;
      const operational = seg.total - embodied; // after the green-hosting factor
      const tag = `${bytes} B, ${grid} g/kWh${green ? ", green" : ""}`;

      check(`operational, ${tag}`, M.co2(bytes, grid, false, green), operational);
      check(`embodied at the global grid, ${tag}`,
        M.co2(bytes, grid, true, green) - M.co2(bytes, grid, false, green),
        embodied * (M.GLOBAL_GRID / CO2JS_EMBODIED_GRID));
      check(`total with CO2.js's embodied grid, ${tag}`,
        M.co2(bytes, grid, false, green) + embodied, seg.total);
    }
  }
}

console.log(`${checks - failures} of ${checks} checks agree with CO2.js ${version} (SWD v4, perByte) within ${TOLERANCE * 100}%.`);
process.exit(failures ? 1 : 0);
