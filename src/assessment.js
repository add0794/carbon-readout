/* ============================================================================
   assessment.js — Carbon Readout

   The dashboard, fed by the ledger and the tabs still open. Runs after
   model.js, which owns the arithmetic and the average rule so this page and
   the panel cannot disagree.

   PERIOD filters the ledger by its per-day totals, not open tabs — an open tab
   is now by definition.
   ========================================================================= */

var M = globalThis.CR_MODEL;
var DAY_MS = 86400000;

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

var allPages = [];      // the ledger
var openTabs = [];      // open tabs, from background.js
var merged = [];        // ledger + open, unioned by URL
var periodDays = 0;
var grid = M.DEFAULT_GRID;
var embodied = false;
var gridIsUserSet = false;
var workerVersion = "";
var historyMode = "pages";

/* --- formatting ---------------------------------------------------------- */

function fmtInt(n) {
  return (Math.round(n) || 0).toLocaleString("en-US");
}

var fmtBytes = M.formatBytes;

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

function shortLabel(url, host) {
  var h = host || "";
  var p = shortPath(url);
  if (!h) return p;
  return h + (p === "/" ? "/" : p);
}

/* --- the arithmetic, from model.js -------------------------------------- */

function co2(bytes) {
  return M.co2(bytes, grid, embodied);
}

function visitCount(p) {
  return p.visits || 0;
}

/* A page's bytes, visits and types within the period. With no period, or for a
   record written before per-day totals existed, the all-time figures stand. */
function inPeriod(p, cutoff, cutoffDay) {
  var all = {
    bytesTotal: M.cumulativeBytes(p),
    visits: visitCount(p),
    types: p.typesTotal || p.types || {}
  };
  if (!cutoff) return all;
  if (!p.days) return (p.lastSeen || 0) < cutoff ? null : all;

  var out = { bytesTotal: 0, visits: 0, types: {} };
  for (var d in p.days) {
    if (!Object.prototype.hasOwnProperty.call(p.days, d) || d < cutoffDay) continue;
    var day = p.days[d] || {};
    out.bytesTotal += day.bytes || 0;
    out.visits += day.visits || 0;
    var dt = day.types || {};
    for (var t in dt) {
      if (Object.prototype.hasOwnProperty.call(dt, t)) {
        out.types[t] = (out.types[t] || 0) + dt[t];
      }
    }
  }
  return out.visits ? out : null;
}

/* --- merging the ledger with open tabs ----------------------------------
   The ledger records a visit when the page is LEFT, so an open tab is always a
   visit the ledger has not counted yet: it adds its bytes and one visit,
   whether or not its URL is already a ledger row. Unions over both, so a URL
   appears once.
   ---------------------------------------------------------------------- */

function buildMerged() {
  var cutoff = periodDays ? Date.now() - periodDays * DAY_MS : 0;
  var cutoffDay = cutoff ? M.dayKey(cutoff) : "";

  var byUrl = {};
  var order = [];

  for (var i = 0; i < allPages.length; i++) {
    var p = allPages[i];
    var span = inPeriod(p, cutoff, cutoffDay);
    if (!span) continue;

    byUrl[p.url] = {
      url: p.url,
      host: p.host,
      bytes: p.bytes || 0,
      bytesTotal: span.bytesTotal,
      visits: span.visits,
      types: span.types,
      inLedger: true,
      isOpen: false,
      openBytes: 0
    };
    order.push(p.url);
  }

  /* Open tabs never qualify a row out of the period: they are live now. */
  for (var j = 0; j < openTabs.length; j++) {
    var t = openTabs[j];
    var existing = byUrl[t.url];

    if (existing) {
      /* Two tabs on one URL are two visits in progress. */
      existing.visits += 1;
      existing.openBytes += t.bytes || 0;
      existing.isOpen = true;
    } else {
      byUrl[t.url] = {
        url: t.url,
        host: t.host,
        bytes: 0,
        bytesTotal: 0,
        visits: 1,
        types: {},
        inLedger: false,
        isOpen: true,
        openBytes: t.bytes || 0
      };
      order.push(t.url);
    }
  }

  merged = order.map(function (u) { return byUrl[u]; });
  return merged;
}

/* model.summariseLedger applies the denominator rule; merged rows carry
   openBytes, which it counts. This adds only what is open. */
