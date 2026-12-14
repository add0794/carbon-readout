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
  /* Ember's world-average grid intensity, gCO2e/kWh */
  var DEFAULT_GRID = 494;
  var MAX_GRID = 1200;

  /* Below this, an "average" describes one page wearing an average's label. */
  var MIN_MEASURED_PAGES = 3;

  /* A repeat of the same URL this long after the last one is a new fetch. */
  var RECOUNT_AFTER_MS = 2000;

  function kwhPerGb(embodied) {
    return KWH_OPS + (embodied ? KWH_EMB : 0);
  }

  function co2(bytes, grid, embodied) {
    var g = Number(grid);
    if (!isFinite(g) || g <= 0) g = DEFAULT_GRID;
    return ((bytes || 0) / 1e9) * kwhPerGb(Boolean(embodied)) * g;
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
     Entries stay in the buffer after a same-document route change, so anything
     that started before routeStart belongs to an earlier route. `seen` is keyed
     by name and startTime: a URL fetched again later is a new transfer. Cache
     hits are not reported here; webRequest counts them.
     ---------------------------------------------------------------------- */

  function freshEntries(entries, seen, routeStart) {
    var out = [];
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!e.name || e.startTime < routeStart) continue;
      var key = e.name + "@" + e.startTime;
      if (seen.has(key)) continue;
      seen.add(key);
      if (e.transferSize > 0) {
        out.push({ url: e.name, bytes: e.transferSize, initiatorType: e.initiatorType || "" });
      }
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
    MAX_GRID: MAX_GRID,
    MIN_MEASURED_PAGES: MIN_MEASURED_PAGES,
    RECOUNT_AFTER_MS: RECOUNT_AFTER_MS,
    kwhPerGb: kwhPerGb,
    co2: co2,
    formatCO2: formatCO2,
    formatBytes: formatBytes,
    hostOf: hostOf,
    pathOf: pathOf,
    urlKeyOf: urlKeyOf,
    dayKey: dayKey,
    mergeEntry: mergeEntry,
    freshEntries: freshEntries,
    cumulativeBytes: cumulativeBytes,
    summariseLedger: summariseLedger
  };

  root.CR_MODEL = api;

  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
