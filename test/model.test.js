/* ============================================================================
   test/model.test.js — run with: node --test test/

   Each case is a defect that shipped once. The arithmetic lives in
   src/model.js with no chrome.* in it precisely so this file can exist.
   ========================================================================= */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "..");

const ctx = vm.createContext({ URL });
vm.runInContext(fs.readFileSync(path.join(ROOT, "src/model.js"), "utf8"), ctx);
const {
  co2, kwhPerGb, summariseLedger, MIN_MEASURED_PAGES,
  mergeEntry, freshEntries, urlKeyOf, hostOf, dayKey, RECOUNT_AFTER_MS
} = ctx.CR_MODEL;

/* --- 1. the arithmetic a tester checked by hand -------------------------
   Wikipedia's "Carbon footprint" page, 802 KB at the world grid, printed 77 mg
   and matched Chrome's own Network tab. If this case ever fails, the constants
   or the display rounding changed.
   ---------------------------------------------------------------------- */

test("802 KB at 494 gCO2e/kWh is 77 mg", () => {
  const grams = co2(802000, 494, false);
  assert.equal(Math.round(grams * 1000), 77);
});

/* --- 2. the denominator ------------------------------------------------
   The bug: one measured 640 KB page beside three cache-served visits printed
   160 KB, because the bytes were divided by all four visits. A page whose loads
   all came from cache contributes no bytes and no divisor.
   ---------------------------------------------------------------------- */

test("the average divides bytes by the visits that produced bytes", () => {
  const pages = [
    { host: "a.test", bytes: 640000, bytesTotal: 640000, visits: 1 },
    { host: "b.test", bytes: 0, bytesTotal: 0, visits: 1 },
    { host: "c.test", bytes: 0, bytesTotal: 0, visits: 1 },
    { host: "d.test", bytes: 0, bytesTotal: 0, visits: 1 }
  ];

  const s = summariseLedger(pages);

  assert.equal(s.visits, 4, "every visit is still counted for display");
  assert.equal(s.measuredVisits, 1, "only one visit produced bytes");
  assert.equal(s.averageBytes, 640000, "640 KB, not 160 KB");
  assert.equal(s.unmeasuredPages, 3);
});

/* --- 3. a page with a mixed history ------------------------------------
   Within a page that did transfer bytes, visits ARE the divisor: a cache-served
   revisit costs nothing on the network in this model, so excluding it would
   report the cold-load price as the typical one.
   ---------------------------------------------------------------------- */

test("a mixed page averages across its visits", () => {
  const pages = [
    { host: "a.test", bytes: 900000, bytesTotal: 1200000, visits: 4 }
  ];

  const s = summariseLedger(pages);

  assert.equal(s.measuredVisits, 4);
  assert.equal(s.averageBytes, 300000, "1.2 MB ÷ 4 visits");
});

/* --- 4. the sample gate ------------------------------------------------
   An average over one or two pages is that page wearing an average's label.
   ---------------------------------------------------------------------- */

test("the average is not ready below three measured pages", () => {
  const one = summariseLedger([{ host: "a.test", bytesTotal: 500000, visits: 1 }]);
  assert.equal(one.averageReady, false);
  assert.equal(MIN_MEASURED_PAGES, 3);

  const three = summariseLedger([
    { host: "a.test", bytesTotal: 500000, visits: 1 },
    { host: "b.test", bytesTotal: 400000, visits: 1 },
    { host: "c.test", bytesTotal: 300000, visits: 1 }
  ]);
  assert.equal(three.averageReady, true);
  assert.equal(three.averageBytes, 400000);
});

/* --- 5. versions agree -------------------------------------------------
   The panel printed "reload the extension" on every clean install because its
   hardcoded number could never match the worker's. This test is the only check.
   ---------------------------------------------------------------------- */

