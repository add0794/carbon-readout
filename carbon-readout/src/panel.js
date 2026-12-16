/* ============================================================================
   panel.js — Carbon Readout

   The session panel, plus what the ledger has collected. Runs after model.js.

   THE WORKER CONTRACT this file depends on, from snapshotFor() in background.js:
     host, path, pageBytes, sessionCommittedBytes, sessionTotalBytes,
     sessionVisits, sessionSince, liveBytes, liveTabs, liveHosts, sites,
     siteCommittedBytes, siteVisits, fromCache, openTabs, measured,
     workerVersion
   ========================================================================= */

const PANEL_VERSION = chrome.runtime.getManifest().version;
const M = globalThis.CR_MODEL;

const $ = (id) => document.getElementById(id);

let grid = M.DEFAULT_GRID;
let embodied = false;

const kwhPerGb = () => M.kwhPerGb(embodied);
const co2 = (bytes) => M.co2(bytes, grid, embodied);
const formatCO2 = M.formatCO2;
const formatBytes = M.formatBytes;

function formatWh(bytes) {
  const wh = ((bytes || 0) / 1e9) * kwhPerGb() * 1000;
  if (wh < 0.001) return `${(wh * 1e6).toFixed(0)} µWh`;
  if (wh < 1) return `${(wh * 1000).toFixed(1)} mWh`;
  return `${wh.toFixed(2)} Wh`;
}

function formatSince(ms) {
  if (!ms) return "start";
  try {
    return new Date(ms).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch {
    return "start";
  }
}

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const fmtInt = (n) => (n || 0).toLocaleString("en-US");

/* --- the version line ----------------------------------------------------
   Only a genuinely different build is a problem. The worker answers a moment
   after the panel opens on a fresh install, and a warning in that window is
   noise, not a finding.
   ---------------------------------------------------------------------- */

const OPEN_GRACE_MS = 3000;
const openedAt = Date.now();

function renderVersions(workerVersion) {
  const el = $("versions");
  if (!el) return;

  const worker = workerVersion || "";

  if (!worker || worker === PANEL_VERSION) {
    el.textContent = `v${PANEL_VERSION}`;
    el.className = "version";
    el.title = worker
      ? "Panel and worker are the same build."
      : "Waiting for the background worker.";
    return;
  }

  if (Date.now() - openedAt < OPEN_GRACE_MS) {
    el.textContent = `v${PANEL_VERSION}`;
    el.className = "version";
    el.title = "Worker is still starting; checking build numbers.";
    return;
  }

  el.textContent = `v${PANEL_VERSION} · worker ${worker} — different builds`;
  el.className = "version mismatch";
  el.title =
    "Reload the extension on chrome://extensions, then close and reopen this panel.";
}

async function activeTabId() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab?.id;
}

const TOP_SITES = 5;
let historyMode = "off";
let showAll = false;
$("show-all").addEventListener("click", () => { showAll = !showAll; render(); });

/* A headline figure: number large, unit small. */
function setBig(id, grams) {
  const el = $(id);
  const text = formatCO2(grams);
  const i = text.lastIndexOf(" ");
  el.textContent = text.slice(0, i) + " ";
  const unit = document.createElement("small");
  unit.textContent = text.slice(i + 1) + " CO₂e";
  el.append(unit);
}

async function render() {
  if (document.visibilityState !== "visible") return;

  const tabId = await activeTabId();

  if (tabId == null) {
    $("site").textContent = "No active tab";
    renderVersions(null);
    return;
  }

  let snap;
  try {
    snap = await chrome.runtime.sendMessage({ type: "snapshot", tabId });
  } catch {
    $("site").textContent = "Worker waking — try again in a second.";
    renderVersions(null);
    return;
  }
  if (!snap) return;

  paint(snap);
}

