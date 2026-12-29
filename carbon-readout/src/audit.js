/* ============================================================================
   audit.js — Carbon Readout

   The site audit report. Runs after model.js. Reads one audit from the worker
   (audit-list, audit-get), summarises it with CR_MODEL.summariseAudit, and
   renders: headline cards, what to fix first, and every page with its
   heaviest files. Everything is built as text; URLs are never parsed as HTML.
   The URL hash (#<id>) selects the audit.
   ========================================================================= */

const M = globalThis.CR_MODEL;
const $ = (id) => document.getElementById(id);

let audits = [];
let current = null; // { meta, pages }
let baseline = null; // the audit compared against, same shape
let grid = M.DEFAULT_GRID;
let embodied = false;
let site = {}; // site:<host> settings: budgetBytes, monthlyViews, audience, green
const G = globalThis.CR_GRIDS;

const plural = (n, w) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
const pct = (x) => `${Math.round(x * 100)}%`;
/* The grid an audit is judged at: the audience mix if one is set, otherwise
   the user's grid setting. Embodied energy stays global either way. */
function audienceGrid() {
  return M.weightedGrid((site.audience || []).map((a) => ({
    g: G.data[a.code]?.g, share: a.share
  })));
}
const reportGrid = () => audienceGrid() || grid;
const green = () => site.green?.green === true;
const co2 = (bytes) => M.co2(bytes, reportGrid(), embodied, green());
const gridLabel = () =>
  audienceGrid() ? `audience mix (${G.source})`
    : grid === M.DEFAULT_GRID ? M.GRID_SOURCE : "your grid setting";
const fmtDate = (ms) =>
  ms ? new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function label(url) {
  try {
    const u = new URL(url);
    return u.pathname + u.search || "/";
  } catch {
    return url;
  }
}

function send(msg) {
  return chrome.runtime.sendMessage(msg).catch(() => null);
}

/* --- loading -------------------------------------------------------------- */

async function loadList() {
  const res = await send({ type: "audit-list" });
  audits = res?.audits || [];
  const pick = $("pick");
  pick.textContent = "";
  for (const a of audits) {
    const o = el(
      "option",
      `${a.name}${a.stoppedAt ? "" : " (running)"} · ${plural(a.pages, "page")}`
    );
    o.value = a.id;
    pick.append(o);
  }

  const none = !audits.length;
  $("none").hidden = !none;
  $("report").hidden = none;
  for (const id of ["pick", "rename", "compare", "present", "print", "export-csv", "export-json", "delete", "site-clear"]) $(id).disabled = none;
  if (none) {
    $("meta").textContent = "No audits recorded.";
    return;
  }

  const wanted = location.hash.slice(1);
  pick.value = audits.some((a) => a.id === wanted) ? wanted : audits[0].id;
  await loadAudit(pick.value);
}

async function loadAudit(id) {
  const res = await send({ type: "audit-get", id });
  if (!res?.meta) return;
  current = { meta: res.meta, pages: res.pages || [] };
  await fillCompare();
  const key = `site:${res.meta.host}`;
  site = (await chrome.storage.local.get(key))[key] || {};
  /* Open while nothing is set, so a new site's budget and views are found. */
  $("settings-fold").open = !site.budgetBytes && !site.monthlyViews;
  history.replaceState(null, "", `#${id}`);
  render();
}

/* --- rendering ------------------------------------------------------------ */

