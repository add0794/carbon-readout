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
let grid = M.DEFAULT_GRID;
let embodied = false;

const plural = (n, w) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
const pct = (x) => `${Math.round(x * 100)}%`;
const co2 = (bytes) => M.co2(bytes, grid, embodied);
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
  for (const id of ["pick", "print", "export-csv", "export-json", "delete"]) $(id).disabled = none;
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
  history.replaceState(null, "", `#${id}`);
  render();
}

/* --- rendering ------------------------------------------------------------ */

function render() {
  const { meta, pages } = current;
  const s = M.summariseAudit(pages);

  $("meta").textContent =
    `${meta.host} · ${fmtDate(meta.startedAt)} → ` +
    (meta.stoppedAt ? fmtDate(meta.stoppedAt) : "still running") +
    ` · ${plural(s.visits, "visit")}` +
    (meta.truncated ? " · stopped adding pages at 1,000" : "");

  $("c-pages").textContent = s.pages.toLocaleString("en-US");
  $("f-pages").textContent = plural(s.visits, "visit");
  $("c-avg").textContent = s.averageBytes ? M.formatBytes(s.averageBytes) : "—";
  $("f-avg").textContent = s.averageBytes
    ? `${M.formatCO2(co2(s.averageBytes))} CO₂e at ${grid} gCO₂e/kWh`
    : "nothing measured";
  $("c-other").textContent = s.bytesTotal ? pct(s.otherDomainShare) : "—";
  $("c-heavy").textContent = String(s.heavyImageCount);
  $("f-heavy").textContent = s.legacyImageCount
    ? `${plural(s.legacyImageCount, "JPEG/PNG")} could be AVIF/WebP`
    : "no large JPEG/PNG found";

  renderFindings(s);
  renderPages(pages);

  $("method").textContent =
    `${M.METHOD}. CO₂e = ${M.formula(grid, embodied)}. Grid: ` +
    (grid === M.DEFAULT_GRID ? M.GRID_SOURCE : "your setting") +
    ". Averages divide all bytes by the visits that produced bytes; file " +
    "lists come from each page's last measured load. Extension " +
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

  if (s.legacyImageCount) {
    box.append(finding(
      `Convert ${plural(s.legacyImageCount, "JPEG/PNG image")} to a modern format`,
      "AVIF and WebP are typically 25–50% smaller than JPEG or PNG at the same quality, and every current browser supports them.",
      files(s.legacyImages)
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
    td.colSpan = 6;
    tr.append(td);
    body.append(tr);
    return;
  }

  for (const p of sorted) {
    const avg = avgOf(p);
    const split = (p.sameSiteTotal || 0) + (p.otherDomainTotal || 0);
    const tr = el("tr", null, "page");
    tr.title = p.url;
    tr.append(
      el("td", label(p.url), "path"),
      el("td", p.lastLoad ? M.formatBytes(p.lastLoad.total) : "not measured", "num"),
      el("td", avg ? M.formatBytes(avg) : "—", "num"),
      el("td", avg ? M.formatCO2(co2(avg)) : "—", "num"),
      el("td", split ? pct(p.otherDomainTotal / split) : "—", "num"),
      el("td", `×${p.visits}`, "num")
    );

    const detail = el("tr", null, "detail");
    detail.hidden = true;
    const td = el("td");
    td.colSpan = 6;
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
      heaviestFile: p.lastLoad?.top?.[0]?.url || "",
      heaviestFileBytes: p.lastLoad?.top?.[0]?.bytes || 0,
      gridGCO2ePerKWh: grid,
      embodied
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
    formula: M.formula(grid, embodied),
    gridGCO2ePerKWh: grid,
    gridSource: grid === M.DEFAULT_GRID ? M.GRID_SOURCE : "user setting",
    embodied,
    audit: current.meta,
    summary: M.summariseAudit(current.pages),
    pages: current.pages
  }, null, 2));
});

/* --- wiring --------------------------------------------------------------- */

$("pick").addEventListener("change", (e) => loadAudit(e.target.value));
$("print").addEventListener("click", () => window.print());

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