function paint(snap) {
  renderVersions(snap.workerVersion);

  $("open-tabs").textContent = `${plural(snap.openTabs ?? 0, "tab")} open`;

  $("site").textContent = snap.host || "Not a trackable page";
  $("path").textContent = snap.path || "—";

  const pageBytes = snap.pageBytes || 0;
  const openHost = snap.host || "";
  const sites = snap.sites || {};
  const liveHosts = snap.liveHosts || {};

  /* The window's total: finished pages plus every open tab, including this one
     and including tabs you cannot see. The worker keeps them separate so
     nothing is counted twice. */
  const sessionBytes = (snap.sessionCommittedBytes || 0) + (snap.liveBytes || 0);
  const sessionG = co2(sessionBytes);

  const pageG = co2(pageBytes);
  const siteG = co2((snap.siteCommittedBytes || 0) + (liveHosts[openHost] || 0));
  const siteVisits = snap.siteVisits || 0;
  const openTabs = snap.openTabs ?? snap.liveTabs ?? 0;

  /* This page: grade, CO₂e, and something to picture. */
  const green = snap.breakdown?.green === true;
  const r = pageBytes ? M.gradeOf(pageBytes, green) : null;
  const chip = $("grade");
  chip.textContent = r ? r.grade : "–";
  chip.className = "chip-grade" + (r ? " g-" + r.grade.toLowerCase().replace("+", "plus") : "");
  chip.title = r
    ? (r.lighterThan ? `Lighter than ${r.lighterThan}% of web pages` : "Heavier than half of web pages") +
      " (Sustainable Web Design rating, by page weight)"
    : "No grade until the page has loaded";
  setBig("page-co2", pageG);
  /* The figure takes the grade's colour, as the badge does. */
  const band = !r ? "" : r.lighterThan >= 80 ? "" : r.lighterThan >= 60 ? "mid" : "low";
  $("page-co2").closest(".hero").classList.toggle("mid", band === "mid");
  $("page-co2").closest(".hero").classList.toggle("low", band === "low");
  $("page-rank").textContent = r
    ? (r.lighterThan ? `Lighter than ${r.lighterThan}% of web pages` : "Heavier than half of web pages")
    : snap.host ? "Measuring…" : "Not a web page";
  $("page-sub").textContent = pageBytes
    ? `${formatBytes(pageBytes)} · each visit ≈ driving ${M.formatDistance(M.equivalents(pageG).metresDriven)}`
    : "";
  $("page-sub").title = pageBytes ? `Energy: ${formatWh(pageBytes)} a visit (${M.formula(grid, embodied)})` : "";
  $("present").disabled = !snap.host;

  $("session-line").textContent = `${formatCO2(sessionG)} · ${formatBytes(sessionBytes)}`;
  $("session-line").title = `Since ${formatSince(snap.sessionSince)} · ${plural(openTabs, "open tab")}` +
    (snap.fromCache ? ` · ${plural(snap.fromCache, "cache hit")} ignored` : "");

  /* Only when it says more than the page figure: after a second visit. */
  $("site-line").textContent = snap.host && siteVisits > 1
    ? `${snap.host} this window: ${formatCO2(siteG)} · ${plural(siteVisits, "visit")}`
    : "";
  $("site-line").hidden = !$("site-line").textContent;

  paintBreakdown(snap.breakdown, snap.budgetBytes);
  paintMeasure(snap);
  paintAudit(snap.audit, snap.host);

  /* by site: committed pages plus whatever is open right now. The visit count
     on each row is the only place visits appear — ×1 included. */
  const combined = Object.entries(sites).map(([host, v]) => ({
    host,
    bytes: v.bytes || 0,
    visits: v.visits || 0,
    current: false
  }));

  for (const [host, bytes] of Object.entries(liveHosts)) {
    if (!host || !bytes) continue;
    const existing = combined.find((e) => e.host === host);
    if (existing) existing.bytes += bytes;
    else combined.push({ host, bytes, visits: 0, current: false });
  }

  const currentRow = combined.find((e) => e.host === openHost);
  if (currentRow) currentRow.current = true;

  combined.sort((a, b) => b.bytes - a.bytes);
  const entries = showAll ? combined : combined.slice(0, TOP_SITES);
  $("show-all").hidden = combined.length <= TOP_SITES;
  $("show-all").textContent = showAll ? "Show fewer" : `Show all ${combined.length}`;

  const list = $("top");
  list.textContent = "";

  if (!entries.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "Nothing counted yet — browse a site or two.";
    list.append(li);
  } else {
    for (const item of entries) {
      const li = document.createElement("li");

      const h = document.createElement("span");
      h.className = "host";
      h.textContent = item.host;

      if (item.current) {
        const badge = document.createElement("span");
        badge.className = "now";
        badge.textContent = "now";
        h.append(badge);
      }

      if (item.visits > 0) {
        const v = document.createElement("span");
        v.className = item.visits > 1 ? "visits" : "visits visits-one";
        v.textContent = `×${item.visits}`;
        v.title = `${plural(item.visits, "visit")} this window`;
        h.append(v);
      }

      const g = document.createElement("span");
      g.className = "g";
      g.textContent = formatCO2(co2(item.bytes));
      g.title = formatBytes(item.bytes);

      li.append(h, g);
      list.append(li);
    }
  }

  /* what the ledger has collected */
  const m = snap.measured || {
    pages: 0,
    sites: 0,
    averageBytes: 0,
    measuredPages: 0,
    averageReady: false
  };

  const measuredPages = m.measuredPages || 0;
  const avgReady = Boolean(m.averageReady);

  /* One line; the arithmetic is in the tooltip and in the assessment. */
  /* Retention, the assessment and Clear history show once history is on or
     something is recorded: with neither, there is nothing to act on. */
  $("history-tools").hidden = !m.pages && historyMode !== "pages" && historyMode !== "sites";
  $("retention-row").hidden = historyMode !== "pages" && historyMode !== "sites";
  $("clear-pages").disabled = !m.pages;
  $("m-summary").textContent = !m.pages
    ? "No pages recorded yet"
    : `${plural(m.pages, "page")}` +
      (avgReady && m.averageBytes
        ? ` · ${formatBytes(m.averageBytes)} · ${formatCO2(co2(m.averageBytes))} a visit`
        : ` · average at ${M.MIN_MEASURED_PAGES} measured`);
  $("m-summary").title = avgReady && m.averageBytes
    ? `${formatBytes(m.averageBytes)} per measured visit × ${M.formula(grid, embodied)}`
    : `The average appears once ${M.MIN_MEASURED_PAGES} pages are measured; ${measuredPages} so far.`;

  $("open-assessment").disabled = !m.pages;
}