function aggregate() {
  var agg = M.summariseLedger(merged);
  agg.openPages = 0;
  agg.openBytes = 0;
  for (var i = 0; i < merged.length; i++) {
    if (!merged[i].isOpen) continue;
    agg.openPages += 1;
    agg.openBytes += merged[i].openBytes;
  }
  return agg;
}

function byType() {
  var out = {};
  for (var i = 0; i < merged.length; i++) {
    var types = merged[i].types || {};
    for (var t in types) {
      if (!Object.prototype.hasOwnProperty.call(types, t)) continue;
      out[t] = (out[t] || 0) + types[t];
    }
  }
  return out;
}

function typeTotal() {
  var types = byType();
  var total = 0;
  for (var k in types) {
    if (Object.prototype.hasOwnProperty.call(types, k)) total += types[k];
  }
  return total;
}

/* --- rendering ---------------------------------------------------------- */

/* Bold lead, plain rest, as text: the summary quotes visited URLs, which must
   never be parsed as HTML. */
function setLead(el, lead, rest) {
  var strong = document.createElement("strong");
  strong.textContent = lead;
  el.textContent = "";
  el.appendChild(strong);
  el.appendChild(document.createTextNode(rest ? " " + rest : ""));
}

function setCard(el, value, unit) {
  if (value === null || value === undefined) {
    el.className = "v missing";
    el.textContent = "—";
    return;
  }
  el.className = "v";
  el.innerHTML = value + (unit ? ' <span class="u">' + unit + "</span>" : "");
}

function renderScope(agg) {
  var el = $("scope");
  var label = periodDays ? "Last " + periodDays + " days" : "All time";

  if (!agg.pages) {
    el.innerHTML =
      "<strong>" + label + "</strong> · nothing recorded yet. " +
      (historyMode === "pages" || historyMode === "sites"
        ? "Browse a few sites, then leave them — a page is recorded when you " +
          "navigate away or close its tab."
        : "Page history is off. Turn it on in the side panel (⌘⇧E) under " +
          "Settings → Page history.");
    return;
  }

  var parts = [
    "<strong>" + label + "</strong>",
    fmtInt(agg.pages) + (agg.pages === 1 ? " page" : " pages"),
    fmtInt(agg.sites) + (agg.sites === 1 ? " website" : " websites"),
    fmtInt(agg.visits) + (agg.visits === 1 ? " visit" : " visits")
  ];

  var html = parts.join(" · ");

  /* A phrase that names no cause reads as breakage. Name the cause, and keep
     the count in the sentence rather than in grey text below it. */
  if (agg.unmeasuredPages > 0) {
    html +=
      '<br /><span class="pending pending-strong">' +
      fmtInt(agg.unmeasuredPages) +
      (agg.unmeasuredPages === 1
        ? " page transferred nothing measurable"
        : " pages transferred nothing measurable") +
      " and " +
      (agg.unmeasuredPages === 1 ? "is" : "are") +
      " excluded from the average — usually a page served from cache." +
      "</span>";
  }

  if (agg.openPages > 0) {
    html +=
      '<br /><span class="pending">' +
      fmtInt(agg.openPages) +
      (agg.openPages === 1 ? " page is" : " pages are") +
      " still open, contributing " + fmtBytes(agg.openBytes) +
      " so far. Those figures move until you navigate away or close the tab." +
      "</span>";
  }

  el.innerHTML = html;
}

function renderMethod() {
  $("formula").textContent = "CO₂e = " + M.formula(grid, embodied);

  var custom = grid !== M.DEFAULT_GRID;
  $("caveat").textContent =
    M.METHOD + ". Energy intensity " + M.KWH_OPS + " kWh/GB operational" +
    (embodied
      ? " plus " + M.KWH_EMB + " kWh/GB embodied (manufacturing, always at the " +
        M.GLOBAL_GRID + " gCO₂e/kWh global average), as set in the panel"
      : ", embodied energy excluded (the panel switch adds " + M.KWH_EMB + ")") +
    "; grid intensity " + fmtInt(grid) + " gCO₂e/kWh" +
    (custom ? " (your setting)" : " (" + M.GRID_SOURCE + ")") +
    ". Boundary: " + (embodied ? "operational and embodied energy" : "operational energy only") +
    ". CPU and GPU work, green hosting, streaming without a stated size, and " +
    "bytes from blocked or unmeasured third parties are excluded, so real " +
    "figures are likely higher.";
}

