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
  mergeEntry, freshEntries, urlKeyOf, hostOf, dayKey, RECOUNT_AFTER_MS,
  DEFAULT_GRID, siteKeyOf, toSites, retain,
  sameSite, analysePage, summariseAudit,
  weightedGrid, budgetStatus, annualEstimate, compareAudits, headerBytes
} = ctx.CR_MODEL;
const M = ctx.CR_MODEL;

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

/* --- 5. one manifest, one version -----------------------------------------
   The panel printed "reload the extension" on every clean install because its
   hardcoded number could never match the worker's. The version is written only
   in manifest.json, which serves both browsers; every script reads it from
   there.
   ---------------------------------------------------------------------- */

test("one manifest serves both browsers and holds the only version", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  assert.match(manifest.version, /^\d+(\.\d+){0,3}$/);
  /* Chrome reads service_worker and side_panel; Firefox reads scripts and sidebar_action. */
  assert.ok(manifest.background.service_worker && manifest.background.scripts?.length);
  assert.equal(manifest.background.scripts.at(-1), manifest.background.service_worker);
  assert.equal(manifest.side_panel.default_path, manifest.sidebar_action.default_panel);
  for (const f of ["src/background.js", "src/content.js", "src/panel.js"]) {
    const code = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.doesNotMatch(code, /_VERSION = "\d/, `${f} hardcodes a version`);
  }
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
   Resources from an earlier route must not be charged to the new one.
   ---------------------------------------------------------------------- */

test("entries from before a route change are not reported", () => {
  const entries = [
    { name: "https://a.test/app.js", startTime: 10, transferSize: 5000 },
    { name: "https://a.test/cached.css", startTime: 20, transferSize: 0 },
    { name: "https://a.test/app.js", startTime: 900, transferSize: 6000 }
  ];

  assert.equal(freshEntries(entries, 0).length, 2, "cache hits are not bytes");

  const afterRoute = freshEntries(entries, 500);
  assert.equal(afterRoute.length, 1, "only the fetch after the route");
  assert.equal(afterRoute[0].bytes, 6000);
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

/* --- 11. grid -------------------------------------------------------------
   The default is Ember's 2025 world average. Embodied energy stays at that
   global figure whatever the user's grid: applying a clean local grid to it
   understated manufacturing emissions several times over.
   ---------------------------------------------------------------------- */

test("the default grid is 458 and 802 KB costs 71 mg", () => {
  assert.equal(DEFAULT_GRID, 458);
  assert.equal(Math.round(co2(802000, undefined, false) * 1000), 71);
});

test("embodied energy uses the global grid, operational the user's", () => {
  const g = co2(1e9, 100, true);
  assert.equal(Math.round(g * 1000) / 1000, Math.round((0.194 * 100 + 0.106 * 458) * 1000) / 1000);
});

/* --- 12. sites only and retention -------------------------------------- */

test("sites only folds pages into their origin", () => {
  assert.equal(siteKeyOf("https://www.a.test/x/y?q=1"), "https://www.a.test/");
  const sites = toSites({
    "https://a.test/one": { host: "a.test", bytes: 100, bytesTotal: 300, visits: 2,
      lastSeen: 5, days: { "2026-12-01": { bytes: 300, visits: 2, types: { image: 300 } } } },
    "https://a.test/two": { host: "a.test", bytes: 50, bytesTotal: 50, visits: 1,
      lastSeen: 9, days: { "2026-12-01": { bytes: 50, visits: 1, types: { script: 50 } } } }
  });
  const keys = Object.keys(sites);
  assert.deepEqual(keys, ["https://a.test/"]);
  const r = sites["https://a.test/"];
  assert.equal(r.bytesTotal, 350);
  assert.equal(r.visits, 3);
  assert.equal(r.bytes, 50, "last load from the newer record");
  assert.equal(r.days["2026-12-01"].bytes, 350);
  assert.equal(r.days["2026-12-01"].types.image, 300);
});

test("retention drops old days and rebuilds the totals", () => {
  const rec = {
    bytes: 10, bytesTotal: 1010, visits: 3, measuredLoads: 3, lastSeen: Date.UTC(2026, 11, 10),
    days: {
      "2026-01-01": { bytes: 1000, visits: 2, types: { image: 1000 } },
      "2026-12-10": { bytes: 10, visits: 1, types: { css: 10 } }
    }
  };
  const kept = retain(rec, Date.UTC(2026, 10, 1));
  assert.equal(kept.bytesTotal, 10);
  assert.equal(kept.visits, 1);
  assert.deepEqual(Object.keys(kept.days), ["2026-12-10"]);
  assert.equal(retain(rec, Date.UTC(2026, 11, 31)), null, "nothing left");
  assert.equal(retain(rec, 0), rec, "0 keeps everything");
});

/* --- 13. what a page is made of ------------------------------------------ */

test("subdomains are the same site; other hosts are not", () => {
  assert.equal(sameSite("cdn.a.test", "a.test"), true);
  assert.equal(sameSite("a.test", "shop.a.test"), true);
  assert.equal(sameSite("nota.test", "a.test"), false, "suffix match needs a dot");
  assert.equal(sameSite("gtm.example", "a.test"), false);
});

test("a page splits into its own and other domains, heaviest first", () => {
  const a = analysePage({
    "https://www.a.test/hero.jpg": { bytes: 400000, type: "image" },
    "https://cdn.a.test/app.js": { bytes: 90000, type: "script" },
    "https://gtm.example/gtm.js": { bytes: 120000, type: "script" },
    "https://fonts.example/x.woff2": { bytes: 30000, type: "font" },
    "overflow:xhr": { bytes: 500, type: "xhr" }
  }, "a.test");
  assert.equal(a.total, 640500);
  assert.equal(a.sameSiteBytes, 490000);
  assert.equal(a.otherDomainBytes, 150500, "folded overflow counts as other");
  assert.deepEqual([...a.top.map((f) => f.bytes)], [400000, 120000, 90000, 30000]);
  assert.equal(a.otherDomains[0].host, "gtm.example");
  assert.equal(a.heavyImages.length, 1);
  assert.equal(a.legacyImages.length, 1, "a 400 KB JPEG");
  assert.equal(a.fonts.count, 1);
});

test("an audit averages measured visits and de-duplicates files", () => {
  const hero = { url: "https://a.test/hero.jpg", bytes: 400000, type: "image" };
  const page = (url, bytes, visits) => ({
    url, visits, bytesTotal: bytes, sameSiteTotal: bytes * 0.75, otherDomainTotal: bytes * 0.25,
    lastLoad: { total: bytes, top: [hero], heavyImages: [hero], legacyImages: [hero],
      otherDomains: [{ host: "gtm.example", bytes: bytes * 0.25 }], fonts: { count: 2 } }
  });
  const s = summariseAudit([
    page("https://a.test/", 800000, 2),
    page("https://a.test/shop", 400000, 1),
    { url: "https://a.test/cached", visits: 3, bytesTotal: 0, lastLoad: null }
  ]);
  assert.equal(s.pages, 3);
  assert.equal(s.visits, 6);
  assert.equal(s.averageBytes, 400000, "1.2 MB ÷ 3 measured visits");
  assert.equal(s.otherDomainShare, 0.25);
  assert.equal(s.heavyImageCount, 1, "one image on two pages");
  assert.equal(s.heavyImages[0].pages, 2);
  assert.equal(s.otherDomains[0].bytes, 300000);
});

/* --- 14. for site owners ------------------------------------------------- */

test("green hosting removes data-centre operational energy only", () => {
  const grey = co2(1e9, 458, false, false);
  const green = co2(1e9, 458, false, true);
  assert.equal(Math.round((grey - green) * 1000) / 1000, Math.round(0.055 * 458 * 1000) / 1000);
  const embodiedGrey = co2(1e9, 458, true, false) - grey;
  const embodiedGreen = co2(1e9, 458, true, true) - green;
  assert.equal(embodiedGreen, embodiedGrey, "embodied energy is unchanged");
});

test("an audience mix weights each grid by its share", () => {
  assert.equal(weightedGrid([{ g: 400, share: 60 }, { g: 200, share: 40 }]), 320);
  assert.equal(weightedGrid([{ g: 400, share: 3 }, { g: 200, share: 2 }]), 320, "shares need not add up to 100");
  assert.equal(weightedGrid([]), null);
  assert.equal(weightedGrid([{ g: 400, share: 0 }]), null);
});

test("budgets: within, within 20%, over", () => {
  assert.equal(budgetStatus(500, 1000), "ok");
  assert.equal(budgetStatus(800, 1000), "near");
  assert.equal(budgetStatus(1001, 1000), "over");
  assert.equal(budgetStatus(1001, 0), null, "no budget");
  assert.equal(budgetStatus(0, 1000), null, "nothing measured");
});

test("the annual estimate scales a visit by a year of views", () => {
  const a = annualEstimate(2e6, 10000, 458, false, false);
  assert.equal(a.views, 120000);
  assert.equal(Math.round(a.grams), Math.round(co2(2e6, 458) * 120000));
  const r = annualEstimate(2e6, 10000, 458, false, false, 3e6, 5e5);
  assert.ok(r.low < r.grams && r.grams < r.high, "range from all-returning to all-first");
  assert.equal(annualEstimate(2e6, 0, 458), null);
});

test("comparing audits matches pages and averages only pages in both", () => {
  const p = (url, bytes, visits = 1) => ({ url, bytesTotal: bytes, visits });
  const c = compareAudits(
    [p("https://a.test/", 2000), p("https://a.test/old", 9000)],
    [p("https://a.test/", 1000), p("https://a.test/new", 5000)]
  );
  assert.equal(c.matched, 1);
  assert.equal(c.beforeAverage, 2000);
  assert.equal(c.afterAverage, 1000);
  const by = Object.fromEntries(c.rows.map((r) => [r.url, r.status]));
  assert.equal(by["https://a.test/"], "both");
  assert.equal(by["https://a.test/old"], "gone");
  assert.equal(by["https://a.test/new"], "new");
});

test("header size counts each header line, the status line and the blank line", () => {
  const n = headerBytes("HTTP/1.1 200 OK", [
    { name: "Content-Type", value: "text/html" },
    { name: "Content-Length", value: "1234" }
  ]);
  assert.equal(n, "HTTP/1.1 200 OK".length + 4 + (12 + 9 + 4) + (14 + 4 + 4));
});

test("Chrome's fixed 300-byte header estimate is recognised", () => {
  const [a, b] = freshEntries([
    { name: "https://a.test/x.js", startTime: 5, transferSize: 1300, encodedBodySize: 1000 },
    { name: "https://a.test/y.js", startTime: 5, transferSize: 1450, encodedBodySize: 1000 }
  ], 0);
  assert.equal(a.fixedHeader, true);
  assert.equal(b.fixedHeader, false);
});

test("grades follow the Sustainable Web Design transfer-size bands", () => {
  const g = (kb, green) => M.gradeOf(kb * 1000, green).grade;
  assert.equal(g(272.51), "A+");
  assert.equal(g(272.52), "A");
  assert.equal(g(975.85), "B");
  assert.equal(g(1400), "C");
  assert.equal(g(2419.56), "E");
  assert.equal(g(2419.57), "F");
  assert.equal(M.gradeOf(0), null);
  /* A green host is graded on its lower grams: 2.5 MB counts as about 2.04 MB. */
  assert.equal(g(2500), "F");
  assert.equal(g(2500, true), "E");
});

test("equivalents use the EPA factors", () => {
  const e = M.equivalents(393);
  assert.ok(Math.abs(e.kmDriven - 1.609344) < 1e-9);
  assert.ok(Math.abs(M.equivalents(12.4).phoneCharges - 1) < 1e-9);
  assert.ok(Math.abs(M.equivalents(60000).treeYears - 1) < 1e-9);
  assert.equal(M.formatDistance(0.72), "72 cm");
  assert.equal(M.formatDistance(51), "51 m");
  assert.equal(M.formatDistance(346000), "346 km");
});

test("causes name the heavy types in plain words, largest first", () => {
  const pages = [{ typesTotal: { image: 300, script: 600, css: 100 } }];
  const summary = {
    heaviestFiles: [{ url: "https://a.test/js/" + "x".repeat(60) + ".js", bytes: 400, type: "script", pages: 2 }],
    otherDomainShare: 0.25, otherDomains: [{ host: "cdn.test" }],
    coldAverage: 1000, warmAverage: 900
  };
  const c = M.causes(summary, pages, 3);
  assert.equal(c[0].title, "Returning visitors download 90% of the page again");
  assert.equal(c[1].title, "JavaScript is 60% of every visit");
  assert.match(c[1].detail, /a file from a\.test/);
  assert.equal(c[2].title, "Images are 30% of every visit");
  assert.equal(M.causes(summary, [], 3).length, 0);
});