/* --- what this page is made of ------------------------------------------ */

function paintBreakdown(b, budgetBytes) {
  const list = $("files");
  list.textContent = "";
  $("breakdown").hidden = !b || !b.total;
  $("breakdown-empty").hidden = Boolean(b && b.total);
  if (!b || !b.total) return;

  const pct = (n) => Math.round((n / b.total) * 100);
  $("split-own").style.width = `${pct(b.sameSiteBytes)}%`;
  /* Name the largest other domains: a site's own second domain (bbci.co.uk
     for bbc.com) counts as "other", and only its name shows that. */
  $("split").textContent = `This site ${pct(b.sameSiteBytes)}% · other domains ${pct(b.otherDomainBytes)}%` +
    (b.otherDomains.length ? ", mostly:" : "");
  const domains = $("domains");
  domains.textContent = "";
  for (const d of b.otherDomains.slice(0, 3)) {
    const li = document.createElement("li");
    const h = document.createElement("span");
    h.className = "f other";
    h.textContent = d.host;
    const size = document.createElement("span");
    size.textContent = formatBytes(d.bytes);
    li.append(h, size);
    domains.append(li);
  }
  $("split").title = "Other domains are analytics, ads, embeds and CDNs, and may include the site's own second domain.";

  const notes = [];
  const budget = M.budgetStatus(b.total, budgetBytes);
  if (budget === "over") notes.push(`over its ${formatBytes(budgetBytes)} budget by ${formatBytes(b.total - budgetBytes)}`);
  else if (budget === "near") notes.push(`within 20% of its ${formatBytes(budgetBytes)} budget`);
  if (b.heavyImages) notes.push(plural(b.heavyImages, "image") + " over 200 KB");
  if (b.legacyImages) notes.push(plural(b.legacyImages, "JPEG/PNG image") + " that could be AVIF or WebP");
  if (b.fonts.count > 2) notes.push(`${b.fonts.count} font files, ${formatBytes(b.fonts.bytes)}`);
  $("findings").hidden = !notes.length;
  $("findings").textContent = notes.length ? "Worth a look: " + notes.join(" · ") + "." : "";
  $("files-summary").textContent = `Heaviest of ${plural(b.files, "file")}`;

  for (const f of b.top) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.className = "f" + (f.sameSite ? "" : " other");
    name.textContent = M.fileLabel(f.url);
    name.title = f.url + (f.sameSite ? "" : " (another domain)");
    const host = M.hostOf(f.url);
    if (host && !name.textContent.startsWith("a file from")) {
      const where = document.createElement("span");
      where.className = "where";
      where.textContent = host;
      name.append(where);
    }
    const size = document.createElement("span");
    size.textContent = formatBytes(f.bytes);
    li.append(name, size);
    list.append(li);
  }
}

/* --- first and returning visit -------------------------------------------- */

function paintMeasure(snap) {
  $("measure").disabled = !snap.host || snap.measuring;
  $("measure").textContent = snap.measuring ? "Measuring…" : "Measure caching";
  const m = snap.lastMeasure;
  const out = $("measure-result");
  out.hidden = !snap.measuring && !m;
  if (snap.measuring) {
    out.textContent = "Loading without the cache, then with it…";
  } else if (m) {
    const saved = m.cold > 0 ? Math.round((1 - m.warm / m.cold) * 100) : 0;
    out.textContent =
      `First visit ${formatBytes(m.cold)} · returning ${formatBytes(m.warm)}` +
      (m.cold > 0 ? ` · caching saves ${saved}%` : "") +
      (snap.audit ? " · added to the audit" : "");
    out.title = `${formatCO2(M.co2(m.cold, grid, embodied))} first, ${formatCO2(M.co2(m.warm, grid, embodied))} returning`;
  }
}