function render() {
  const { meta, pages } = current;
  const s = M.summariseAudit(pages);

  $("meta").textContent =
    `${meta.host} · ` +
    /* formatRange writes the date once when both times fall on the same day. */
    (meta.stoppedAt
      ? new Intl.DateTimeFormat([], { dateStyle: "medium", timeStyle: "short" }).formatRange(meta.startedAt, meta.stoppedAt)
      : `${fmtDate(meta.startedAt)} → still running`) +
    ` · ${plural(s.visits, "page view")}` +
    (meta.truncated ? " · stopped adding pages at 1,000" : "");

  $("c-pages").textContent = s.pages.toLocaleString("en-US");
  $("f-pages").textContent = plural(s.visits, "page view");
  /* Per visit means a first visit, the weight the grade uses. */
  $("c-avg").textContent = s.fullLoadAverage ? M.formatBytes(s.fullLoadAverage) : "—";
  $("f-avg").textContent = s.fullLoadAverage
    ? `${M.formatCO2(co2(s.fullLoadAverage))} CO₂e`
    : "nothing measured";
  /* Graded on a first visit, as the meeting view does, so both show the same letter. */
  const r = M.gradeOf(s.fullLoadAverage, green());
  $("c-grade").hidden = !r;
  $("c-grade").textContent = r ? r.grade : "";
  $("c-grade").className = "grade" + (r ? " g-" + r.grade.toLowerCase().replace("+", "plus") : "");
  $("c-grade").title = r ? `Sustainable Web Design rating, graded on a first visit (${M.formatBytes(s.fullLoadAverage)})` : "";
  $("f-rank").textContent = r
    ? (r.lighterThan > 50 ? `Lighter than ${r.lighterThan}% of web pages` : "Heavier than half of web pages")
    : "";
  $("c-other").textContent = s.bytesTotal ? pct(s.otherDomainShare) : "—";
  $("c-heavy").textContent = String(s.heavyImageCount);
  $("f-heavy").textContent = s.legacyImageCount
    ? `${plural(s.legacyImageCount, "JPEG/PNG")} could be AVIF/WebP`
    : "no large JPEG/PNG found";

  renderCompare();
  renderSettings();
  renderAnnual(s);
  renderFindings(s);
  renderPages(pages);

  $("method").textContent =
    `${M.METHOD}. CO₂e = ${M.formula(reportGrid(), embodied, green())}. Grid: ` +
    gridLabel() +
    ". Averages divide all bytes by the page views that produced bytes; file " +
    "lists come from each page's last measured load. First · returning: loads measured " +
    "from the side panel, without and then with the cache. Extension " +
    chrome.runtime.getManifest().version + ".";
}

function finding(title, why, items) {
  const box = el("div", null, "finding");
  box.append(el("div", title, "t"), el("div", why, "w"));
  if (items?.length) {
    const ul = el("ul");
    for (const [text, size] of items) {
      const li = el("li", text + " — ");
      li.append(el("span", size));
      ul.append(li);
    }
    box.append(ul);
  }
  return box;
}

function renderFindings(s) {
  const box = $("findings");
  box.textContent = "";
  const files = (list) => list.map((f) => [
    `${f.url}${f.pages > 1 ? ` (on ${f.pages} pages)` : ""}`,
    M.formatBytes(f.bytes)
  ]);

  if (!s.bytesTotal) {
    box.append(finding(
      "Nothing measured yet",
      "Browse the site's pages while the audit runs; each is added when you leave it, and Stop adds the ones still open.",
      []
    ));
    return;
  }

  const budget = site.budgetBytes;
  const over = budget ? current.pages.filter((p) => p.lastLoad?.total > budget) : [];
  if (over.length) {
    box.append(finding(
      `${plural(over.length, "page")} over the ${M.formatBytes(budget)} budget`,
      "Measured on each page's last load. Start with the heaviest; the file lists below show where the weight is.",
      over.sort((a, b) => b.lastLoad.total - a.lastLoad.total).slice(0, 10)
        .map((p) => [label(p.url), M.formatBytes(p.lastLoad.total)])
    ));
  }

  if (s.heavyImageCount) {
    box.append(finding(
      `Resize or re-encode ${plural(s.heavyImageCount, "large image")}`,
      "Images over 200 KB are almost always larger than they are displayed. Serve them at display size, as AVIF or WebP, and lazy-load anything below the fold.",
      files(s.heavyImages)
    ));
  }

  if (s.otherDomainShare >= 0.25) {
    box.append(finding(
      `${pct(s.otherDomainShare)} of bytes come from other domains`,
      "Analytics, tag managers, chat widgets, embeds and ad scripts are usually the most removable weight. Check each is still needed, and load it only where it is used. A CDN of your own on a separate domain also appears here.",
      s.otherDomains.map((d) => [d.host, M.formatBytes(d.bytes)])
    ));
  }

  /* Images already under Resize are not listed again. */
  const resized = new Set(s.heavyImages.map((f) => f.url));
  const legacy = s.legacyImages.filter((f) => !resized.has(f.url));
  if (legacy.length) {
    box.append(finding(
      `Convert ${plural(legacy.length, s.heavyImageCount ? "other JPEG/PNG image" : "JPEG/PNG image")} to a modern format`,
      "AVIF and WebP are typically 25–50% smaller than JPEG or PNG at the same quality, and every current browser supports them.",
      files(legacy)
    ));
  }

  if (s.maxFonts > 4) {
    box.append(finding(
      `Up to ${s.maxFonts} font files on one page`,
      "Each weight and style is a separate download. Fewer weights, a variable font, or subsetting to the characters you use cuts this.",
      []
    ));
  }

  box.append(finding(
    "Heaviest files across the site",
    "The single largest downloads seen in the audit. Fixing a file that appears on many pages pays off on every one of them.",
    files(s.heaviestFiles)
  ));
}

