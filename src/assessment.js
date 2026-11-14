/* ============================================================================
   assessment.js — Carbon Readout v8.14.0

   FILLS THE DASHBOARD FROM THE PAGE LEDGER.

   WHAT CHANGED IN 8.14.0 — the dashboard answers "what does visiting this page
   cost on average", not "what did it weigh last time"

   Caching makes those two questions different. A cold first visit transfers
   megabytes; a warm revisit transfers almost nothing. The ledger now keeps a
   running sum per page (bytesTotal) and every visit count, so:

     Average per visit = bytesTotal ÷ visits

   Visits is the denominator, not measuredLoads, because a cache-served visit
   is still a visit and in this byte model it costs nothing over the network.
   Excluding those would report the cold-load price as if it were typical.

   The page table therefore shows BOTH, side by side, because they answer
   different questions:
     Weight      the last measured load   — what a new visitor pays
     Avg visit   cumulative ÷ visits      — what a visit costs you in practice

   Only one carbon figure appears, in the top card, computed from the per-visit
   average. A carbon column per row would be a constant multiple of a byte
   column at fixed grid intensity — the same number twice in two units — so the
   table stays in bytes and the carbon lives where the headline is.

   WHAT CHANGED IN 8.13.0 — pages that transfer nothing measurable
   A page served entirely from cache has no byte figure. Those rows count in the
   page and visit totals, appear in the table as "not measured", and are
   excluded from averages rather than counted as zero.

   WHAT CHANGED IN 8.12.0
   • One "Webpage" column: host and path together, host muted.
   • The scope line reports the OPEN PAGE as pending, because a page is only
     written to the ledger when you leave it.

   PERIOD filters which pages appear. Visits and the running sum are lifetime
   figures per page, so a page seen twice last month and once today carries all
   three visits into a seven-day window.
   ========================================================================= */

var KWH_OPS = 0.194; // operational: 0.055 + 0.059 + 0.080
var DAY_MS = 86400000;
var DEFAULT_GRID = 494;

var TYPE_LABEL = {
  image: "Images",
  script: "JavaScript",
  css: "CSS",
  font: "Fonts",
  media: "Media",
  doc: "Documents",
  xhr: "XHR / fetch",
  beacon: "Beacons",
  other: "Other"
};

var TYPE_ORDER = [
  "image", "script", "css", "font", "media", "doc", "xhr", "beacon", "other"
];

var $ = function (id) { return document.getElementById(id); };

var allPages = [];
var filteredPages = [];
var periodDays = 0;
var grid = DEFAULT_GRID;
var gridIsUserSet = false;
var workerVersion = "";

/* The page you are looking at, as the worker last reported it. Used ONLY to say
   that something is pending — never added to any total. */
var openPage = { host: "", path: "", bytes: 0 };

/* --- formatting ---------------------------------------------------------- */

function fmtInt(n) {
  return (Math.round(n) || 0).toLocaleString("en-US");
}

function fmtBytes(b) {
  var n = Math.abs(b || 0);
  if (n < 1000) return Math.round(n) + " B";
  if (n < 1e6) return (n / 1e3).toFixed(0) + " KB";
  if (n < 1e9) return (n / 1e6).toFixed(2) + " MB";
  return (n / 1e9).toFixed(2) + " GB";
}

function fmtMass(grams) {
  if (grams === null || !isFinite(grams)) return "—";
  if (grams < 1) return (grams * 1000).toFixed(1) + " mg";
  if (grams < 1000) return grams.toFixed(1) + " g";
  return (grams / 1000).toFixed(2) + " kg";
}

function fmtDay(ms) {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleDateString("en-GB", {
      day: "numeric", month: "short", year: "numeric"
    });
  } catch (e) {
    return "—";
  }
}

function shortPath(url) {
  try {
    var u = new URL(url);
    return (u.pathname || "/") + (u.search || "");
  } catch (e) {
    return String(url).slice(0, 60);
  }
}