$("measure").addEventListener("click", async () => {
  const tabId = await activeTabId();
  $("measure").disabled = true;
  const p = chrome.runtime.sendMessage({ type: "measure-page", tabId });
  setTimeout(render, 300);
  const res = await p.catch(() => null);
  if (!res?.ok) window.alert(res?.error || "Could not measure this page.");
  render();
});

/* --- site audit ------------------------------------------------------------ */

function paintAudit(audit, host) {
  const running = Boolean(audit);
  $("audit-start").hidden = running;
  $("audit-stop").hidden = !running;
  $("audit-start").disabled = !host;
  $("audit-status").hidden = !running;
  if (running) {
    $("audit-status").textContent =
      `Auditing ${audit.host} · ${plural(audit.pages, "page")}, ${plural(audit.visits, "visit")}` +
      (audit.truncated ? " · 1,000-page limit reached" : "");
    $("audit-status").title = `Since ${formatSince(audit.startedAt)}. Pages are added as you leave them; Stop adds the ones still open.`;
  }
}

$("audit-start").addEventListener("click", async () => {
  const tabId = await activeTabId();
  const host = $("site").textContent;
  const name = window.prompt(
    `Name this audit of ${host}:`,
    `${host} — ${new Date().toLocaleDateString()}`
  );
  if (name === null) return;
  const res = await chrome.runtime.sendMessage({ type: "audit-start", tabId, name });
  if (!res?.ok) window.alert(res?.error || "Could not start the audit.");
  render();
});

$("audit-stop").addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "audit-stop" });
  render();
  if (res?.audit) openAuditReport(res.audit.id);
});

$("audit-open").addEventListener("click", () => openAuditReport());

$("present").addEventListener("click", async () => {
  const tabId = await activeTabId();
  if (tabId != null) chrome.tabs.create({ url: chrome.runtime.getURL(`present.html?tab=${tabId}`) });
});

function openAuditReport(id) {
  chrome.tabs.create({
    url: chrome.runtime.getURL("audit.html") + (id ? `#${id}` : "")
  });
}

/* --- actions ------------------------------------------------------------ */

/* A clear that does not say how much is being destroyed trains people to click
   through it. The prompt names the count and what survives. */
$("reset").addEventListener("click", async () => {
  if (
    !window.confirm(
      "Reset this window's totals to zero?\n\n" +
        "Your browsing history and audits stay."
    )
  ) {
    return;
  }

  const tabId = await activeTabId();
  try {
    await chrome.runtime.sendMessage({ type: "reset-session", tabId });
  } catch {}
  render();
});

/* assessment.html is an extension page: it polls the worker itself, so opening
   it is the whole operation — nothing is exported or handed over. */
$("open-assessment").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("assessment.html") });
});

$("clear-pages").addEventListener("click", async () => {
  let pages = 0;
  try {
    const snap = await chrome.runtime.sendMessage({
      type: "snapshot",
      tabId: await activeTabId()
    });
    pages = snap?.measured?.pages || 0;
  } catch {}

  if (!pages) return;

  if (
    !window.confirm(
      `Delete your browsing history (${plural(pages, "page")})?\n\n` +
        "This cannot be undone. Audits and this window's totals stay."
    )
  ) {
    return;
  }

  await chrome.runtime.sendMessage({ type: "clear-pages" });
  render();
});

/* --- settings ----------------------------------------------------------- */

async function loadSettings() {
  const local = await chrome.storage.local.get({
    grid: M.DEFAULT_GRID,
    readout: true,
    badgePos: null,
    embodied: false,
    history: "off",
    retentionDays: 90
  });

  grid = Number(local.grid) || M.DEFAULT_GRID;
  embodied = Boolean(local.embodied);

  showGrid();
  showBadgePos(local.badgePos, local.readout !== false);
  $("embodied").checked = embodied;
  showHistory(local.history);
  $("retention").value = String(local.retentionDays);
}

/* Browsing history is off unless turned on here; "unset", from earlier
   versions, is off too. */
function showHistory(history) {
  historyMode = history;
  if (history === "pages" || history === "sites") $("history-tools").hidden = false;
  $("retention-row").hidden = history !== "pages" && history !== "sites";
  $("history").value = history === "unset" ? "off" : history;
}

