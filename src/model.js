/* ============================================================================
   model.js — Carbon Readout

   Everything with no chrome.* in it, in one place, so it can be run and tested
   in plain Node: the carbon arithmetic, the average rule, URL keys, the
   per-entry byte merge, and the Resource Timing filter.

   LOADED AS
     Chrome    importScripts from background.js; listed before content.js in
               content_scripts; <script> in panel.html and assessment.html
     Firefox   listed before background.js in background.scripts; the same
               content_scripts and <script> tags
     Node      evaluated by test/model.test.js
   ========================================================================= */

(function (root) {
  "use strict";

  /* Operational energy: data centres 0.055 + networks 0.059 + devices 0.080 */
  var KWH_OPS = 0.194;
  /* Embodied (manufacturing): 0.012 + 0.013 + 0.081, only when the switch is on */
  var KWH_EMB = 0.106;
  /* Ember's world-average grid intensity for 2025, gCO2e/kWh (Global Electricity
     Review 2026). The model's own page still uses 494, Ember's 2022 figure. */
  var DEFAULT_GRID = 458;
  var GRID_SOURCE = "Ember world average, 2025";
  /* Embodied emissions happen where equipment is made, so the model keeps them
     at the global average even when the user sets a local grid. */
  var GLOBAL_GRID = DEFAULT_GRID;
  var MAX_GRID = 1200;
  var METHOD = "Sustainable Web Design Model v4";

  /* Below this, an "average" describes one page wearing an average's label. */
  var MIN_MEASURED_PAGES = 3;

  /* A repeat of the same URL this long after the last one is a new fetch. */
  var RECOUNT_AFTER_MS = 2000;

  function kwhPerGb(embodied) {
    return KWH_OPS + (embodied ? KWH_EMB : 0);
  }

  function gridOf(grid) {
    var g = Number(grid);
    return isFinite(g) && g > 0 ? g : DEFAULT_GRID;
  }

  /* Operational energy at the user's grid; embodied, when on, at the global
     grid. Applying a local grid to embodied energy understated it several times
     over for clean-grid countries. */
  function co2(bytes, grid, embodied) {
    var gb = (bytes || 0) / 1e9;
    var g = gb * KWH_OPS * gridOf(grid);
    if (embodied) g += gb * KWH_EMB * GLOBAL_GRID;
    return g;
  }

  /* The arithmetic as one line, for every screen that shows its working. */
  function formula(grid, embodied) {
    var ops = KWH_OPS + " kWh/GB × " + gridOf(grid) + " gCO₂e/kWh";
    return embodied
      ? "GB × (" + ops + " + " + KWH_EMB + " kWh/GB embodied × " + GLOBAL_GRID + " global)"
      : "GB × " + ops;
  }

  /* --- display, decimal units so bytes and CO2 reconcile on screen ------- */

  function formatCO2(g) {
    if (!isFinite(g) || g <= 0) return "0 mg";
    if (g < 1) return (g * 1000).toFixed(1) + " mg";
    return g.toFixed(3) + " g";
  }

  function formatBytes(b) {
    var n = Math.abs(b || 0);
    if (!n) return "0 B";
    if (n < 1000) return Math.round(n) + " B";
    if (n < 1e6) return (n / 1e3).toFixed(0) + " KB";
    if (n < 1e9) return (n / 1e6).toFixed(2) + " MB";
    return (n / 1e9).toFixed(2) + " GB";
  }

  /* --- URLs ---------------------------------------------------------------- */

  function httpUrl(url) {
    try {
      var u = new URL(url);
      return u.protocol === "http:" || u.protocol === "https:" ? u : null;
    } catch (e) {
      return null;
    }
  }

  function hostOf(url) {
    var u = httpUrl(url);
    return u ? u.hostname.replace(/^www\./, "") : "";
  }

  function pathOf(url) {
    var u = httpUrl(url);
    return u ? u.pathname || "/" : "";
  }

  /* The ledger key: origin plus path, query stripped. Two loads of
     ?utm_source=x and ?ref=y are the same page for reporting. */
  function urlKeyOf(url) {
    var u = httpUrl(url);
    return u ? u.origin + u.pathname : "";
  }

  /* Local calendar day, YYYY-MM-DD: sorts as a string, so a period filter is a
     string comparison. */
  function dayKey(ms) {
    var d = new Date(ms);
    function pad(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  /* Sites-only history keys every page of a site to its origin. */
  function siteKeyOf(url) {
    var u = httpUrl(url);
    return u ? u.origin + "/" : "";
  }

  /* --- ledger records: merge and retention -------------------------------- */

  function addTypes(into, from) {
    for (var t in from || {}) {
      if (Object.prototype.hasOwnProperty.call(from, t)) into[t] = (into[t] || 0) + from[t];
    }
    return into;
  }

  function earliest(x, y) {
    var m = Math.min(x || Infinity, y || Infinity);
    return isFinite(m) ? m : 0;
  }

  /* Two records of the same site, combined: sums for totals and days, the
     latest record's last load, the widest first/last seen. */
  function mergeRecords(a, b, url) {
    var newer = (a.lastSeen || 0) >= (b.lastSeen || 0) ? a : b;
    var days = {};
    [a.days || {}, b.days || {}].forEach(function (src) {
      for (var d in src) {
        if (!Object.prototype.hasOwnProperty.call(src, d)) continue;
        var cur = days[d] || { bytes: 0, visits: 0, types: {} };
        days[d] = {
          bytes: cur.bytes + (src[d].bytes || 0),
          visits: cur.visits + (src[d].visits || 0),
          types: addTypes(addTypes({}, cur.types), src[d].types)
        };
      }
    });
    return {
      url: url,
      host: newer.host || a.host || b.host,
      bytes: newer.bytes || 0,
      types: newer.types || {},
      bytesTotal: cumulativeBytes(a) + cumulativeBytes(b),
      measuredLoads: (a.measuredLoads || 0) + (b.measuredLoads || 0),
      typesTotal: addTypes(addTypes({}, a.typesTotal || a.types), b.typesTotal || b.types),
      visits: (a.visits || 0) + (b.visits || 0),
      days: days,
      firstSeen: earliest(a.firstSeen, b.firstSeen),
      lastSeen: Math.max(a.lastSeen || 0, b.lastSeen || 0),
      unmeasured: Boolean(a.unmeasured && b.unmeasured)
    };
  }

  /* A ledger keyed by page, re-keyed by site. */
  function toSites(pages) {
    var out = {};
    for (var k in pages) {
      if (!Object.prototype.hasOwnProperty.call(pages, k)) continue;
      var key = siteKeyOf(k);
      if (!key) continue;
      out[key] = out[key] ? mergeRecords(out[key], pages[k], key) : mergeRecords(pages[k], {}, key);
    }
    return out;
  }

  /* A record with everything before cutoffMs removed, or null when nothing is
     left. With per-day totals the running sums are rebuilt from the days kept;
     an older record without them is kept or dropped whole by lastSeen. */
  function retain(rec, cutoffMs) {
    if (!cutoffMs) return rec;
    if ((rec.lastSeen || 0) < cutoffMs) return null;
    if (!rec.days) return rec;

    var cutoffDay = dayKey(cutoffMs);
    var days = {};
    var bytes = 0, visits = 0, types = {}, removed = false;
    for (var d in rec.days) {
      if (!Object.prototype.hasOwnProperty.call(rec.days, d)) continue;
      if (d < cutoffDay) { removed = true; continue; }
      days[d] = rec.days[d];
      bytes += rec.days[d].bytes || 0;
      visits += rec.days[d].visits || 0;
      addTypes(types, rec.days[d].types);
    }
    if (!removed) return rec;
    if (!visits) return null;

    var out = {};
    for (var k in rec) out[k] = rec[k];
    out.days = days;
    out.bytesTotal = bytes;
    out.visits = visits;
    out.typesTotal = types;
    out.measuredLoads = Math.min(rec.measuredLoads || 0, visits);
    out.firstSeen = Math.max(rec.firstSeen || 0, cutoffMs);
    out.unmeasured = bytes === 0;
    return out;
  }

  /* --- one URL's byte record ---------------------------------------------
     exact: the size came from Resource Timing (compressed, on the wire), not
     from Content-Length (uncompressed, an estimate). Returns the new record, or
     null when nothing changes.
     ---------------------------------------------------------------------- */

  function mergeEntry(rec, bytes, exact, now) {
    if (!rec) return { bytes: bytes, exact: exact, t: now };

    /* A real size replaces an estimate of the same fetch. */
    if (exact && !rec.exact) return { bytes: bytes, exact: true, t: now };

    /* Long enough after the last one: a new fetch of the same URL. */
    if (now - (rec.t || 0) > RECOUNT_AFTER_MS) {
      return { bytes: rec.bytes + bytes, exact: rec.exact && exact, t: now };
    }

    /* An estimate never overwrites a real size. */
    if (!exact && rec.exact) return null;

    if (bytes > rec.bytes) return { bytes: bytes, exact: rec.exact, t: now };
    return null;
  }

  /* --- Resource Timing ----------------------------------------------------
     Entries from a PerformanceObserver arrive once each. Anything that started
     before routeStart belongs to an earlier same-document route. Cache hits
     (transferSize 0) are not bytes; webRequest counts them.
     ---------------------------------------------------------------------- */

  function freshEntries(entries, routeStart) {
    var out = [];
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!e.name || e.startTime < routeStart || !(e.transferSize > 0)) continue;
      out.push({ url: e.name, bytes: e.transferSize, initiatorType: e.initiatorType || "" });
    }
    return out;
  }

  /* --- the ledger summary -------------------------------------------------- */

  /* Records written before the running sum existed carry no bytesTotal, so it is
     reconstructed from the last weight rather than treated as zero. */
  function cumulativeBytes(p) {
    if (!p) return 0;
    if (typeof p.bytesTotal === "number") return p.bytesTotal;
    return p.bytes || 0;
  }

  /* THE DENOMINATOR RULE.
     measuredBytes ÷ measuredVisits, never ÷ visits. A page whose loads all came
     from cache contributes neither bytes nor a divisor. Within a page that did
     transfer bytes, its visits are the divisor: a cache-served revisit costs
     nothing on the network in this model.
     Rows may carry openBytes (a tab still on the page); it counts as bytes. */
  function summariseLedger(pages) {
    var hosts = {};
    var measuredBytes = 0;
    var visits = 0;
    var measured = 0;
    var measuredVisits = 0;
    var unmeasured = 0;

    var list = pages || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (p.host) hosts[p.host] = true;

      var v = p.visits || 0;
      visits += v;

      var cum = cumulativeBytes(p) + (p.openBytes || 0);
      if (cum > 0) {
        measuredBytes += cum;
        measured += 1;
        measuredVisits += v || 1;
      } else {
        unmeasured += 1;
      }
    }

    return {
      pages: list.length,
      measuredPages: measured,
      unmeasuredPages: unmeasured,
      visits: visits,
      measuredVisits: measuredVisits,
      sites: Object.keys(hosts).length,
      bytesTotal: measuredBytes,
      averageBytes: measuredVisits
        ? Math.round(measuredBytes / measuredVisits)
        : 0,
      averageReady: measured >= MIN_MEASURED_PAGES
    };
  }

  var api = {
    KWH_OPS: KWH_OPS,
    KWH_EMB: KWH_EMB,
    DEFAULT_GRID: DEFAULT_GRID,
    GLOBAL_GRID: GLOBAL_GRID,
    GRID_SOURCE: GRID_SOURCE,
    METHOD: METHOD,
    MAX_GRID: MAX_GRID,
    MIN_MEASURED_PAGES: MIN_MEASURED_PAGES,
    RECOUNT_AFTER_MS: RECOUNT_AFTER_MS,
    kwhPerGb: kwhPerGb,
    co2: co2,
    formula: formula,
    formatCO2: formatCO2,
    formatBytes: formatBytes,
    hostOf: hostOf,
    pathOf: pathOf,
    urlKeyOf: urlKeyOf,
    siteKeyOf: siteKeyOf,
    mergeRecords: mergeRecords,
    toSites: toSites,
    retain: retain,
    dayKey: dayKey,
    mergeEntry: mergeEntry,
    freshEntries: freshEntries,
    cumulativeBytes: cumulativeBytes,
    summariseLedger: summariseLedger
  };

  root.CR_MODEL = api;

  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
