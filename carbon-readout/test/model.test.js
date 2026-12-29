/* Unit tests for src/model.js: the arithmetic every screen shows.
   Run from the project folder:  node --test carbon-readout/test/
   Needs Node 18 or newer; nothing to install. The browser never runs this. */

const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../src/model.js");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const DAY = 86400000;

test("CO2e per megabyte: operational, embodied, green host", () => {
  near(M.co2(1e6, 458, false), 0.088852);
  near(M.co2(1e6, 458, true), 0.1374);
  near(M.co2(1e9, 458, false, true), (0.194 - 0.055) * 458);
  assert.equal(M.co2(0, 458, false), 0);
});

test("embodied energy uses the global grid, whatever the local grid", () => {
  const extra = (grid) => M.co2(1e9, grid, true) - M.co2(1e9, grid, false);
  near(extra(50), 0.106 * M.GLOBAL_GRID);
  near(extra(900), 0.106 * M.GLOBAL_GRID);
});

test("a missing or nonsense grid falls back to the default", () => {
  near(M.co2(1e9, undefined, false), 0.194 * 458);
  near(M.co2(1e9, -5, false), 0.194 * 458);
  near(M.co2(1e9, "abc", false), 0.194 * 458);
});

test("the formula names the same constants", () => {
  assert.equal(M.formula(458, false), "GB × 0.194 kWh/GB × 458 gCO₂e/kWh");
  assert.match(M.formula(458, true), /0\.106 kWh\/GB embodied × 458 global/);
  assert.match(M.formula(458, false, true), /0\.139 kWh\/GB \(green host\)/);
});

test("formatting CO2e and bytes", () => {
  assert.equal(M.formatCO2(M.co2(1.5e6, 458, false)), "133.3 mg");
  assert.equal(M.formatCO2(2.5), "2.500 g");
  assert.equal(M.formatCO2(0), "0 mg");
  assert.equal(M.formatBytes(1.5e6), "1.50 MB");
  assert.equal(M.formatBytes(999), "999 B");
  assert.equal(M.formatBytes(45000), "45 KB");
  assert.equal(M.formatBytes(0), "0 B");
});

test("grades follow the published size thresholds", () => {
  const g = (kb, green) => M.gradeOf(kb * 1000, green)?.grade;
  const edges = [["A+", 272.51], ["A", 531.15], ["B", 975.85], ["C", 1410.39], ["D", 1875.01], ["E", 2419.56]];
  edges.forEach(([grade, kb], i) => {
    assert.equal(g(kb), grade, `${kb} KB`);
    assert.equal(g(kb + 0.01), i + 1 < edges.length ? edges[i + 1][0] : "F", `${kb + 0.01} KB`);
  });
  assert.equal(M.gradeOf(0), null);
  assert.equal(M.gradeOf(1.5e6).lighterThan, 60);
});

test("a green host is graded on its lower grams", () => {
  assert.equal(M.gradeOf(1500e3, false).grade, "D");
  assert.equal(M.gradeOf(1500e3, true).grade, "C");
  assert.equal(M.gradeOf(2500e3, true).grade, "E");
});

test("everyday equivalents use the EPA figures", () => {
  const e = M.equivalents(393);
  near(e.kmDriven, 1.609344);
  near(e.phoneCharges, 393 / 12.4);
  near(M.equivalents(60000).treeYears, 1);
  assert.equal(M.formatDistance(0.5), "50 cm");
  assert.equal(M.formatDistance(4.25), "4.3 m");
  assert.equal(M.formatDistance(250), "250 m");
  assert.equal(M.formatDistance(2500), "2.5 km");
  assert.equal(M.formatDistance(12345678), "12,346 km");
});

test("URL keys: query stripped, www dropped from hosts, sites by origin", () => {
  assert.equal(M.urlKeyOf("https://www.example.com/a/b?utm=1#x"), "https://www.example.com/a/b");
  assert.equal(M.hostOf("https://www.example.com/a"), "example.com");
  assert.equal(M.siteKeyOf("https://shop.example.com/a?b"), "https://shop.example.com/");
  assert.equal(M.urlKeyOf("chrome://extensions"), "");
  assert.equal(M.hostOf("not a url"), "");
});