function renderTypeBars() {
  var container = $("type-bars");
  container.textContent = "";

  var types = byType();
  var total = typeTotal();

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
      right.textContent =
        fmtBytes(r.bytes) + " · " + (r.share * 100).toFixed(0) + "%";

      head.appendChild(left);
      head.appendChild(right);

      var track = document.createElement("div");
      track.className = "track";
      var fill = document.createElement("div");
      fill.className =
        "fill" + (idx === 1 ? " m2" : idx === 2 ? " m3" : idx > 2 ? " m4" : "");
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
  var total = typeTotal();

  function share(t) { return total ? (types[t] || 0) / total : 0; }

  var items = [];
  var avgReady = agg.averageReady;

  if (!agg.measuredPages) {
    items.push({
      title: "Nothing to recommend yet",
      why: "Recommendations follow measured byte shares. Browse a few sites and " +
        "leave the pages — a page is recorded when you navigate away from it — " +
        "and this section fills itself.",
      impact: "No pages measured",
      tag: "None", cls: "low"
    });
  } else {
    if (share("image") >= 0.4) {
      items.push({
        title: "Re-encode and resize the image payload",
        why: "Images are the largest share of bytes by a wide margin. Serve " +
          "correctly sized images, prefer AVIF or WebP, and lazy-load anything " +
          "below the fold.",
        impact: "Images: " + (share("image") * 100).toFixed(0) + "% of " +
          fmtBytes(total) + " measured",
        tag: "High", cls: "high"
      });
    } else if (share("image") > 0.15) {
      items.push({
        title: "Check image sizing",
        why: "Images are a meaningful share but not dominant. Worth a pass on " +
          "the heaviest pages rather than a site-wide re-encode.",
        impact: "Images: " + (share("image") * 100).toFixed(0) + "% of " +
          fmtBytes(total),
        tag: "Medium", cls: "med"
      });
    }

    if (share("script") >= 0.3) {
      items.push({
        title: "Audit third-party scripts",
        why: "Scripts are a large share of the payload. Third-party tags — " +
          "analytics, tag managers, chat widgets — are usually the removable " +
          "part; first-party bundles are the compressible part.",
        impact: "JavaScript: " + (share("script") * 100).toFixed(0) + "% of " +
          fmtBytes(total),
        tag: "High", cls: "high"
      });
    }

    if (share("font") >= 0.1) {
      items.push({
        title: "Subset and consolidate fonts",
        why: "Fonts are heavy for what they deliver. Load fewer weights, " +
          "restrict character sets, and avoid loading the same family twice.",
        impact: "Fonts: " + (share("font") * 100).toFixed(0) + "% of " +
          fmtBytes(total),
        tag: "Medium", cls: "med"
      });
    }

    if (share("media") >= 0.2) {
      items.push({
        title: "Stop autoplay and defer video",
        why: "Video dominates wherever it appears, and autoplay makes it " +
          "unavoidable. Load a poster frame and start playback only on intent.",
        impact: "Media: " + (share("media") * 100).toFixed(0) + "% of " +
          fmtBytes(total),
        tag: "High", cls: "high"
      });
    }

    items.push({
      title: "Set a page weight budget",
      why: "The cheapest permanent saving is a limit nobody is allowed to " +
        "exceed. Pick a threshold below the current average and fail the build " +
        "when a page crosses it.",
      impact: avgReady
        ? "Current average: " + fmtBytes(agg.averageBytes) + " per measured visit"
        : "Average appears at " + M.MIN_MEASURED_PAGES + " measured pages",
      tag: "Medium", cls: "med"
    });

    if (grid !== M.DEFAULT_GRID) {
      items.push({
        title: "Host where the electricity is cleaner",
        why: "The carbon figure is bytes multiplied by grid intensity. Moving " +
          "the same pages to a lower-carbon grid cuts the reported footprint " +
          "without touching a line of code.",
        impact: "Grid set to " + fmtInt(grid) + " gCO₂e/kWh",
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

  var list = merged.slice().sort(function (a, b) {
    return (b.bytesTotal + b.openBytes) - (a.bytesTotal + a.openBytes);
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

    /* Last measured load. An open page that has never been left shows a dash. */
    var tdLast = document.createElement("td");
    tdLast.className = "num";
    if (p.bytes > 0) {
      tdLast.textContent = fmtBytes(p.bytes);
    } else {
      tdLast.textContent = p.isOpen ? "open" : "not measured";
      tdLast.style.color = "#8b969b";
      tdLast.style.fontWeight = "400";
      tdLast.title = p.isOpen
        ? "Still open, so this load has not been recorded yet."
        : "Every load of this page came from cache; nothing crossed the network.";
    }
    tr.appendChild(tdLast);

    /* A page whose bytes total is zero contributes neither bytes nor a divisor. */
    var cumulative = p.bytesTotal + p.openBytes;
    var divisor = cumulative > 0 ? Math.max(1, p.visits) : null;
    var avg = divisor ? cumulative / divisor : null;

    var tdAvg = document.createElement("td");
    tdAvg.className = "num";
    if (avg === null) {
      tdAvg.textContent = "—";
      tdAvg.style.color = "#8b969b";
    } else {
      tdAvg.textContent = fmtBytes(avg);
      tdAvg.title =
        fmtBytes(cumulative) + " ÷ " + fmtInt(divisor) +
        (divisor === 1 ? " visit" : " visits") +
        (p.isOpen ? " (includes " + fmtBytes(p.openBytes) + " still in flight)" : "");
    }
    tr.appendChild(tdAvg);

    var tdCO2 = document.createElement("td");
    tdCO2.className = "num";
    if (avg === null) {
      tdCO2.textContent = "—";
      tdCO2.style.color = "#8b969b";
    } else {
      tdCO2.textContent = fmtMass(co2(avg));
      tdCO2.title =
        "At " + fmtInt(grid) + " gCO₂e/kWh, " +
        (embodied ? "operational + embodied energy." : "operational energy only.");
    }
    tr.appendChild(tdCO2);

    var tdVisits = document.createElement("td");
    tdVisits.className = "num";
    tdVisits.style.color = "#8b969b";
    tdVisits.textContent = p.visits ? "×" + p.visits : "—";
    tdVisits.title = p.isOpen
      ? "Includes the visit in progress."
      : "Every load, cache hits included.";
    tr.appendChild(tdVisits);

    tbody.appendChild(tr);
  });
}

/* The tester inferred "Last load" and "Avg / visit" unaided and asked only for
   a line on the third. All three are defined here, and the middle one must
   describe the rule the code actually applies. */
function renderDefinitions() {
  $("note-col").textContent =
    "Last load — the full download on the most recent measured visit. " +
    "Avg / visit — everything the page has transferred ÷ the visits that " +
    "produced bytes; a cache-served revisit transfers nothing and lowers it. " +
    "CO₂e / visit — that average at your grid setting, " +
    (embodied ? "operational + embodied energy." : "operational energy only.") +
    " Visits — every load, cache hits included.";
}

/* The label agrees with the noun. "JavaScript accounts", "Images account". */
function typeShareSentence(types, total) {
  var topType = Object.keys(types).sort(function (a, b) {
    return types[b] - types[a];
  })[0];
  if (!topType || !total) return "";

  var label = TYPE_LABEL[topType] || topType;
  var pct = ((types[topType] / total) * 100).toFixed(0);
  var isPlural = /s$/.test(label);
  return label + (isPlural ? " account for " : " accounts for ") + pct +
    "% of measured bytes. ";
}

function render() {
  buildMerged();
  var agg = aggregate();

  renderScope(agg);
  renderMethod();

  var avgReady = agg.averageReady;
  var perView = avgReady ? co2(agg.averageBytes) : null;

  setCard($("v-sites"), agg.pages ? fmtInt(agg.sites) : null);
  setCard($("v-pages"), agg.pages ? fmtInt(agg.pages) : null);
  $("f-pages").textContent = agg.visits
    ? "Across " + fmtInt(agg.visits) +
      (agg.visits === 1 ? " visit" : " visits") +
      (agg.openPages ? " · " + fmtInt(agg.openPages) + " open" : "")
    : "Distinct pages";

  setCard($("v-weight"), avgReady ? fmtBytes(agg.averageBytes) : null);
  $("f-weight").textContent = avgReady
    ? "Per measured visit"
    : "Appears at " + M.MIN_MEASURED_PAGES + " measured pages (" +
      fmtInt(agg.measuredPages) + " so far)";

  setCard($("v-carbon"), perView === null ? null : fmtMass(perView));
  $("f-carbon").textContent = avgReady
    ? "At " + fmtInt(grid) + " gCO₂e/kWh"
    : "Same threshold";

  $("clear").disabled = !allPages.length;
  $("export-csv").disabled = !agg.pages;
  $("export-json").disabled = !agg.pages;

  /* SUMMARY */
  var summary = $("summary");

  if (!agg.pages) {
    setLead(summary, "Nothing recorded yet.",
      "Open a few sites, then leave them — a page is recorded when you " +
      "navigate away from it or close its tab.");
  } else if (!agg.measuredPages) {
    setLead(summary,
      fmtInt(agg.pages) + " pages across " + fmtInt(agg.sites) +
      " websites, " + fmtInt(agg.visits) + " visits.",
      "None of those loads transferred a measurable payload — usually a cache " +
      "hit — so there is no average weight to report.");
  } else {
    var heaviest = merged.slice().sort(function (a, b) {
      var av = a.visits ? (a.bytesTotal + a.openBytes) / a.visits : 0;
      var bv = b.visits ? (b.bytesTotal + b.openBytes) / b.visits : 0;
      return bv - av;
    })[0];

    var types = byType();
    var total = typeTotal();

    var lead = avgReady
      ? "a visit averages " + fmtBytes(agg.averageBytes) + " — about " +
        fmtMass(perView) + " of CO₂e at " + fmtInt(grid) + " gCO₂e/kWh."
      : "the average appears once " + M.MIN_MEASURED_PAGES +
        " pages have been measured (" + fmtInt(agg.measuredPages) + " so far).";

    setLead(summary,
      "Across " + fmtInt(agg.visits) + " visits to " +
      fmtInt(agg.measuredPages) + " measured pages on " +
      fmtInt(agg.sites) + " websites, " + lead,
      "A page whose loads all came from cache contributes no bytes and no " +
      "divisor, so it cannot pull the average down. " +
      (agg.openPages
        ? "Includes " + fmtInt(agg.openPages) +
          (agg.openPages === 1 ? " page" : " pages") +
          " still open, so it will move as those tabs fetch more. "
        : "") +
      (agg.unmeasuredPages
        ? fmtInt(agg.unmeasuredPages) + " further " +
          (agg.unmeasuredPages === 1 ? "page" : "pages") +
          " never produced a byte figure and " +
          (agg.unmeasuredPages === 1 ? "is" : "are") + " excluded. "
        : "") +
      typeShareSentence(types, total) +
      (heaviest
        ? "The heaviest page per visit is " +
          shortLabel(heaviest.url, heaviest.host) + " at " +
          fmtBytes((heaviest.bytesTotal + heaviest.openBytes) /
            (heaviest.visits || 1)) + "."
        : ""));
  }

  /* META */
  $("meta").textContent = agg.pages
    ? (periodDays ? "Last " + periodDays + " days" : "All time") +
      " · " + fmtInt(grid) + " gCO₂e/kWh" +
      (embodied ? " · operational + embodied" : " · operational only") +
      (agg.openPages ? " · includes " + fmtInt(agg.openPages) + " open" : "") +
      (workerVersion ? " · worker " + workerVersion : "")
    : "No pages recorded yet · " + fmtDay(Date.now());

  renderTypeBars();
  renderRecs(agg);
  renderPages();
  renderDefinitions();
}

/* --- talking to the worker ----------------------------------------------- */

function fetchFromExtension() {
  chrome.runtime.sendMessage({ type: "assessment" }, function (res) {
    if (chrome.runtime.lastError || !res) return; // worker asleep; poll retries

    if (res.settings) {
      /* Honouring the embodied switch is what stops this page disagreeing with
         the panel when the switch is on. */
      embodied = Boolean(res.settings.embodied);
      historyMode = res.settings.history || "unset";

      if (!gridIsUserSet) {
        var g = Number(res.settings.grid);
        if (g > 0) {
          grid = g;
          $("grid").value = g;
        }
      }
    }

    workerVersion = res.workerVersion || "";
    allPages = Array.isArray(res.pages) ? res.pages : [];
    openTabs = Array.isArray(res.open) ? res.open : [];
    render();
  });
}

/* --- wiring -------------------------------------------------------------- */

$("grid").addEventListener("input", function () {
  var v = Number($("grid").value);
  if (!isFinite(v) || v < 1) return;
  grid = Math.min(M.MAX_GRID, v);
  gridIsUserSet = true;
  render();
});

$("grid").addEventListener("change", function () {
  var v = Math.min(M.MAX_GRID, Math.max(1, Number($("grid").value) || M.DEFAULT_GRID));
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

/* Clear wipes the LEDGER, not just the view, and it goes through the worker
   because the worker holds the pages in chrome.storage.local.pages and caches
   them in memory. Open tabs are untouched: they are live measurements, not
   history.

   A prompt that does not say how much is being destroyed trains people to click
   through it, so this one names the count and what survives. */
$("clear").addEventListener("click", function () {
  var n = allPages.length;
  if (!n) return;

  var ok = window.confirm(
    "Delete the ledger for " + fmtInt(n) +
    (n === 1 ? " recorded page" : " recorded pages") +
    "?\n\nThis cannot be undone. Open tabs are not affected."
  );
  if (!ok) return;

  chrome.runtime.sendMessage({ type: "clear-pages" }, function () {
    allPages = [];
    render();
    setTimeout(fetchFromExtension, 400);
  });
});

/* --- export ------------------------------------------------------------- */

function download(name, type, text) {
  var a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: type }));
  a.download = name;
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
}

function exportName(ext) {
  return "carbon-readout-" + M.dayKey(Date.now()) +
    (periodDays ? "-last-" + periodDays + "-days" : "") + "." + ext;
}

/* One row per page, the same figures as the table: bytes, visits, average and
   CO2e per visit at the current grid and energy setting. */
function exportRows() {
  return merged.map(function (p) {
    var cumulative = p.bytesTotal + p.openBytes;
    var avg = cumulative > 0 ? cumulative / Math.max(1, p.visits) : 0;
    return {
      url: p.url,
      host: p.host || "",
      lastLoadBytes: p.bytes || 0,
      totalBytes: cumulative,
      visits: p.visits || 0,
      avgBytesPerVisit: Math.round(avg),
      gCO2ePerVisit: Number(co2(avg).toFixed(6)),
      open: Boolean(p.isOpen)
    };
  });
}

function csvCell(v) {
  var t = String(v);
  return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}

$("export-csv").addEventListener("click", function () {
  /* Each row carries the settings it was computed with, so a CSV stands alone. */
  var rows = exportRows().map(function (r) {
    r.gridGCO2ePerKWh = grid;
    r.embodied = embodied;
    r.method = M.METHOD;
    return r;
  });
  if (!rows.length) return;
  var cols = Object.keys(rows[0]);
  var lines = [cols.join(",")].concat(rows.map(function (r) {
    return cols.map(function (c) { return csvCell(r[c]); }).join(",");
  }));
  download(exportName("csv"), "text/csv", lines.join("\n") + "\n");
});

$("export-json").addEventListener("click", function () {
  var agg = aggregate();
  download(exportName("json"), "application/json", JSON.stringify({
    generated: new Date().toISOString(),
    extensionVersion: chrome.runtime.getManifest().version,
    workerVersion: workerVersion || null,
    method: M.METHOD,
    formula: M.formula(grid, embodied),
    periodDays: periodDays || null,
    gridGCO2ePerKWh: grid,
    gridSource: grid === M.DEFAULT_GRID ? M.GRID_SOURCE : "user setting",
    operationalKWhPerGB: M.KWH_OPS,
    embodied: embodied,
    embodiedKWhPerGB: embodied ? M.KWH_EMB : 0,
    embodiedGridGCO2ePerKWh: embodied ? M.GLOBAL_GRID : null,
    summary: agg,
    pages: exportRows()
  }, null, 2));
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

$("grid").value = M.DEFAULT_GRID;

chrome.storage.local.get({ assessmentPeriodDays: 0 }, function (local) {
  periodDays = Number(local.assessmentPeriodDays) || 0;
  $("period").value = String(periodDays);
  render();
  start();
});