function renderPages(pages) {
  const body = $("pages");
  body.textContent = "";
  const sorted = pages.slice().sort((a, b) => avgOf(b) - avgOf(a));

  if (!sorted.length) {
    const tr = el("tr");
    const td = el("td", "No pages recorded yet.", "empty");
    td.colSpan = 7;
    tr.append(td);
    body.append(tr);
    return;
  }

  for (const p of sorted) {
    const avg = avgOf(p);
    const split = (p.sameSiteTotal || 0) + (p.otherDomainTotal || 0);
    const tr = el("tr", null, "page");
    tr.title = p.url;
    /* Over or near the budget in words too, not by colour alone. */
    const status = M.budgetStatus(p.lastLoad?.total, site.budgetBytes) || "";
    const last = el("td", p.lastLoad ? M.formatBytes(p.lastLoad.total) : "not measured", "num " + status);
    if (status === "over" || status === "near") last.append(el("span", status, "tag"));
    tr.append(
      el("td", label(p.url), "path"),
      last,
      el("td", avg ? M.formatBytes(avg) : "—", "num"),
      el("td", avg ? M.formatCO2(co2(avg)) : "—", "num"),
      el("td", p.cold > 0 ? `${M.formatBytes(p.cold)} · ${M.formatBytes(p.warm)}` : "—", "num"),
      el("td", split ? pct(p.otherDomainTotal / split) : "—", "num"),
      el("td", String(p.visits), "num")
    );

    const detail = el("tr", null, "detail");
    detail.hidden = true;
    const td = el("td");
    td.colSpan = 7;
    if (p.lastLoad?.top?.length) {
      td.append(`Heaviest of ${plural(p.lastLoad.files, "file")} on the last measured load:`);
      const ol = el("ol");
      for (const f of p.lastLoad.top) {
        const li = el("li", `${M.formatBytes(f.bytes)} · ${f.type} · ${f.url}`);
        if (!f.sameSite) li.className = "other";
        ol.append(li);
      }
      td.append(ol);
    } else {
      td.append("Every load of this page came from cache; nothing crossed the network.");
    }
    detail.append(td);

    tr.tabIndex = 0;
    tr.setAttribute("aria-expanded", "false");
    const toggle = () => {
      detail.hidden = !detail.hidden;
      tr.setAttribute("aria-expanded", String(!detail.hidden));
    };
    tr.addEventListener("click", toggle);
    tr.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
    });
    body.append(tr, detail);
  }
}

function avgOf(p) {
  return p.bytesTotal > 0 ? p.bytesTotal / Math.max(1, p.visits) : 0;
}

/* --- before and after ---------------------------------------------------------- */

/* One switch, naming the opposite audit: the same site's audit just before
   this one, or for the earliest, the one just after. */
let opposite = null;
async function fillCompare() {
  const others = audits
    .filter((a) => a.id !== current.meta.id && M.sameSite(a.host, current.meta.host))
    .sort((a, b) => a.startedAt - b.startedAt);
  opposite = others.filter((a) => a.startedAt <= current.meta.startedAt).pop() || others[0] || null;
  $("compare-field").hidden = !opposite;
  baseline = null;
  if (!opposite) return;
  $("compare-name").textContent =
    `Compare with "${opposite.name}" (${new Date(opposite.startedAt).toLocaleDateString([], { dateStyle: "medium" })})`;
  if ($("compare").checked) {
    const res = await send({ type: "audit-get", id: opposite.id });
    if (res?.meta) baseline = { meta: res.meta, pages: res.pages || [] };
  }
}

$("rename").addEventListener("click", async () => {
  const m = current?.meta;
  if (!m) return;
  const name = window.prompt("Name this audit:", m.name);
  if (name === null || !name.trim() || name.trim() === m.name) return;
  const res = await send({ type: "audit-rename", id: m.id, name: name.trim() });
  if (!res?.ok) { window.alert(res?.error || "Could not rename the audit."); return; }
  location.hash = m.id;
  loadList();
});

