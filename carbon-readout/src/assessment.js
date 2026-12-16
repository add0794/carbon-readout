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
  media: "Video and audio",
  doc: "The pages themselves",
  xhr: "Data requests",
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

/* A grade chip, coloured as on the badge and panel. */
function gradeEl(bytes) {
  var r = bytes > 0 ? M.gradeOf(bytes) : null;
  var span = document.createElement("span");
  if (!r) { span.textContent = "—"; return span; }
  span.className = "grade g-" + r.grade.toLowerCase().replace("+", "plus");
  span.textContent = r.grade;
  span.title = r.lighterThan ? "Lighter than " + r.lighterThan + "% of web pages" : "Heavier than half of web pages";
  return span;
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
    el.hidden = false;
    el.innerHTML =
      "<strong>" + label + "</strong> · nothing recorded yet. " +
      (historyMode === "pages" || historyMode === "sites"
        ? "Browse a few sites, then leave them — a page is recorded when you " +
          "navigate away or close its tab."
        : "Browsing history is off. Turn it on in the side panel (⌘⇧E) under " +
          "Settings → Your browsing history.");
    return;
  }

  /* The cards carry the counts; this line appears only for exceptions. */
  var notes = [];

  /* A phrase that names no cause reads as breakage. Name the cause, and keep
     the count in the sentence rather than in grey text below it. */
  if (agg.unmeasuredPages > 0) {
    notes.push(fmtInt(agg.unmeasuredPages) +
      (agg.unmeasuredPages === 1 ? " page" : " pages") +
      " served entirely from cache, left out of the average");
  }

  if (agg.openPages > 0) {
    notes.push(fmtInt(agg.openPages) +
      (agg.openPages === 1 ? " page" : " pages") +
      " still open (" + fmtBytes(agg.openBytes) + " so far)");
  }

  el.textContent = notes.join(" · ");
  el.hidden = !notes.length;
}