/* --- per-page arithmetic -------------------------------------------------
   Three numbers, carefully distinguished:

     lastBytes   the most recent load that produced a weight — a new visitor
     cumulative  the running sum of every measured load
     visits      every page view, cache-served ones included

   Average per visit is cumulative ÷ visits. Records written before v8.14.0
   carry no cumulative field, so it is reconstructed from the last weight rather
   than treated as zero.
   ---------------------------------------------------------------------- */

function lastBytes(p) {
  return p.bytes || 0;
}

function cumulativeBytes(p) {
  if (typeof p.bytesTotal === "number") return p.bytesTotal;
  return lastBytes(p); // pre-8.14 record: one measurement, no history
}

function visitCount(p) {
  return p.visits || 0;
}

function measuredLoads(p) {
  if (typeof p.measuredLoads === "number") return p.measuredLoads;
  return lastBytes(p) > 0 ? 1 : 0;
}

/* What a visit costs in practice. Returns null when nothing was ever measured,
   so the caller can print "not measured" instead of a misleading 0. */
function averagePerVisit(p) {
  var cum = cumulativeBytes(p);
  var v = visitCount(p);
  if (!cum || !v) return null;
  return cum / v;
}

function isMeasured(p) {
  return cumulativeBytes(p) > 0;
}

/* --- the model -----------------------------------------------------------
   One conversion: bytes → GB → kWh → grams. Grid intensity is the only input,
   applied at display time so changing it re-renders without re-reading anything.
   ---------------------------------------------------------------------- */

function gramsFor(bytes, gridIntensity) {
  if (!bytes) return 0;
  return (bytes / 1e9) * KWH_OPS * (gridIntensity || DEFAULT_GRID);
}

/* --- filtering and aggregation ------------------------------------------- */

function filterByPeriod(pages, days) {
  if (!days) return pages.slice();
  var cutoff = Date.now() - days * DAY_MS;
  return pages.filter(function (p) {
    return (p.lastSeen || 0) >= cutoff;
  });
}

function aggregate(pages) {
  var hosts = {};
  var cumulative = 0;
  var visits = 0;
  var measured = 0;
  var unmeasured = 0;
  var oldest = 0;
  var newest = 0;

  for (var i = 0; i < pages.length; i++) {
    var p = pages[i];
    if (p.host) hosts[p.host] = true;
    visits += visitCount(p);

    if (isMeasured(p)) {
      cumulative += cumulativeBytes(p);
      measured += 1;
    } else {
      unmeasured += 1;
    }

    if (p.firstSeen && (!oldest || p.firstSeen < oldest)) oldest = p.firstSeen;
    if (p.lastSeen && p.lastSeen > newest) newest = p.lastSeen;
  }

  return {
    pages: pages.length,
    measuredPages: measured,
    unmeasuredPages: unmeasured,
    visits: visits,
    sites: Object.keys(hosts).length,
    cumulativeBytes: cumulative,
    /* Per visit, over every view — the headline figure. */
    averageBytes: visits ? Math.round(cumulative / visits) : 0,
    oldest: oldest,
    newest: newest,
    hosts: hosts
  };
}

/* Type totals from the CUMULATIVE split, so the bars describe the same history
   the average does rather than only the newest load. */
function byType() {
  var out = {};
  for (var i = 0; i < filteredPages.length; i++) {
    var p = filteredPages[i];
    var types = p.typesTotal || p.types || {};
    for (var t in types) {
      if (!Object.prototype.hasOwnProperty.call(types, t)) continue;
      out[t] = (out[t] || 0) + types[t];
    }
  }
  return out;
}

/* --- rendering ----------------------------------------------------------- */

function setCard(el, value, unit) {
  if (value === null || value === undefined) {
    el.className = "v missing";
    el.textContent = "—";
    return;
  }
  el.className = "v";
  el.innerHTML = value + (unit ? ' <span class="u">' + unit + "</span>" : "");
}