test("sameSite matches a host and its subdomains only", () => {
  assert.ok(M.sameSite("cdn.example.com", "example.com"));
  assert.ok(M.sameSite("example.com", "a.b.example.com"));
  assert.ok(!M.sameSite("badexample.com", "example.com"));
  assert.ok(!M.sameSite("", "example.com"));
});

test("day keys are local calendar days that sort as strings", () => {
  const d = new Date(2026, 0, 5, 23, 30).getTime();
  assert.equal(M.dayKey(d), "2026-01-05");
  assert.ok(M.dayKey(d) < M.dayKey(d + DAY));
});

test("byte merge: real sizes beat estimates, refetches add up", () => {
  const a = M.mergeEntry(null, 1000, false, 0);
  assert.deepEqual(a, { bytes: 1000, exact: false, t: 0 });
  const b = M.mergeEntry(a, 600, true, 100);
  assert.deepEqual(b, { bytes: 600, exact: true, t: 100 });
  assert.equal(M.mergeEntry(b, 5000, false, 200), null);
  assert.equal(M.mergeEntry(b, 500, true, 200), null);
  assert.equal(M.mergeEntry(b, 600, true, 100 + M.RECOUNT_AFTER_MS + 1).bytes, 1200);
});

test("route filter drops earlier routes and cache hits, flags fixed headers", () => {
  const out = M.freshEntries([
    { name: "https://a/x.js", startTime: 5, transferSize: 1000, encodedBodySize: 700 },
    { name: "https://a/old.js", startTime: 1, transferSize: 900 },
    { name: "https://a/cached.js", startTime: 9, transferSize: 0 },
    { name: "https://a/y.css", startTime: 9, transferSize: 800, encodedBodySize: 790 }
  ], 3);
  assert.deepEqual(out.map((e) => e.url), ["https://a/x.js", "https://a/y.css"]);
  assert.equal(out[0].fixedHeader, true);
  assert.equal(out[1].fixedHeader, false);
});

test("header bytes count each header as HTTP/1.1 sends it", () => {
  assert.equal(M.headerBytes("HTTP/1.1 200 OK", [{ name: "a", value: "bc" }]), 15 + 4 + 1 + 2 + 4);
  assert.equal(M.headerBytes(null, []), 19);
});

test("browsing history: retention trims old days and drops empty records", () => {
  const now = new Date(2026, 5, 30, 12).getTime();
  const rec = {
    url: "https://e.com/a", lastSeen: now, firstSeen: now - 100 * DAY, visits: 3, bytesTotal: 600,
    measuredLoads: 3,
    days: {
      [M.dayKey(now - 100 * DAY)]: { bytes: 400, visits: 2, types: { image: 400 } },
      [M.dayKey(now)]: { bytes: 200, visits: 1, types: { script: 200 } }
    }
  };
  const kept = M.retain(rec, now - 90 * DAY);
  assert.equal(kept.bytesTotal, 200);
  assert.equal(kept.visits, 1);
  assert.deepEqual(kept.typesTotal, { script: 200 });
  assert.equal(M.retain(rec, 0), rec);
  assert.equal(M.retain({ ...rec, lastSeen: now - 100 * DAY }, now - 90 * DAY), null);
});

test("browsing history: sites only folds pages into their site", () => {
  const sites = M.toSites({
    "https://e.com/a": { host: "e.com", bytesTotal: 100, visits: 1, lastSeen: 1, days: { "2026-01-01": { bytes: 100, visits: 1 } } },
    "https://e.com/b": { host: "e.com", bytesTotal: 300, visits: 2, lastSeen: 2, days: { "2026-01-01": { bytes: 300, visits: 2 } } },
    "https://f.org/": { host: "f.org", bytesTotal: 50, visits: 1, lastSeen: 3 }
  });
  assert.deepEqual(Object.keys(sites).sort(), ["https://e.com/", "https://f.org/"]);
  assert.equal(sites["https://e.com/"].bytesTotal, 400);
  assert.equal(sites["https://e.com/"].visits, 3);
  assert.equal(sites["https://e.com/"].days["2026-01-01"].bytes, 400);
});

