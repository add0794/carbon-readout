#!/usr/bin/env node
/* ============================================================================
   journey.js — Carbon Readout, command line

   Loads a journey of pages in headless Chrome and reports each page's weight
   and CO₂e with the extension's own model (src/model.js), so a deploy can be
   checked against a budget. No dependencies: Node 18+ and Chrome or Chromium.

     node source/tools/journey.js https://example.com/ https://example.com/about
     node source/tools/journey.js --journey journey.json [--json] [--returning]

   journey.json:
     { "name": "Checkout", "budgetKB": 1000, "grid": 458, "embodied": false,
       "green": false, "pages": ["https://shop.example/", "https://shop.example/cart"] }

   Pages load in one tab, in order, sharing a cache as a visitor's would; the
   cache starts empty. --returning loads the journey a second time with the
   cache from the first pass and reports both. Exit code 1 if any page is over
   budget, 2 on an error. CHROME=/path/to/chrome overrides the browser.

   Bytes are what crossed the network (encodedDataLength, headers included),
   the same quantity the extension counts with transferSize.
   ========================================================================= */

"use strict";

const fs = require("fs");
const path = require("path");
const M = require(path.join(__dirname, "..", "src", "model.js"));
const { findChrome, launch } = require("./cdp.js");

const QUIET_MS = 2500;
const PAGE_MAX_MS = 60000;

function usage(msg) {
  if (msg) console.error(msg);
  console.error("usage: node source/tools/journey.js [--journey file.json] [--json] [--returning] [--budget KB] [url ...]");
  process.exit(2);
}

function parseArgs(argv) {
  const o = { pages: [], json: false, returning: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (a === "--returning") o.returning = true;
    else if (a === "--journey") Object.assign(o, JSON.parse(fs.readFileSync(argv[++i], "utf8")));
    else if (a === "--budget") o.budgetKB = Number(argv[++i]);
    else if (a === "--help" || a === "-h") usage();
    else if (/^https?:\/\//.test(a)) o.pages.push(a);
    else usage(`Unknown argument: ${a}`);
  }
  if (!o.pages.length) usage("No pages given.");
  return o;
}

/* --- one page --------------------------------------------------------------- */

async function loadPage(cdp, sessionId, url) {
  const bytes = new Map(); // requestId -> encodedDataLength
  let loaded = false, lastActivity = Date.now();
  const onMsg = (m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === "Network.loadingFinished") {
      bytes.set(m.params.requestId, m.params.encodedDataLength || 0);
      lastActivity = Date.now();
    } else if (m.method === "Network.requestWillBeSent" || m.method === "Network.dataReceived") {
      lastActivity = Date.now();
    } else if (m.method === "Page.loadEventFired") {
      loaded = true;
      lastActivity = Date.now();
    }
  };
  cdp.on(onMsg);
  const started = Date.now();
  await cdp.send("Page.navigate", { url }, sessionId);
  while (Date.now() - started < PAGE_MAX_MS) {
    await new Promise((r) => setTimeout(r, 250));
    if (loaded && Date.now() - lastActivity >= QUIET_MS) break;
  }
  let total = 0;
  for (const b of bytes.values()) total += b;
  return { url, bytes: total, requests: bytes.size, timedOut: !loaded };
}

async function runPass(cdp, pages) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Network.enable", {}, sessionId);
  await cdp.send("Page.enable", {}, sessionId);
  const out = [];
  for (const url of pages) out.push(await loadPage(cdp, sessionId, url));
  await cdp.send("Target.closeTarget", { targetId });
  return out;
}

/* --- main ------------------------------------------------------------------ */

(async () => {
  const o = parseArgs(process.argv.slice(2));
  const grid = Number(o.grid) || M.DEFAULT_GRID;
  const embodied = Boolean(o.embodied);
  const green = Boolean(o.green);
  const budget = o.budgetKB > 0 ? o.budgetKB * 1000 : 0;

  const cdp = launch(findChrome() || usage("Chrome not found; set CHROME=/path/to/chrome."));
  let first, returning;
  try {
    await cdp.send("Network.clearBrowserCache").catch(() => {});
    first = await runPass(cdp, o.pages);
    if (o.returning) returning = await runPass(cdp, o.pages);
  } finally {
    await cdp.close();
  }

  const rows = first.map((p, i) => ({
    url: p.url,
    bytes: p.bytes,
    requests: p.requests,
    gCO2e: Number(M.co2(p.bytes, grid, embodied, green).toFixed(6)),
    returningBytes: returning ? returning[i].bytes : undefined,
    budget: M.budgetStatus(p.bytes, budget),
    timedOut: p.timedOut || undefined
  }));
  const over = rows.filter((r) => r.budget === "over");

  if (o.json) {
    console.log(JSON.stringify({
      name: o.name || null,
      generated: new Date().toISOString(),
      method: M.METHOD,
      formula: M.formula(grid, embodied, green),
      gridGCO2ePerKWh: grid,
      budgetBytes: budget || null,
      pages: rows
    }, null, 2));
  } else {
    if (o.name) console.log(o.name);
    for (const r of rows) {
      const flag = r.budget === "over" ? "  OVER BUDGET" : r.budget === "near" ? "  near budget" : "";
      const ret = r.returningBytes != null ? `  returning ${M.formatBytes(r.returningBytes)}` : "";
      console.log(
        `${M.formatBytes(r.bytes).padStart(9)}  ${M.formatCO2(r.gCO2e).padStart(9)}  ` +
        `${String(r.requests).padStart(3)} req  ${r.url}${ret}${flag}${r.timedOut ? "  (timed out)" : ""}`
      );
    }
    const total = rows.reduce((t, r) => t + r.bytes, 0);
    console.log(`${M.formatBytes(total).padStart(9)}  ${M.formatCO2(M.co2(total, grid, embodied, green)).padStart(9)}  journey total · ${M.formula(grid, embodied, green)}`);
    if (budget) console.log(`${over.length} of ${rows.length} pages over the ${M.formatBytes(budget)} budget`);
  }
  process.exit(over.length ? 1 : 0);
})().catch((e) => {
  console.error(`journey: ${e.message}`);
  process.exit(2);
});