function renderMethod() {
  $("formula").textContent = "CO₂e = " + M.formula(grid, embodied);

  var custom = grid !== M.DEFAULT_GRID;
  $("caveat").textContent =
    M.METHOD + ". Energy intensity " + M.KWH_OPS + " kWh/GB operational" +
    (embodied
      ? " plus " + M.KWH_EMB + " kWh/GB embodied (manufacturing, always at the " +
        M.GLOBAL_GRID + " gCO₂e/kWh global average), as set in the panel"
      : ", making the equipment (embodied energy) excluded (the panel's setting adds " + M.KWH_EMB + ")") +
    "; grid intensity " + fmtInt(grid) + " gCO₂e/kWh" +
    (custom ? " (your setting)" : " (" + M.GRID_SOURCE + ")") +
    ". Estimated from data transferred, not measured at the socket. CPU and " +
    "GPU work, green hosting, streaming without a stated size, and bytes from " +
    "blocked third parties are left out, so real figures are likely higher.";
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

  /* Types under 3% of bytes fold into one "Other" bar. */
  var rows = [], small = 0;
  TYPE_ORDER.forEach(function (t) {
    if (!types[t]) return;
    if (types[t] / total < 0.03 || t === "other") small += types[t];
    else rows.push({ t: t, bytes: types[t], share: types[t] / total });
  });
  rows.sort(function (a, b) { return b.bytes - a.bytes; });
  if (small) rows.push({ t: "other", bytes: small, share: small / total });

  rows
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

/* Where it comes from: the sites behind most of the total, each with its
   share, its average page's grade, its CO2e and its visits. */
function renderSources(agg) {
  var tbody = $("sources");
  tbody.textContent = "";
  var sites = {};
  merged.forEach(function (p) {
    var bytes = p.bytesTotal + p.openBytes;
    if (!(bytes > 0)) return;
    var key = p.host || p.url;
    var s = sites[key] || (sites[key] = { host: key, bytes: 0, visits: 0 });
    s.bytes += bytes;
    s.visits += Math.max(1, p.visits);
  });
  var list = Object.keys(sites).map(function (k) { return sites[k]; })
    .sort(function (a, b) { return b.bytes - a.bytes; }).slice(0, 5);

  if (!list.length) {
    var tr = document.createElement("tr");
    var td = document.createElement("td");
    td.colSpan = 5; td.className = "empty"; td.style.border = "0";
    td.textContent = "Nothing measured in this period.";
    tr.appendChild(td); tbody.appendChild(tr);
    return;
  }

  list.forEach(function (s) {
    var tr = document.createElement("tr");
    var tdHost = document.createElement("td");
    tdHost.className = "page";
    var h = document.createElement("span");
    h.className = "host"; h.textContent = s.host;
    tdHost.appendChild(h);
    var tdGrade = document.createElement("td");
    tdGrade.className = "num";
    tdGrade.appendChild(gradeEl(s.bytes / s.visits));
    var tdShare = document.createElement("td");
    tdShare.className = "num";
    tdShare.textContent = Math.round((s.bytes / agg.bytesTotal) * 100) + "%";
    var tdCo2 = document.createElement("td");
    tdCo2.className = "num";
    tdCo2.textContent = fmtMass(co2(s.bytes));
    tdCo2.title = fmtBytes(s.bytes) + " in this period";
    var tdVisits = document.createElement("td");
    tdVisits.className = "num"; tdVisits.style.color = "#8b969b";
    tdVisits.textContent = "×" + s.visits;
    [tdHost, tdGrade, tdShare, tdCo2, tdVisits].forEach(function (td) { tr.appendChild(td); });
    tbody.appendChild(tr);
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

    /* A page whose bytes total is zero contributes neither bytes nor a divisor. */
    var cumulative = p.bytesTotal + p.openBytes;
    var divisor = cumulative > 0 ? Math.max(1, p.visits) : null;
    var avg = divisor ? cumulative / divisor : null;

    var tdGrade = document.createElement("td");
    tdGrade.className = "num";
    tdGrade.appendChild(gradeEl(avg));
    tr.appendChild(tdGrade);

    var tdAvg = document.createElement("td");
    tdAvg.className = "num";
    if (avg === null) {
      tdAvg.textContent = p.isOpen ? "open" : "not measured";
      tdAvg.style.color = "#8b969b";
      tdAvg.style.fontWeight = "400";
      tdAvg.title = p.isOpen
        ? "Still open, so this load has not been recorded yet."
        : "Every load of this page came from cache; nothing crossed the network.";
    } else {
      tdAvg.textContent = fmtBytes(avg);
      tdAvg.title =
        fmtBytes(cumulative) + " ÷ " + fmtInt(divisor) +
        (divisor === 1 ? " visit" : " visits") +
        (p.bytes > 0 ? ". Last load: " + fmtBytes(p.bytes) : "") +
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
        (embodied ? "including making the equipment." : "running energy only.");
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

function renderDefinitions() {
  $("th-co2").title = "That size at " + fmtInt(grid) + " gCO₂e/kWh, " +
    (embodied ? "including making the equipment" : "running energy only");
}

function render() {
  buildMerged();
  var agg = aggregate();

  renderScope(agg);
  renderMethod();

  var avgReady = agg.averageReady;
  var perView = avgReady ? co2(agg.averageBytes) : null;

  /* The total for the period, then what it is the same as. */
  var totalG = agg.bytesTotal > 0 ? co2(agg.bytesTotal) : null;
  var eq = totalG === null ? null : M.equivalents(totalG);
  setCard($("v-total"), totalG === null ? null : fmtMass(totalG));
  $("f-total").textContent = agg.pages
    ? fmtBytes(agg.bytesTotal) + " · " + fmtInt(agg.sites) + (agg.sites === 1 ? " site" : " sites") +
      ", " + fmtInt(agg.pages) + (agg.pages === 1 ? " page" : " pages") +
      ", " + fmtInt(agg.visits) + (agg.visits === 1 ? " visit" : " visits") +
      (agg.openPages ? " · " + fmtInt(agg.openPages) + " open" : "")
    : "Nothing recorded yet";
  setCard($("v-drive"), eq ? M.formatDistance(eq.metresDriven) : null);
  $("f-drive").textContent = eq ? "In a petrol car (US EPA)" : "\u00a0";
  setCard($("v-phone"), eq ? (eq.phoneCharges < 10 ? eq.phoneCharges.toFixed(1) : fmtInt(eq.phoneCharges)) : null,
    eq ? (eq.phoneCharges >= 0.95 && eq.phoneCharges < 1.05 ? "charge" : "charges") : "");
  $("f-phone").textContent = eq ? "Smartphone charges (US EPA)" : "\u00a0";

  var avgEl = $("v-avg");
  if (avgReady) {
    avgEl.className = "v";
    avgEl.textContent = "";
    avgEl.appendChild(gradeEl(agg.averageBytes));
    avgEl.appendChild(document.createTextNode(fmtBytes(agg.averageBytes)));
    $("f-avg").textContent = fmtMass(perView) + " CO₂e a visit";
  } else {
    setCard(avgEl, null);
    $("f-avg").textContent = "Appears at " + M.MIN_MEASURED_PAGES + " measured pages (" +
      fmtInt(agg.measuredPages) + " so far)";
  }

  $("clear").disabled = !allPages.length;
  $("export-csv").disabled = !agg.pages;
  $("export-json").disabled = !agg.pages;

  /* Settings and version, once, at the foot. */
  $("stamp").textContent =
    (periodDays ? "Last " + periodDays + " days" : "All time") +
    " · " + fmtInt(grid) + " gCO₂e/kWh" +
    (embodied ? " · including making the equipment" : " · running energy only") +
    (workerVersion ? " · extension " + workerVersion : "");

  renderTypeBars();
  renderSources(agg);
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

      var g = Number(res.settings.grid);
      if (g > 0 && g !== grid && document.activeElement !== $("grid")) {
        grid = g;
        showGrid();
      }
    }

    workerVersion = res.workerVersion || "";
    allPages = Array.isArray(res.pages) ? res.pages : [];
    openTabs = Array.isArray(res.open) ? res.open : [];
    render();
  });
}

/* --- wiring -------------------------------------------------------------- */

/* Where you are: the same list, and the same stored setting, as the panel. */
(function () {
  var sel = $("grid-area");
  var grids = (globalThis.CR_GRIDS && globalThis.CR_GRIDS.data) || {};
  sel.appendChild(new Option("World average, 2025 (" + M.DEFAULT_GRID + ")", String(M.DEFAULT_GRID)));
  Object.keys(grids).map(function (k) { return grids[k]; })
    .filter(function (a) { return a.name !== "World"; })
    .sort(function (a, b) { return a.name.localeCompare(b.name); })
    .forEach(function (a) { sel.appendChild(new Option(a.name + " (" + a.g + ")", String(a.g))); });
  sel.appendChild(new Option("A number of your own…", "custom"));
})();

function showGrid() {
  $("grid").value = grid;
  var match = [].slice.call($("grid-area").options).filter(function (o) { return o.value === String(grid); })[0];
  $("grid-area").value = match ? match.value : "custom";
  $("grid-row").hidden = Boolean(match);
}

function saveGrid(v) {
  grid = v;
  chrome.runtime.sendMessage({ type: "save-settings", settings: { grid: v } });
  render();
}

$("grid-area").addEventListener("change", function () {
  if ($("grid-area").value === "custom") { $("grid-row").hidden = false; $("grid").focus(); return; }
  saveGrid(Number($("grid-area").value));
  showGrid();
});

$("grid").addEventListener("change", function () {
  var v = Math.min(M.MAX_GRID, Math.max(1, Number($("grid").value) || M.DEFAULT_GRID));
  $("grid").value = v;
  saveGrid(v);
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
    "Delete your browsing history (" + fmtInt(n) +
    (n === 1 ? " page" : " pages") +
    ")?\n\nThis cannot be undone. Audits and open tabs stay."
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
      grade: avg > 0 ? M.gradeOf(avg).grade : "",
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
    gridSource: grid === M.DEFAULT_GRID ? M.GRID_SOURCE : ($("grid-area").value === "custom" ? "user setting" : $("grid-area").selectedOptions[0].text + ", " + globalThis.CR_GRIDS.source),
    operationalKWhPerGB: M.KWH_OPS,
    embodied: embodied,
    embodiedKWhPerGB: embodied ? M.KWH_EMB : 0,
    embodiedGridGCO2ePerKWh: embodied ? M.GLOBAL_GRID : null,
    summary: agg,
    pages: exportRows()
  }, null, 2));
});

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

showGrid();

chrome.storage.local.get({ assessmentPeriodDays: 0 }, function (local) {
  periodDays = Number(local.assessmentPeriodDays) || 0;
  $("period").value = String(periodDays);
  render();
  start();
});