test("manifests, worker and content script agree on a version", () => {
  const chrome = JSON.parse(
    fs.readFileSync(path.join(ROOT, "manifest.chrome.json"), "utf8")
  );
  const firefox = JSON.parse(
    fs.readFileSync(path.join(ROOT, "manifest.firefox.json"), "utf8")
  );
  const worker = fs.readFileSync(
    path.join(ROOT, "src/background.js"),
    "utf8"
  );
  const content = fs.readFileSync(path.join(ROOT, "src/content.js"), "utf8");
  const m = worker.match(/^const WORKER_VERSION = "([^"]+)";/m);
  const c = content.match(/^const CONTENT_VERSION = "([^"]+)";/m);

  assert.ok(m, "WORKER_VERSION not found in src/background.js");
  assert.ok(c, "CONTENT_VERSION not found in src/content.js");
  assert.equal(m[1], chrome.version);
  assert.equal(c[1], chrome.version);
  assert.equal(firefox.version, chrome.version);
});

/* --- 6. embodied energy ------------------------------------------------
   Adding 0.106 kWh/GB to 0.194 raises the figure by 54.6%, not 35%: the README
   and the methodology paper both said 35%, which was the paper's one arithmetic
   slip. This pins the real ratio.
   ---------------------------------------------------------------------- */

test("embodied energy raises the figure by about 55 percent", () => {
  const ratio = kwhPerGb(true) / kwhPerGb(false);
  assert.equal(Math.round((ratio - 1) * 100), 55);
});

/* --- 7. an estimate never overwrites a real size --------------------------
   Content-Length is uncompressed; a later, larger estimate of the same fetch
   replaced the exact compressed size Resource Timing had already reported.
   ---------------------------------------------------------------------- */

test("an exact size survives a later, larger estimate", () => {
  const exact = mergeEntry(null, 30000, true, 0);
  assert.equal(mergeEntry(exact, 90000, false, 100), null);
});

test("an exact size replaces an estimate of the same fetch", () => {
  const est = mergeEntry(null, 90000, false, 0);
  const next = mergeEntry(est, 30000, true, 100);
  assert.equal(next.bytes, 30000);
  assert.equal(next.exact, true);
});

test("a repeat fetch after the recount window adds", () => {
  const first = mergeEntry(null, 1000, true, 0);
  const next = mergeEntry(first, 1000, true, RECOUNT_AFTER_MS + 1);
  assert.equal(next.bytes, 2000);
});

/* --- 8. single-page routes ----------------------------------------------
   Entries stay in the timing buffer after a route change; clearing `seen`
   re-reported them all and charged them to the new route.
   ---------------------------------------------------------------------- */

test("entries from before a route change are not reported again", () => {
  const seen = new Set();
  const entries = [
    { name: "https://a.test/app.js", startTime: 10, transferSize: 5000 },
    { name: "https://a.test/cached.css", startTime: 20, transferSize: 0 }
  ];

  const first = freshEntries(entries, seen, 0);
  assert.equal(first.length, 1, "cache hits are not bytes");

  entries.push({ name: "https://a.test/app.js", startTime: 900, transferSize: 6000 });
  const afterRoute = freshEntries(entries, seen, 500);
  assert.equal(afterRoute.length, 1, "only the fetch after the route");
  assert.equal(afterRoute[0].bytes, 6000);
  assert.equal(freshEntries(entries, seen, 500).length, 0, "and only once");
});

/* --- 9. keys ------------------------------------------------------------ */

test("the ledger key drops the query; hosts drop www", () => {
  assert.equal(urlKeyOf("https://www.a.test/p?utm=x#h"), "https://www.a.test/p");
  assert.equal(hostOf("https://www.a.test/p"), "a.test");
  assert.equal(urlKeyOf("chrome://extensions"), "");
});

test("day keys sort as strings in date order", () => {
  const d = dayKey(new Date(2026, 0, 9).getTime());
  assert.equal(d, "2026-01-09");
  assert.ok(d < dayKey(new Date(2026, 9, 1).getTime()));
});

/* --- 10. an open tab counts its bytes ----------------------------------- */

test("open bytes count toward the average", () => {
  const s = summariseLedger([
    { host: "a.test", bytesTotal: 0, openBytes: 400000, visits: 1 }
  ]);
  assert.equal(s.measuredPages, 1);
  assert.equal(s.averageBytes, 400000);
});