$("compare").addEventListener("change", async () => {
  await fillCompare();
  render();
});

function renderCompare() {
  $("compare-section").hidden = !baseline;
  if (!baseline) return;
  /* Before is the older audit, whichever of the two is open. */
  const [older, newer] = baseline.meta.startedAt <= current.meta.startedAt ? [baseline, current] : [current, baseline];
  const c = M.compareAudits(older.pages, newer.pages);
  const day = (ms) => new Date(ms).toLocaleDateString([], { dateStyle: "medium" });
  $("cmp-before-k").textContent = `Before · ${day(older.meta.startedAt)}`;
  $("cmp-after-k").textContent = `After · ${day(newer.meta.startedAt)}`;
  const signed = (bytes) => (bytes > 0 ? "+" : bytes < 0 ? "−" : "") + M.formatBytes(Math.abs(bytes));
  const signedCO2 = (g) => (g > 0 ? "+" : g < 0 ? "−" : "") + M.formatCO2(Math.abs(g));

  $("compare-title").textContent = `Compared with "${baseline.meta.name}"`;
  $("cmp-before").textContent = c.matched ? M.formatBytes(c.beforeAverage) : "—";
  $("cmp-before-f").textContent = c.matched ? `${M.formatCO2(co2(c.beforeAverage))} CO₂e` : "";
  $("cmp-after").textContent = c.matched ? M.formatBytes(c.afterAverage) : "—";
  $("cmp-after-f").textContent = c.matched ? `${M.formatCO2(co2(c.afterAverage))} CO₂e` : "";
  const diff = c.afterAverage - c.beforeAverage;
  const kind = M.changeKind(c.beforeAverage, c.afterAverage);
  $("cmp-change").classList.toggle("worse", c.matched > 0 && kind === "heavier");
  $("cmp-change").classList.toggle("same", c.matched > 0 && kind === "same");
  $("cmp-change").textContent = c.matched && c.beforeAverage
    ? `${diff <= 0 ? "−" : "+"}${Math.abs(Math.round((diff / c.beforeAverage) * 100))}%` : "—";
  $("cmp-change-f").textContent = !c.matched ? "no pages in both"
    : kind === "same" ? `about the same: ${signed(diff)} per page view, within normal variation`
    : `${signed(diff)} per page view`;
  $("cmp-matched").textContent = String(c.matched);
  const added = c.rows.filter((r) => r.status === "new").length;
  const gone = c.rows.filter((r) => r.status === "gone").length;
  const few = M.fewMatchedNote(c.matched);
  $("cmp-few").hidden = !few;
  $("cmp-few").textContent = few;
  $("cmp-matched-f").textContent = !added && !gone
    ? "same pages in both"
    : `${added ? plural(added, "new page") : "none new"} · ${gone ? plural(gone, "page") + " dropped" : "none dropped"}`;

  const body = $("cmp-rows");
  body.textContent = "";
  for (const r of c.rows) {
    const tr = el("tr");
    tr.title = r.url;
    const both = r.status === "both";
    const cls = both ? (r.change < 0 ? "num better" : r.change > 0 ? "num worse" : "num") : "num";
    tr.append(
      el("td", label(r.url), "path"),
      el("td", r.before ? M.formatBytes(r.before) : r.status === "new" ? "not audited" : "—", "num"),
      el("td", r.after ? M.formatBytes(r.after) : r.status === "gone" ? "not audited" : "—", "num"),
      el("td", both ? signed(r.change) : "—", cls),
      el("td", both ? signedCO2(co2(r.after) - co2(r.before)) : "—", cls)
    );
    body.append(tr);
  }
}

/* --- this site's settings ---------------------------------------------------- */

async function saveSite(patch) {
  const key = `site:${current.meta.host}`;
  const prev = (await chrome.storage.local.get(key))[key] || {};
  site = { ...prev, ...patch };
  await chrome.storage.local.set({ [key]: site });
  render();
}