/* Where you are: the world average, a country or region, or a number of
   your own. The grid number is what is stored; the list shows whichever
   entry has it. */
const GRIDS = globalThis.CR_GRIDS?.data || {};
(() => {
  const sel = $("grid-area");
  const add = (value, text) => sel.append(new Option(text, value));
  add(String(M.DEFAULT_GRID), `World average, 2025 (${M.DEFAULT_GRID})`);
  Object.values(GRIDS)
    .filter((a) => a.name !== "World")
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((a) => add(String(a.g), `${a.name} (${a.g})`));
  add("custom", "A number of your own…");
})();

function showGrid() {
  $("grid").value = grid;
  const match = [...$("grid-area").options].find((o) => o.value === String(grid));
  $("grid-area").value = match ? match.value : "custom";
  $("grid-row").hidden = Boolean(match);
}

$("grid-area").addEventListener("change", (e) => {
  if (e.target.value === "custom") { $("grid-row").hidden = false; $("grid").focus(); return; }
  grid = Number(e.target.value);
  save({ grid });
  showGrid();
  render();
});

function save(patch) {
  chrome.runtime.sendMessage({ type: "save-settings", settings: patch });
}

$("grid").addEventListener("change", (e) => {
  grid = Math.min(M.MAX_GRID, Math.max(1, Number(e.target.value) || M.DEFAULT_GRID));
  e.target.value = grid;
  save({ grid });
  render();
  if ($("grid-area").value !== "custom") showGrid();
});

$("embodied").addEventListener("change", (e) => {
  embodied = e.target.checked;
  save({ embodied });
  render();
});

/* The badge's position: a preset, or "custom" once dragged elsewhere. */
/* One list for the badge: a position, where it was dragged, or Hidden
   (stored as readout: false, so the position is kept for when it returns). */
let badgePos = null, badgeShown = true;
function showBadgePos(p = badgePos, shown = badgeShown) {
  badgePos = p; badgeShown = shown;
  const v = p ? `${p.x},${p.y}` : "1,1";
  const preset = [...$("badge-pos").options].some((o) => o.value === v);
  $("badge-pos-custom").hidden = preset;
  $("badge-pos").value = !shown ? "hidden" : preset ? v : "custom";
}

$("badge-pos").addEventListener("change", (e) => {
  const v = e.target.value;
  if (v === "hidden") { save({ readout: false }); return; }
  if (v === "custom") { save({ readout: true }); return; }
  const [x, y] = v.split(",").map(Number);
  save({ readout: true, badgePos: { x, y } });
});


$("history").addEventListener("change", (e) => {
  if (
    e.target.value === "sites" &&
    !window.confirm(
      "Keep sites only?\n\nPages already recorded are folded into their " +
        "sites, and their full addresses are deleted. This cannot be undone."
    )
  ) {
    loadSettings();
    return;
  }
  save({ history: e.target.value });
});

$("retention").addEventListener("change", (e) => {
  const days = Number(e.target.value);
  if (
    days &&
    !window.confirm(
      `Delete recorded history older than ${days} days?\n\n` +
        "Older history is deleted now and from then on."
    )
  ) {
    loadSettings();
    return;
  }
  save({ retentionDays: days });
});

/* A change made elsewhere (the assessment's grid box) reaches this panel too. */
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.grid) {
    grid = Number(changes.grid.newValue) || M.DEFAULT_GRID;
    showGrid();
  }
  if (changes.embodied) {
    embodied = Boolean(changes.embodied.newValue);
    $("embodied").checked = embodied;
  }
  if (changes.readout || changes.badgePos) {
    showBadgePos(changes.badgePos ? changes.badgePos.newValue : badgePos,
      changes.readout ? changes.readout.newValue !== false : badgeShown);
  }
  if (changes.history) showHistory(changes.history.newValue);
  if (changes.retentionDays) $("retention").value = String(changes.retentionDays.newValue);
  if (changes.grid || changes.embodied) render();
});

/* --- loop, gated on visibility ----------------------------------------- */

let timer = null;

function startLoop() {
  if (timer) return;
  render();
  timer = setInterval(render, 2000); // tab events also trigger a render
}

function stopLoop() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") startLoop();
  else stopLoop();
});

loadSettings()
  .then(() => {
    if (document.visibilityState === "visible") startLoop();
    else render();
  })
  .catch(() => startLoop());

chrome.tabs.onActivated.addListener(render);
chrome.tabs.onUpdated.addListener((_id, info) => {
  if (info.status === "complete" || info.url) render();
});
chrome.tabs.onRemoved.addListener(render);
chrome.tabs.onCreated.addListener(render);
chrome.windows.onFocusChanged.addListener(render);