function renderScope(total, current) {
  var el = $("scope");
  var label = periodDays ? "Last " + periodDays + " days" : "All time";

  if (!total.pages && !openPage.bytes) {
    el.innerHTML = "<strong>" + label + "</strong> \u00b7 no pages recorded yet";
    return;
  }

  var parts = [
    "<strong>" + label + "</strong>",
    fmtInt(current.pages) + (current.pages === 1 ? " page" : " pages"),
    fmtInt(current.sites) + (current.sites === 1 ? " website" : " websites"),
    fmtInt(current.visits) + (current.visits === 1 ? " visit" : " visits")
  ];

  if (total.oldest) parts.push("recording since " + fmtDay(total.oldest));
  if (periodDays && total.pages !== current.pages) {
    parts.push(fmtInt(total.pages) + " pages held in total");
  }

  var html = parts.join(" \u00b7 ");

  if (current.unmeasuredPages > 0) {
    html +=
      "<br /><span class=\"pending\">" +
      fmtInt(current.unmeasuredPages) +
      (current.unmeasuredPages === 1
        ? " page transferred nothing measurable and is excluded from the average"
        : " pages transferred nothing measurable and are excluded from the average") +
      " \u2014 typically a page served from cache.</span>";
  }

  if (openPage.host && openPage.bytes > 0) {
    html +=
      "<br /><span class=\"pending\">" +
      (openPage.host + (openPage.path || "/")) +
      " is open and not yet counted \u2014 a page is recorded when you leave it.</span>";
  }

  el.innerHTML = html;
}

function renderTypeBars() {
  var container = $("type-bars");
  container.textContent = "";

  var types = byType();
  var total = 0;
  for (var k in types) {
    if (Object.prototype.hasOwnProperty.call(types, k)) total += types[k];
  }

  if (!total) {
    var e = document.createElement("div");
    e.className = "empty";
    e.textContent = "Nothing measured in this period.";
    container.appendChild(e);
    return;
  }

  TYPE_ORDER
    .filter(function (t) { return types[t]; })
    .map(function (t) { return { t: t, bytes: types[t], share: types[t] / total }; })
    .sort(function (a, b) { return b.bytes - a.bytes; })
    .forEach(function (r, idx) {
      var wrap = document.createElement("div");
      wrap.className = "bar";

      var head = document.createElement("div");
      head.className = "barhead";

      var left = document.createElement("span");
      left.className = "lbl";
      left.textContent = TYPE_LABEL[r.t] || r.t;

      var right = document.createElement("span");
      right.textContent = fmtBytes(r.bytes) + " · " + (r.share * 100).toFixed(0) + "%";

      head.appendChild(left);
      head.appendChild(right);

      var track = document.createElement("div");
      track.className = "track";
      var fill = document.createElement("div");
      fill.className = "fill" + (idx === 1 ? " m2" : idx === 2 ? " m3" : idx > 2 ? " m4" : "");
      fill.style.width = Math.max(2, r.share * 100) + "%";
      track.appendChild(fill);

      wrap.appendChild(head);
      wrap.appendChild(track);
      container.appendChild(wrap);
    });
}