function renderSettings() {
  if (document.activeElement !== $("budget")) {
    $("budget").value = site.budgetBytes ? Math.round(site.budgetBytes / 1000) : "";
  }
  if (document.activeElement !== $("views")) $("views").value = site.monthlyViews || "";

  const box = $("audience");
  if (!box.contains(document.activeElement)) {
    box.textContent = "";
    (site.audience || []).forEach((a, i) => box.append(mixRow(a, i)));
  }
  const g = audienceGrid();
  $("audience-hint").textContent = g
    ? `Weighted grid: ${g} gCO₂e/kWh, used for every figure on this page. Shares need not add up to 100.`
    : "Operational emissions happen where visitors' devices and networks are. Without a mix, your grid setting is used.";

  const gr = site.green;
  $("green-status").textContent = !gr
    ? "Not checked."
    : (gr.green ? `Green${gr.hostedBy ? `, hosted by ${gr.hostedBy}` : ""}.` : "Not verified as green.") +
      ` Checked ${new Date(gr.checkedAt).toLocaleDateString()}.`;
}

function mixRow(a, i) {
  const row = el("div", null, "mix");
  const sel = el("select");
  sel.setAttribute("aria-label", "Country or region");
  for (const [code, d] of Object.entries(G.data)) {
    const o = el("option", `${d.name} · ${d.g}`);
    o.value = code;
    sel.append(o);
  }
  sel.value = a.code;
  const share = el("input");
  share.type = "number";
  share.min = "0";
  share.max = "100";
  share.value = a.share;
  share.setAttribute("aria-label", "Share of visitors, %");
  const rm = el("button", "×");
  rm.type = "button";
  rm.setAttribute("aria-label", "Remove");

  const update = (fn) => {
    const list = (site.audience || []).slice();
    fn(list);
    saveSite({ audience: list });
  };
  sel.addEventListener("change", () => update((l) => { l[i] = { ...l[i], code: sel.value }; }));
  share.addEventListener("change", () => update((l) => { l[i] = { ...l[i], share: Number(share.value) || 0 }; }));
  rm.addEventListener("click", () => update((l) => { l.splice(i, 1); }));
  row.append(sel, share, el("span", "%"), rm);
  return row;
}

function renderAnnual(s) {
  const a = M.annualEstimate(s.fullLoadAverage, site.monthlyViews, reportGrid(), embodied, green(),
    s.coldAverage, s.warmAverage);
  $("annual-section").hidden = !a;
  if (!a) return;
  const kg = (g) => (g / 1000).toLocaleString("en-US", { maximumFractionDigits: g < 10000 ? 1 : 0 });
  const big = $("annual");
  big.textContent = `${kg(a.grams)} kg CO₂e `;
  big.append(el("span", `a year, for ${a.views.toLocaleString("en-US")} page views · about ${M.formatDistance(M.equivalents(a.grams).metresDriven)} of driving`, "unit"));
  $("annual-note").textContent =
    `A first visit of ${M.formatBytes(s.fullLoadAverage)}, the average across the audit's pages, × ${a.views.toLocaleString("en-US")} views.` +
    (a.low != null
      ? ` Between ${kg(a.low)} kg if every view were a returning visit and ${kg(a.high)} kg if every view were a first visit, from the first/returning measurements in this audit.`
      : " Measure a few pages' first and returning visits from the side panel to see the range caching makes.") +
    " An estimate from page weight, for comparing over time; not a footprint for reporting on its own.";
}

$("budget").addEventListener("change", (e) => {
  const kb = Number(e.target.value);
  saveSite({ budgetBytes: kb > 0 ? Math.round(kb * 1000) : 0 });
});
/* Live, as in the meeting view: the year follows every keystroke. */
$("views").addEventListener("input", (e) => {
  saveSite({ monthlyViews: Math.max(0, Math.round(Number(e.target.value) || 0)) });
});
$("audience-add").addEventListener("click", () => {
  saveSite({ audience: (site.audience || []).concat({ code: "WORLD", share: 100 }) });
});
$("green-check").addEventListener("click", async () => {
  const btn = $("green-check");

  /* Firefox: sending a hostname to a third party is data collection, which
     the manifest declares as optional and asks for here, on this click. */
  if (globalThis.browser?.runtime?.getBrowserInfo && browser.permissions?.request) {
    const ok = await browser.permissions
      .request({ data_collection: ["browsingActivity"] })
      .catch(() => false);
    if (!ok) {
      $("green-status").textContent = "Not checked: permission to send the hostname was declined.";
      return;
    }
  }

  btn.disabled = true;
  $("green-status").textContent = "Checking…";
  const res = await send({ type: "audit-green", host: current.meta.host });
  btn.disabled = false;
  if (res?.ok) {
    const key = `site:${current.meta.host}`;
    site = (await chrome.storage.local.get(key))[key] || site;
    render();
  } else {
    $("green-status").textContent = `Could not check: ${res?.error || "no answer"}.`;
  }
});