test("averages divide by visits of pages that transferred bytes", () => {
  const s = M.summariseLedger([
    { host: "a", bytesTotal: 1000, visits: 2 },
    { host: "b", bytesTotal: 0, visits: 5 },
    { host: "c", bytes: 500, visits: 1 },
    { host: "c", bytesTotal: 0, openBytes: 300, visits: 0 }
  ]);
  assert.equal(s.averageBytes, Math.round(1800 / 4));
  assert.equal(s.unmeasuredPages, 1);
  assert.equal(s.sites, 3);
  assert.equal(s.averageReady, true);
});

test("a page's breakdown: own site, other domains, heavy and legacy images, fonts", () => {
  const p = M.analysePage({
    "https://shop.e.com/hero.jpg": { bytes: 300000, type: "image" },
    "https://e.com/logo.png": { bytes: 60000, type: "image" },
    "https://e.com/app.js": { bytes: 100000, type: "script" },
    "https://ads.net/t.js": { bytes: 40000, type: "script" },
    "https://fonts.io/a.woff2": { bytes: 20000, type: "font" },
    "overflow:image": { bytes: 5000, type: "image" }
  }, "e.com");
  assert.equal(p.total, 525000);
  assert.equal(p.sameSiteBytes, 460000);
  assert.equal(p.otherDomainBytes, 65000);
  assert.deepEqual(p.otherDomains.map((d) => d.host), ["ads.net", "fonts.io"]);
  assert.deepEqual(p.heavyImages.map((f) => f.url), ["https://shop.e.com/hero.jpg"]);
  assert.equal(p.legacyImages.length, 2);
  assert.deepEqual(p.fonts, { count: 1, bytes: 20000 });
  assert.equal(p.top[0].url, "https://shop.e.com/hero.jpg");
});

const auditPages = [
  { url: "https://e.com/", visits: 2, bytesTotal: 2000000, sameSiteTotal: 1500000, otherDomainTotal: 500000,
    cold: 1000000, warm: 800000, typesTotal: { image: 1400000, script: 600000 },
    lastLoad: { total: 1000000, top: [{ url: "https://e.com/big.jpg", bytes: 700000, type: "image" }],
      heavyImages: [{ url: "https://e.com/big.jpg", bytes: 700000, type: "image" }], legacyImages: [],
      otherDomains: [{ host: "ads.net", bytes: 250000 }], fonts: { count: 4 } } },
  { url: "https://e.com/about", visits: 1, bytesTotal: 1000000, sameSiteTotal: 900000, otherDomainTotal: 100000,
    typesTotal: { image: 600000, script: 400000 },
    lastLoad: { total: 1000000, top: [{ url: "https://e.com/big.jpg", bytes: 700000, type: "image" }],
      heavyImages: [{ url: "https://e.com/big.jpg", bytes: 700000, type: "image" }], legacyImages: [],
      otherDomains: [{ host: "ads.net", bytes: 100000 }], fonts: { count: 2 } } }
];

test("an audit's summary", () => {
  const s = M.summariseAudit(auditPages);
  assert.equal(s.pages, 2);
  assert.equal(s.averageBytes, 1000000);
  near(s.otherDomainShare, 0.2);
  assert.deepEqual(s.otherDomains, [{ host: "ads.net", bytes: 350000 }]);
  assert.equal(s.heavyImageCount, 1);
  assert.equal(s.heaviestFiles[0].pages, 2);
  assert.equal(s.maxFonts, 4);
  assert.equal(s.coldAverage, 1000000);
  assert.equal(s.warmAverage, 800000);
});

