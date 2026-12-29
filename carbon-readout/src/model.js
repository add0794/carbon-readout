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
  /* Green hosting, as SWD v4 and CO2.js apply it: a verified green host
     removes data-centre operational emissions; network, device and embodied
     energy are unchanged. */
  var KWH_OPS_DATACENTRE = 0.055;

  function opsKwh(green) {
    return green ? Math.round((KWH_OPS - KWH_OPS_DATACENTRE) * 1000) / 1000 : KWH_OPS;
  }

  function co2(bytes, grid, embodied, green) {
    var gb = (bytes || 0) / 1e9;
    var g = gb * opsKwh(green) * gridOf(grid);
    if (embodied) g += gb * KWH_EMB * GLOBAL_GRID;
    return g;
  }

  /* The arithmetic as one line, for every screen that shows its working. */
  function formula(grid, embodied, green) {
    var ops = opsKwh(green) + " kWh/GB" + (green ? " (green host)" : "") +
      " × " + gridOf(grid) + " gCO₂e/kWh";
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

  var FIXED_HEADER_BYTES = 300;

  /* The real size of a response's headers, as HTTP/1.1 would send them:
     "Name: value\r\n" each, a status line and the blank line. */
  function headerBytes(statusLine, headers) {
    var n = (statusLine ? statusLine.length : 15) + 4;
    (headers || []).forEach(function (h) {
      n += (h.name || "").length + (h.value || "").length + 4;
    });
    return n;
  }

  function freshEntries(entries, routeStart) {
    var out = [];
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!e.name || e.startTime < routeStart || !(e.transferSize > 0)) continue;
      out.push({
        url: e.name,
        bytes: e.transferSize,
        initiatorType: e.initiatorType || "",
        /* Chrome reports headers as a fixed 300 bytes, not their real size. */
        fixedHeader: e.transferSize - (e.encodedBodySize || 0) === FIXED_HEADER_BYTES
      });
    }
    return out;
  }

  /* --- for client meetings: a grade and everyday equivalents -------------

     Grades are the Sustainable Web Design digital carbon ratings
     (sustainablewebdesign.org/digital-carbon-ratings). Each band is a
     percentile of page transfer size in the HTTP Archive's June 2023 crawl;
     the published grams are those sizes at the model's reference settings
     (494 gCO2e/kWh, operational + embodied, all first visits), rounded.
     Grading on transfer size is the same ranking without depending on grid
     settings or rounding:
     a grid changes a page's grams, not how it compares with the web. A
     verified green host is graded on its lower grams, as the ratings do.
     ---------------------------------------------------------------------- */

  /* maxKB: the published transfer-size threshold (decimal kilobytes). */
  var RATINGS = [
    { grade: "A+", maxKB: 272.51, lighterThan: 95 },
    { grade: "A", maxKB: 531.15, lighterThan: 90 },
    { grade: "B", maxKB: 975.85, lighterThan: 80 },
    { grade: "C", maxKB: 1410.39, lighterThan: 70 },
    { grade: "D", maxKB: 1875.01, lighterThan: 60 },
    { grade: "E", maxKB: 2419.56, lighterThan: 50 },
    { grade: "F", maxKB: Infinity, lighterThan: 0 }
  ];

  /* A green host's page is graded as the lighter page with the same grams
     at the reference settings: operational data-centre energy removed. */
  function gradeOf(bytes, green) {
    if (!(bytes > 0)) return null;
    var kb = (bytes / 1000) * (green ? (opsKwh(true) + KWH_EMB) / (KWH_OPS + KWH_EMB) : 1);
    for (var i = 0; i < RATINGS.length; i++) {
      if (kb <= RATINGS[i].maxKB) return RATINGS[i];
    }
    return RATINGS[RATINGS.length - 1];
  }

  /* US EPA Greenhouse Gas Equivalencies (epa.gov/energy/greenhouse-gas-
     equivalencies-calculator-calculations-and-references, updated August
     2026). US averages; they are for scale, not precision. */
  var EQUIV = {
    source: "US EPA Greenhouse Gas Equivalencies (2026), US averages",
    gramsPerKmDriven: 393 / 1.609344,     // 3.93 × 10⁻⁴ t CO2e per mile, gasoline car
    gramsPerPhoneCharge: 12.4,            // 1.24 × 10⁻⁵ t CO2 per smartphone charge
    gramsPerTreeYear: 60000               // 0.060 t CO2 per urban tree per year
  };

  function equivalents(grams) {
    var g = grams || 0;
    return {
      metresDriven: (g / EQUIV.gramsPerKmDriven) * 1000,
      kmDriven: g / EQUIV.gramsPerKmDriven,
      phoneCharges: g / EQUIV.gramsPerPhoneCharge,
      treeYears: g / EQUIV.gramsPerTreeYear
    };
  }

  /* A distance people can picture: metres up to a kilometre, then km. */
  function formatDistance(metres) {
    if (metres < 1) return Math.round(metres * 100) + " cm";
    if (metres < 1000) return (metres < 10 ? metres.toFixed(1) : Math.round(metres)) + " m";
    var km = metres / 1000;
    return (km < 10 ? km.toFixed(1) : Math.round(km).toLocaleString("en-US")) + " km";
  }

  /* --- what makes a site heavy, in plain words ------------------------------
     From summariseAudit() and the audit's pages: at most `limit` causes,
     largest first, each { title, detail, share }. share is of all bytes. */

  /* [name, verb]: "Images are", "JavaScript is". */
  var TYPE_WORDS = {
    image: ["Images", "are"], script: ["JavaScript", "is"], css: ["Stylesheets", "are"],
    font: ["Fonts", "are"], media: ["Video and audio", "are"], doc: ["The pages themselves", "are"],
    xhr: ["Data requests", "are"]
  };

  function fileLabel(url) {
    try {
      var u = new URL(url);
      var last = u.pathname.split("/").filter(Boolean).pop();
      var name = last ? decodeURIComponent(last) : u.hostname;
      /* Hashed bundle names, and names with no extension such as "js", say
         nothing aloud: name the host instead. */
      return name.length > 40 || name.indexOf(".") < 1 ? "a file from " + u.hostname.replace(/^www\./, "") : name;
    } catch (e) {
      return url;
    }
  }

  function causes(summary, pages, limit) {
    var out = [];
    var types = {};
    var total = 0;
    (pages || []).forEach(function (p) {
      for (var t in p.typesTotal || {}) {
        types[t] = (types[t] || 0) + p.typesTotal[t];
        total += p.typesTotal[t];
      }
    });
    if (!total) return out;

    Object.keys(types).forEach(function (t) {
      var share = types[t] / total;
      if (share < 0.2 || !TYPE_WORDS[t]) return;
      var heaviest = (summary.heaviestFiles || []).filter(function (f) { return f.type === t; })[0];
      out.push({
        title: TYPE_WORDS[t][0] + " " + TYPE_WORDS[t][1] + " " + Math.round(share * 100) + "% of every page view",
        detail: heaviest
          ? "The largest is " + fileLabel(heaviest.url) + " at " + formatBytes(heaviest.bytes) +
            (heaviest.pages > 1 ? ", on " + heaviest.pages + " pages" : "") + "."
          : "",
        share: share
      });
    });

    if (summary.otherDomainShare >= 0.2) {
      var names = (summary.otherDomains || []).slice(0, 3).map(function (d) { return d.host; });
      out.push({
        title: Math.round(summary.otherDomainShare * 100) + "% comes from other services",
        detail: names.length ? "Mostly " + names.join(", ") + ": analytics, embeds and the like." : "",
        share: summary.otherDomainShare
      });
    }

    if (summary.coldAverage > 0) {
      var saved = 1 - summary.warmAverage / summary.coldAverage;
      if (saved < 0.5) {
        out.push({
          title: "Returning visitors download " + Math.round((1 - saved) * 100) + "% of the page again",
          detail: "Longer cache lifetimes would let browsers keep files between visits.",
          share: 1 - saved
        });
      }
    }

    out.sort(function (a, b) { return b.share - a.share; });
    return out.slice(0, limit || 3);
  }

  /* --- for site owners: audience grid, budgets, annual estimate ----------- */

  /* mix: [{ g, share }] — shares need not add up to 100. */
  function weightedGrid(mix) {
    var sum = 0, weight = 0;
    (mix || []).forEach(function (m) {
      var share = Number(m.share) || 0;
      if (share > 0 && Number(m.g) > 0) { sum += share * m.g; weight += share; }
    });
    return weight ? Math.round(sum / weight) : null;
  }

  var BUDGET_NEAR = 0.8;

  function budgetStatus(bytes, budget) {
    if (!(budget > 0) || !(bytes > 0)) return null;
    if (bytes > budget) return "over";
    return bytes >= budget * BUDGET_NEAR ? "near" : "ok";
  }

  /* Grams per year for monthlyViews views at avgBytes each. With measured
     first and returning loads, the range runs from every view returning to
     every view first-time. */
  function annualEstimate(avgBytes, monthlyViews, grid, embodied, green, cold, warm) {
    var views = (Number(monthlyViews) || 0) * 12;
    if (!views || !(avgBytes > 0)) return null;
    var per = function (b) { return co2(b, grid, embodied, green) * views; };
    var out = { views: views, grams: per(avgBytes) };
    if (cold > 0 && warm >= 0 && cold >= warm) { out.low = per(warm); out.high = per(cold); }
    return out;
  }

  /* --- what a page is made of ---------------------------------------------
     For site builders: which files to fix, not just which types dominate.
     ---------------------------------------------------------------------- */

  var TOP_FILES = 10;
  var HEAVY_IMAGE_BYTES = 200000;
  var LEGACY_IMAGE_BYTES = 50000;
  var LEGACY_IMAGE = /\.(jpe?g|png|gif|bmp)$/i;

  /* Same site, approximately: one host is the other or a subdomain of it.
     Without the Public Suffix List a site's own CDN on another domain counts
     as another domain, so screens say "other domains", not "third parties". */
  function sameSite(a, b) {
    if (!a || !b) return false;
    return a === b || a.slice(-(b.length + 1)) === "." + b || b.slice(-(a.length + 1)) === "." + a;
  }

  function pathname(url) {
    try { return new URL(url).pathname; } catch (e) { return ""; }
  }

  /* live: { url: { bytes, type } } as background.js keeps it per tab. */
  function analysePage(live, pageHost) {
    var files = [];
    var types = {};
    var total = 0, own = 0, other = 0;
    var otherHosts = {};
    var fonts = { count: 0, bytes: 0 };

    for (var url in live || {}) {
      if (!Object.prototype.hasOwnProperty.call(live, url)) continue;
      var r = live[url];
      var bytes = r.bytes || 0;
      var type = r.type || "other";
      total += bytes;
      types[type] = (types[type] || 0) + bytes;

      /* Folded entries past the per-tab cap have no single URL. */
      if (url.indexOf("overflow:") === 0) { other += bytes; continue; }

      var host = hostOf(url);
      var mine = sameSite(host, pageHost);
      if (mine) own += bytes;
      else {
        other += bytes;
        if (host) otherHosts[host] = (otherHosts[host] || 0) + bytes;
      }
      if (type === "font") { fonts.count += 1; fonts.bytes += bytes; }
      files.push({ url: url, bytes: bytes, type: type, sameSite: mine });
    }

    files.sort(function (a, b) { return b.bytes - a.bytes; });
    var images = files.filter(function (f) { return f.type === "image"; });

    return {
      total: total,
      types: types,
      sameSiteBytes: own,
      otherDomainBytes: other,
      otherDomains: Object.keys(otherHosts)
        .map(function (h) { return { host: h, bytes: otherHosts[h] }; })
        .sort(function (a, b) { return b.bytes - a.bytes; })
        .slice(0, 5),
      files: files.length,
      top: files.slice(0, TOP_FILES),
      heavyImages: images.filter(function (f) { return f.bytes > HEAVY_IMAGE_BYTES; }),
      legacyImages: images.filter(function (f) {
        return f.bytes > LEGACY_IMAGE_BYTES && LEGACY_IMAGE.test(pathname(f.url));
      }),
      fonts: fonts
    };
  }

  /* --- an audit, site-wide -----------------------------------------------
     pages: the auditpage records background.js writes. Averages follow the
     ledger's rule (bytes ÷ visits of pages that produced bytes); the file
     lists come from each page's last measured load, de-duplicated by URL.
     ---------------------------------------------------------------------- */

  function uniqueFiles(lists, limit) {
    var byUrl = {};
    lists.forEach(function (list) {
      (list || []).forEach(function (f) {
        var seen = byUrl[f.url];
        if (!seen) byUrl[f.url] = { url: f.url, bytes: f.bytes, type: f.type, pages: 1 };
        else { seen.pages += 1; seen.bytes = Math.max(seen.bytes, f.bytes); }
      });
    });
    return Object.keys(byUrl)
      .map(function (u) { return byUrl[u]; })
      .sort(function (a, b) { return b.bytes - a.bytes; })
      .slice(0, limit);
  }

  function summariseAudit(pages) {
    var list = pages || [];
    var bytes = 0, visits = 0, measuredVisits = 0, own = 0, other = 0, maxFonts = 0;
    var cold = 0, warm = 0, measuredPairs = 0;
    var full = 0, fullPages = 0;
    var domains = {};
    var loads = [];
    list.forEach(function (p) {
      visits += p.visits || 0;
      if (p.bytesTotal > 0) {
        bytes += p.bytesTotal;
        measuredVisits += p.visits || 1;
      }
      if (p.cold > 0) { cold += p.cold; warm += p.warm || 0; measuredPairs += 1; }
      /* A page's full weight: its measured first visit, else its last load. */
      var f = p.cold > 0 ? p.cold : (p.lastLoad && p.lastLoad.total) || 0;
      if (f > 0) { full += f; fullPages += 1; }
      own += p.sameSiteTotal || 0;
      other += p.otherDomainTotal || 0;
      var l = p.lastLoad;
      if (!l) return;
      loads.push(l);
      maxFonts = Math.max(maxFonts, (l.fonts && l.fonts.count) || 0);
      (l.otherDomains || []).forEach(function (d) {
        domains[d.host] = (domains[d.host] || 0) + d.bytes;
      });
    });
    var split = own + other;
    var heavy = uniqueFiles(loads.map(function (l) { return l.heavyImages; }), Infinity);
    var legacy = uniqueFiles(loads.map(function (l) { return l.legacyImages; }), Infinity);
    return {
      pages: list.length,
      visits: visits,
      measuredVisits: measuredVisits,
      bytesTotal: bytes,
      averageBytes: measuredVisits ? Math.round(bytes / measuredVisits) : 0,
      otherDomainShare: split ? other / split : 0,
      otherDomains: Object.keys(domains)
        .map(function (h) { return { host: h, bytes: domains[h] }; })
        .sort(function (a, b) { return b.bytes - a.bytes; })
        .slice(0, 8),
      heavyImages: heavy.slice(0, 10),
      heavyImageCount: heavy.length,
      legacyImages: legacy.slice(0, 10),
      legacyImageCount: legacy.length,
      heaviestFiles: uniqueFiles(loads.map(function (l) { return l.top; }), 10),
      maxFonts: maxFonts,
      measuredPairs: measuredPairs,
      coldAverage: measuredPairs ? Math.round(cold / measuredPairs) : 0,
      warmAverage: measuredPairs ? Math.round(warm / measuredPairs) : 0,
      fullLoadAverage: fullPages ? Math.round(full / fullPages) : 0
    };
  }

  /* --- two audits, page by page ----------------------------------------------
     Pages are matched by address. avg is bytes per measured visit.
     ---------------------------------------------------------------------- */

  /* The same page varies by a few per cent from one load to the next (the BBC
     home page measured 3.59, 3.60 and 3.72 MB in one week), so a smaller change
     between two audits is reported as no change. */
  var SAME_WITHIN = 0.05;
  /* With fewer pages in both audits, one noisy page can swing the average. */
  var FEW_MATCHED = 3;
  function fewMatchedNote(matched) {
    return matched > 0 && matched < FEW_MATCHED
      ? "Based on " + matched + " page" + (matched === 1 ? "" : "s") + "; audit more pages, or repeat, to confirm."
      : "";
  }
  function changeKind(before, after) {
    if (!(before > 0)) return "same";
    var r = after / before - 1;
    return Math.abs(r) < SAME_WITHIN ? "same" : r < 0 ? "lighter" : "heavier";
  }

  function compareAudits(beforePages, afterPages) {
    /* Each page at its first-visit weight, as the grade and summaries use:
       its measured first visit, else its last load, else its average. */
    var avg = function (p) {
      if (!p) return 0;
      if (p.cold > 0) return p.cold;
      if (p.lastLoad && p.lastLoad.total > 0) return p.lastLoad.total;
      return p.bytesTotal > 0 ? p.bytesTotal / Math.max(1, p.visits) : 0;
    };
    var index = function (list) {
      var o = {};
      (list || []).forEach(function (p) { o[p.url] = p; });
      return o;
    };
    var b = index(beforePages), a = index(afterPages);
    var urls = Object.keys(b).concat(Object.keys(a).filter(function (u) { return !b[u]; }));
    var rows = urls.map(function (u) {
      var before = avg(b[u]), after = avg(a[u]);
      return {
        url: u,
        before: before,
        after: after,
        change: before && after ? after - before : 0,
        status: !b[u] ? "new" : !a[u] ? "gone" : !before || !after ? "unmeasured" : "both"
      };
    });
    rows.sort(function (x, y) { return x.change - y.change; });
    var both = rows.filter(function (r) { return r.status === "both"; });
    var sum = function (k) { return both.reduce(function (t, r) { return t + r[k]; }, 0); };
    return {
      rows: rows,
      matched: both.length,
      beforeAverage: both.length ? Math.round(sum("before") / both.length) : 0,
      afterAverage: both.length ? Math.round(sum("after") / both.length) : 0
    };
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
    sameSite: sameSite,
    headerBytes: headerBytes,
    FIXED_HEADER_BYTES: FIXED_HEADER_BYTES,
    analysePage: analysePage,
    summariseAudit: summariseAudit,
    RATINGS: RATINGS,
    gradeOf: gradeOf,
    EQUIV: EQUIV,
    equivalents: equivalents,
    formatDistance: formatDistance,
    causes: causes,
    fileLabel: fileLabel,
    compareAudits: compareAudits,
    SAME_WITHIN: SAME_WITHIN,
    changeKind: changeKind,
    fewMatchedNote: fewMatchedNote,
    weightedGrid: weightedGrid,
    budgetStatus: budgetStatus,
    annualEstimate: annualEstimate,
    opsKwh: opsKwh,
    HEAVY_IMAGE_BYTES: HEAVY_IMAGE_BYTES,
    LEGACY_IMAGE_BYTES: LEGACY_IMAGE_BYTES,
    freshEntries: freshEntries,
    cumulativeBytes: cumulativeBytes,
    summariseLedger: summariseLedger
  };

  root.CR_MODEL = api;

  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