$("site-clear").addEventListener("click", async () => {
  const host = current?.meta?.host;
  if (!host) return;
  if (!window.confirm(`Clear the settings for ${host}: budget, page views, visitor mix and green-hosting result?\n\nIts audits stay. This cannot be undone.`)) return;
  await chrome.storage.local.remove(`site:${host}`);
  site = {};
  render();
});

/* --- export --------------------------------------------------------------- */

function download(name, type, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function fileBase() {
  const m = current.meta;
  return `carbon-audit-${m.host}-${M.dayKey(m.startedAt)}`;
}

function rows() {
  return current.pages.map((p) => {
    const avg = avgOf(p);
    const split = (p.sameSiteTotal || 0) + (p.otherDomainTotal || 0);
    return {
      url: p.url,
      visits: p.visits,
      lastLoadBytes: p.lastLoad?.total || 0,
      totalBytes: p.bytesTotal,
      avgBytesPerVisit: Math.round(avg),
      gCO2ePerVisit: Number(co2(avg).toFixed(6)),
      otherDomainShare: split ? Number((p.otherDomainTotal / split).toFixed(3)) : 0,
      firstVisitBytes: p.cold || "",
      returningVisitBytes: p.cold > 0 ? p.warm : "",
      heaviestFile: p.lastLoad?.top?.[0]?.url || "",
      heaviestFileBytes: p.lastLoad?.top?.[0]?.bytes || 0,
      overBudget: M.budgetStatus(p.lastLoad?.total, site.budgetBytes) === "over",
      gridGCO2ePerKWh: reportGrid(),
      embodied,
      greenHosting: green()
    };
  });
}

function csvCell(v) {
  const t = String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

$("export-csv").addEventListener("click", () => {
  const r = rows();
  if (!r.length) return;
  const cols = Object.keys(r[0]);
  const lines = [cols.join(",")].concat(r.map((x) => cols.map((c) => csvCell(x[c])).join(",")));
  download(`${fileBase()}.csv`, "text/csv", lines.join("\n") + "\n");
});

$("export-json").addEventListener("click", () => {
  download(`${fileBase()}.json`, "application/json", JSON.stringify({
    generated: new Date().toISOString(),
    extensionVersion: chrome.runtime.getManifest().version,
    method: M.METHOD,
    formula: M.formula(reportGrid(), embodied, green()),
    gridGCO2ePerKWh: reportGrid(),
    gridSource: gridLabel(),
    embodied,
    site,
    annual: M.annualEstimate(M.summariseAudit(current.pages).fullLoadAverage, site.monthlyViews,
      reportGrid(), embodied, green()),
    audit: current.meta,
    summary: M.summariseAudit(current.pages),
    comparison: baseline
      ? { baseline: baseline.meta, ...M.compareAudits(baseline.pages, current.pages) }
      : null,
    pages: current.pages
  }, null, 2));
});

/* --- wiring --------------------------------------------------------------- */

$("pick").addEventListener("change", (e) => loadAudit(e.target.value));
$("print").addEventListener("click", () => window.print());
$("present").addEventListener("click", () => {
  if (current) chrome.tabs.create({ url: chrome.runtime.getURL(`present.html#${current.meta.id}`) });
});

$("delete").addEventListener("click", async () => {
  const m = current?.meta;
  if (!m) return;
  if (!window.confirm(`Delete the audit "${m.name}" and its ${plural(m.pages, "page")}?\n\nThis cannot be undone.`)) return;
  await send({ type: "audit-delete", id: m.id });
  location.hash = "";
  loadList();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.grid) grid = Number(changes.grid.newValue) || M.DEFAULT_GRID;
  if (changes.embodied) embodied = Boolean(changes.embodied.newValue);
  if ((changes.grid || changes.embodied) && current) render();
});

chrome.storage.local.get({ grid: M.DEFAULT_GRID, embodied: false }).then((s) => {
  grid = Number(s.grid) || M.DEFAULT_GRID;
  embodied = Boolean(s.embodied);
  loadList();
});