test("causes in plain words, largest first", () => {
  const s = M.summariseAudit(auditPages);
  const c = M.causes(s, auditPages);
  assert.equal(c[0].title, "Returning visitors download 80% of the page again");
  assert.equal(c[1].title, "Images are 67% of every page view");
  assert.equal(c[1].detail, "The largest is big.jpg at 700 KB, on 2 pages.");
  assert.equal(c[2].title, "JavaScript is 33% of every page view");
  assert.equal(M.causes(s, auditPages, 1).length, 1);
  assert.deepEqual(M.causes(s, []), []);
});

test("comparing two audits page by page", () => {
  const before = [{ url: "/a", bytesTotal: 2000, visits: 1 }, { url: "/b", bytesTotal: 1000, visits: 1 }, { url: "/gone", bytesTotal: 5, visits: 1 }];
  const after = [{ url: "/a", bytesTotal: 1000, visits: 1 }, { url: "/b", bytesTotal: 1200, visits: 1 }, { url: "/new", bytesTotal: 9, visits: 1 }];
  const c = M.compareAudits(before, after);
  assert.equal(c.matched, 2);
  assert.equal(c.beforeAverage, 1500);
  assert.equal(c.afterAverage, 1100);
  assert.equal(c.rows[0].url, "/a");
  assert.deepEqual(c.rows.map((r) => r.status).sort(), ["both", "both", "gone", "new"]);
  /* First-visit weight wins over the visit average. */
  const f = M.compareAudits(
    [{ url: "/a", bytesTotal: 900, visits: 3, cold: 500 }],
    [{ url: "/a", bytesTotal: 600, visits: 3, lastLoad: { total: 400 } }]
  );
  assert.equal(f.beforeAverage, 500);
  assert.equal(f.afterAverage, 400);
});

test("audience mix, budgets and a year of visits", () => {
  assert.equal(M.weightedGrid([{ g: 100, share: 1 }, { g: 400, share: 3 }]), 325);
  assert.equal(M.weightedGrid([]), null);
  assert.equal(M.budgetStatus(1100, 1000), "over");
  assert.equal(M.budgetStatus(800, 1000), "near");
  assert.equal(M.budgetStatus(500, 1000), "ok");
  assert.equal(M.budgetStatus(500, 0), null);
  const y = M.annualEstimate(1e6, 1000, 458, false, false, 1.2e6, 0.4e6);
  assert.equal(y.views, 12000);
  near(y.grams, M.co2(1e6, 458, false) * 12000);
  near(y.low, M.co2(0.4e6, 458, false) * 12000);
  near(y.high, M.co2(1.2e6, 458, false) * 12000);
  assert.equal(M.annualEstimate(1e6, 0), null);
});

test("file labels: readable names, otherwise the host", () => {
  assert.equal(M.fileLabel("https://e.com/img/hero.jpg?w=2"), "hero.jpg");
  assert.equal(M.fileLabel("https://www.google.com/js"), "a file from google.com");
  assert.equal(M.fileLabel("https://cdn.e.com/" + "a".repeat(41) + ".js"), "a file from cdn.e.com");
  assert.equal(M.fileLabel("https://e.com/"), "e.com");
});

test("a change under 5% between audits reads as about the same", () => {
  assert.equal(M.changeKind(3730000, 3680000), "same");   // −1%: noise
  assert.equal(M.changeKind(1000000, 1049000), "same");
  assert.equal(M.changeKind(1000000, 940000), "lighter");
  assert.equal(M.changeKind(1000000, 1060000), "heavier");
  assert.equal(M.changeKind(0, 500000), "same");          // nothing to compare with
});

test("a comparison of fewer than 3 pages carries a caution", () => {
  assert.equal(M.fewMatchedNote(1), "Based on 1 page; audit more pages, or repeat, to confirm.");
  assert.equal(M.fewMatchedNote(2), "Based on 2 pages; audit more pages, or repeat, to confirm.");
  assert.equal(M.fewMatchedNote(3), "");
  assert.equal(M.fewMatchedNote(0), "");
});