function renderRecs(agg) {
  var container = $("recs");
  container.textContent = "";

  var types = byType();
  var total = 0;
  for (var k in types) {
    if (Object.prototype.hasOwnProperty.call(types, k)) total += types[k];
  }

  function share(t) { return total ? (types[t] || 0) / total : 0; }

  var items = [];

  if (!agg.measuredPages) {
    items.push({
      title: "Nothing to recommend yet",
      why: "Recommendations follow measured byte shares. Browse a few sites and leave the pages — a page is recorded when you navigate away from it — and this section fills itself.",
      impact: "No pages measured",
      tag: "None", cls: "low"
    });
  } else {
    if (share("image") >= 0.4) {
      items.push({
        title: "Re-encode and resize the image payload",
        why: "Images are the largest share of bytes by a wide margin. Serve correctly sized images, prefer AVIF or WebP, and lazy-load anything below the fold.",
        impact: "Images: " + (share("image") * 100).toFixed(0) + "% of " +
          fmtBytes(total) + " measured",
        tag: "High", cls: "high"
      });
    } else if (share("image") > 0.15) {
      items.push({
        title: "Check image sizing",
        why: "Images are a meaningful share but not dominant. Worth a pass on the heaviest pages rather than a site-wide re-encode.",
        impact: "Images: " + (share("image") * 100).toFixed(0) + "% of " + fmtBytes(total),
        tag: "Medium", cls: "med"
      });
    }

    if (share("script") >= 0.3) {
      items.push({
        title: "Audit third-party scripts",
        why: "Scripts are a large share of the payload. Third-party tags — analytics, tag managers, chat widgets — are usually the removable part; first-party bundles are the compressible part.",
        impact: "JavaScript: " + (share("script") * 100).toFixed(0) + "% of " + fmtBytes(total),
        tag: "High", cls: "high"
      });
    }

    if (share("font") >= 0.1) {
      items.push({
        title: "Subset and consolidate fonts",
        why: "Fonts are heavy for what they deliver. Load fewer weights, restrict character sets, and avoid loading the same family twice.",
        impact: "Fonts: " + (share("font") * 100).toFixed(0) + "% of " + fmtBytes(total),
        tag: "Medium", cls: "med"
      });
    }

    if (share("media") >= 0.2) {
      items.push({
        title: "Stop autoplay and defer video",
        why: "Video dominates wherever it appears, and autoplay makes it unavoidable. Load a poster frame and start playback only on intent.",
        impact: "Media: " + (share("media") * 100).toFixed(0) + "% of " + fmtBytes(total),
        tag: "High", cls: "high"
      });
    }

    items.push({
      title: "Set a page weight budget",
      why: "The cheapest permanent saving is a limit nobody is allowed to exceed. Pick a threshold below the current average and fail the build when a page crosses it.",
      impact: "Current average: " + fmtBytes(agg.averageBytes) + " per visit",
      tag: "Medium", cls: "med"
    });

    if (gridIsUserSet) {
      items.push({
        title: "Host where the electricity is cleaner",
        why: "The carbon figure is bytes multiplied by grid intensity. Moving the same pages to a lower-carbon grid cuts the reported footprint without touching a line of code.",
        impact: "Grid set to " + fmtInt(grid) + " gCO\u2082e/kWh",
        tag: "Low", cls: "low"
      });
    }
  }

  items.forEach(function (it) {
    var div = document.createElement("div");
    div.className = "rec";

    var body = document.createElement("div");
    body.className = "body";

    var title = document.createElement("div");
    title.className = "title";
    title.textContent = it.title;

    var why = document.createElement("div");
    why.className = "why";
    why.textContent = it.why;

    var impact = document.createElement("div");
    impact.className = "impact";
    impact.textContent = it.impact;

    body.appendChild(title);
    body.appendChild(why);
    body.appendChild(impact);

    var tag = document.createElement("span");
    tag.className = "tag " + it.cls;
    tag.textContent = it.tag;

    div.appendChild(body);
    div.appendChild(tag);
    container.appendChild(div);
  });
}

function pageCell(url, host) {
  var td = document.createElement("td");
  td.className = "page";
  td.title = url;

  if (host) {
    var h = document.createElement("span");
    h.className = "host";
    h.textContent = host;
    td.appendChild(h);
  }

  var p = document.createElement("span");
  p.className = "path";
  p.textContent = host ? shortPath(url) : url;
  td.appendChild(p);

  return td;
}

function renderPages() {
  var tbody = $("pages");
  tbody.textContent = "";

  /* Ranked by what a visit costs in practice, not by the largest cold load —
     the average is the number a reader can act on. */
  var list = filteredPages.slice().sort(function (a, b) {
    var av = averagePerVisit(a) || 0;
    var bv = averagePerVisit(b) || 0;
    return bv - av;
  }).slice(0, 20);

  if (!list.length) {
    var tr = document.createElement("tr");
    var td = document.createElement("td");
    td.colSpan = 5;
    td.className = "empty";
    td.style.border = "0";
    td.textContent = "No pages recorded in this period.";
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  list.forEach(function (p) {
    var tr = document.createElement("tr");

    tr.appendChild(pageCell(p.url, p.host));

    /* Last measured load — what a first-time visitor transfers. */
    var tdLast = document.createElement("td");
    tdLast.className = "num";
    if (lastBytes(p) > 0) {
      tdLast.textContent = fmtBytes(lastBytes(p));
    } else {
      tdLast.textContent = "not measured";
      tdLast.style.color = "#8b969b";
      tdLast.style.fontWeight = "400";
      tdLast.title = "This page has never produced a byte figure, usually because every load came from cache.";
    }
    tr.appendChild(tdLast);

    /* Average per visit — cumulative ÷ visits, which is the caching-aware figure. */
    var avg = averagePerVisit(p);
    var tdAvg = document.createElement("td");
    tdAvg.className = "num";
    if (avg === null) {
      tdAvg.textContent = "—";
      tdAvg.style.color = "#8b969b";
    } else {
      tdAvg.textContent = fmtBytes(avg);
      tdAvg.title =
        fmtBytes(cumulativeBytes(p)) + " across " + fmtInt(visitCount(p)) +
        (visitCount(p) === 1 ? " visit" : " visits");
    }
    tr.appendChild(tdAvg);

    /* Average carbon per visit, derived from the same average. */
    var tdCO2 = document.createElement("td");
    tdCO2.className = "num";
    if (avg === null) {
      tdCO2.textContent = "—";
      tdCO2.style.color = "#8b969b";
    } else {
      tdCO2.textContent = fmtMass(gramsFor(avg, grid));
      tdCO2.title = "At " + fmtInt(grid) + " gCO\u2082e/kWh, operational energy only.";
    }
    tr.appendChild(tdCO2);

    var tdVisits = document.createElement("td");
    tdVisits.className = "num";
    tdVisits.style.color = "#8b969b";
    tdVisits.textContent = visitCount(p) ? "×" + visitCount(p) : "—";
    tr.appendChild(tdVisits);

    tbody.appendChild(tr);
  });
}

function render() {
  var total = aggregate(allPages);
  filteredPages = filterByPeriod(allPages, periodDays);
  var current = aggregate(filteredPages);

  renderScope(total, current);

  /* THE FOUR CARDS */
  setCard($("v-sites"), current.pages ? fmtInt(current.sites) : null);
  setCard($("v-pages"), current.pages ? fmtInt(current.pages) : null);
  $("f-pages").textContent = current.visits
    ? "Across " + fmtInt(current.visits) +
      (current.visits === 1 ? " visit" : " visits")
    : "Distinct pages";

  setCard(
    $("v-weight"),
    current.measuredPages ? fmtBytes(current.averageBytes) : null
  );

  var perView = current.measuredPages
    ? gramsFor(current.averageBytes, grid)
    : null;
  setCard($("v-carbon"), perView === null ? null : fmtMass(perView));

  /* SUMMARY */
  var summary = $("summary");
  if (!current.pages) {
    summary.innerHTML =
      "No pages recorded in this period. Open a few sites, then leave them \u2014 " +
      "a page is recorded when you navigate away from it or close its tab.";
  } else if (!current.measuredPages) {
    summary.innerHTML =
      "<strong>" + fmtInt(current.pages) + " pages across " +
      fmtInt(current.sites) + " websites, " + fmtInt(current.visits) +
      " visits.</strong> None of those loads transferred a measurable payload — " +
      "usually a cache hit — so there is no average weight to report. Reload a " +
      "page with the cache cleared and it will be measured.";
  } else {
    var heaviest = filteredPages.filter(isMeasured).sort(function (a, b) {
      return (averagePerVisit(b) || 0) - (averagePerVisit(a) || 0);
    })[0];

    var types = byType();
    var typeTotal = 0;
    for (var k in types) {
      if (Object.prototype.hasOwnProperty.call(types, k)) typeTotal += types[k];
    }
    var topType = Object.keys(types).sort(function (a, b) {
      return types[b] - types[a];
    })[0];

    summary.innerHTML =
      "<strong>Across " + fmtInt(current.visits) + " visits to " +
      fmtInt(current.measuredPages) + " measured pages on " +
      fmtInt(current.sites) + " websites, a visit averages " +
      fmtBytes(current.averageBytes) + " \u2014 about " + fmtMass(perView) +
      " of CO\u2082e at " + fmtInt(grid) + " gCO\u2082e/kWh.</strong> " +
      "That figure already reflects caching: a first visit transfers more, a " +
      "return visit less, and the average is the blend. " +
      (current.unmeasuredPages
        ? fmtInt(current.unmeasuredPages) + " further " +
          (current.unmeasuredPages === 1 ? "page" : "pages") +
          " never produced a byte figure and " +
          (current.unmeasuredPages === 1 ? "is" : "are") +
          " excluded. "
        : "") +
      (topType
        ? (TYPE_LABEL[topType] || topType) + " account for " +
          ((types[topType] / typeTotal) * 100).toFixed(0) + "% of measured bytes. "
        : "") +
      (heaviest
        ? "The most expensive page per visit is " + shortPath(heaviest.url) +
          " at " + fmtBytes(averagePerVisit(heaviest)) + "."
        : "");
  }

  /* META */
  $("meta").innerHTML = current.pages
    ? (periodDays ? "Last " + periodDays + " days" : "All time") +
      " \u00b7 measured " + fmtDay(current.newest) +
      " \u00b7 " + fmtInt(grid) + " gCO\u2082e/kWh" +
      (workerVersion ? " \u00b7 worker " + workerVersion : "")
    : "No pages recorded yet \u00b7 " + fmtDay(Date.now());

  renderTypeBars();
  renderRecs(current);
  renderPages();
}

/* --- talking to the worker ----------------------------------------------- */

function fetchFromExtension() {
  chrome.runtime.sendMessage({ type: "assessment" }, function (res) {
    if (chrome.runtime.lastError || !res) return; // worker asleep; poll retries

    if (res.settings && !gridIsUserSet) {
      var g = Number(res.settings.grid);
      if (g > 0) {
        grid = g;
        $("grid").value = g;
      }
    }

    workerVersion = res.workerVersion || "";
    allPages = Array.isArray(res.pages) ? res.pages : [];
    openPage = res.openPage || { host: "", path: "", bytes: 0 };
    render();
  });
}

/* --- wiring -------------------------------------------------------------- */

$("grid").addEventListener("input", function () {
  var v = Number($("grid").value);
  if (!isFinite(v) || v < 1) return;
  grid = Math.min(1200, v);
  gridIsUserSet = true;
  render();
});

$("grid").addEventListener("change", function () {
  var v = Math.min(1200, Math.max(1, Number($("grid").value) || DEFAULT_GRID));
  grid = v;
  gridIsUserSet = true;
  $("grid").value = v;
  chrome.runtime.sendMessage({ type: "save-settings", settings: { grid: v } });
  render();
});

$("period").addEventListener("change", function () {
  periodDays = Number($("period").value) || 0;
  chrome.storage.local.set({ assessmentPeriodDays: periodDays });
  render();
});

/* Clear wipes the LEDGER, not just the view. It goes through the worker because
   the worker holds the pages in chrome.storage.local.pages and caches them in
   memory — clearing storage directly would be overwritten on the next tick.
   There is no undo, which is why the button is styled as destructive. */
$("clear").addEventListener("click", function () {
  chrome.runtime.sendMessage({ type: "clear-pages" }, function () {
    allPages = [];
    render();
    setTimeout(fetchFromExtension, 400);
  });
});

$("refresh").addEventListener("click", fetchFromExtension);
$("print").addEventListener("click", function () { window.print(); });

/* --- polling -------------------------------------------------------------
   3s keeps the worker mostly asleep and still shows a page landing shortly
   after you navigate away from it.
   ---------------------------------------------------------------------- */

var timer = null;

function start() {
  if (timer) return;
  fetchFromExtension();
  timer = setInterval(function () {
    if (document.visibilityState === "visible") fetchFromExtension();
  }, 3000);
}

function stop() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

document.addEventListener("visibilitychange", function () {
  if (document.visibilityState === "visible") start();
  else stop();
});

/* --- boot ---------------------------------------------------------------- */

$("grid").value = DEFAULT_GRID;

chrome.storage.local.get({ assessmentPeriodDays: 0 }, function (local) {
  periodDays = Number(local.assessmentPeriodDays) || 0;
  $("period").value = String(periodDays);
  render();
  start();
});
