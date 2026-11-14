/* ============================================================================
   panel.js — Carbon Readout v8.8.0

   THE SESSION PANEL, PLUS WHAT THE LEDGER HAS COLLECTED.

   WHAT CHANGED IN 8.8.0
   • The "Whole site" sitemap crawl is gone: it required an http(s) URL, kept
     receiving a file:// path, and failed silently. Three read-only counters
     replace it — pages recorded, websites recorded, average page weight — plus
     a button that opens the assessment and one that clears the ledger.
   • Nothing here is configured or triggered. The ledger fills as you browse.

   WHAT THE SESSION PANEL STILL SHOWS
   • Session total for this window, open tabs, this page, and the ranked site
     list with ×N visit counts. This is the readout; the ledger is the report.

   THE WORKER CONTRACT this file depends on, from snapshotFor() in background.js:
     host, path, pageBytes, sessionCommittedBytes, sessionTotalBytes,
     sessionVisits, sessionSince, liveBytes, liveTabs, liveHosts, sites,
     siteCommittedBytes, siteVisits, fromCache, cold, openTabs, measured,
     settings, workerVersion
   If the version line shows two different numbers, background.js is stale and
   some of these will be missing.

   Units are decimal (1 MB = 1,000,000 bytes), matching the GB the carbon maths
   divides by, so bytes and CO2 reconcile on screen.
   ========================================================================= */

const PANEL_VERSION = "8.8.0";

const KWH_PER_GB = 0.194;          // operational: 0.055 + 0.059 + 0.080
const KWH_PER_GB_EMBODIED = 0.106; // 0.012 + 0.013 + 0.081
const DEFAULT_GRID = 494;          // gCO2e/kWh, global average

const $ = (id) => document.getElementById(id);

let grid = DEFAULT_GRID;
let embodied = false;

const kwhPerGb = () => KWH_PER_GB + (embodied ? KWH_PER_GB_EMBODIED : 0);
const co2 = (bytes) => ((bytes || 0) / 1e9) * kwhPerGb() * grid;

function formatCO2(g) {
  if (!isFinite(g) || g <= 0) return "0 mg";
  if (g < 1) return `${(g * 1000).toFixed(1)} mg`;
  return `${g.toFixed(3)} g`;
}

/* Decimal units, matching the GB the carbon maths divides by. Binary units made
   6.28 MB print as "6.0 MB" beside a decimal-derived CO2 figure, so the two
   columns never reconciled on screen. */
function formatBytes(b) {
  if (!b) return "0 B";
  if (b < 1000) return `${Math.round(b)} B`;
  if (b < 1e6) return `${(b / 1e3).toFixed(0)} KB`;
  return `${(b / 1e6).toFixed(2)} MB`;
}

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

/* The version line is the fastest way to see whether what is loaded matches what
   is on disk. Both numbers come from the running code, not from a file. */
function renderVersions(workerVersion) {
  const el = $("versions");
  if (!el) return;

  const worker = workerVersion || "not responding";

  if (worker === PANEL_VERSION) {
    el.textContent = `panel ${PANEL_VERSION} · worker ${worker}`;
    el.className = "version";
    el.title = "Both halves are the same build.";
  } else {
    el.textContent = `panel ${PANEL_VERSION} · worker ${worker} — reload the extension`;
    el.className = "version mismatch";
    el.title =
      "The two halves are different builds. Reload on chrome://extensions or " +
      "about:debugging, then close and reopen this panel. If the worker still " +
      "shows an old number, background.js on disk is not the current file.";
  }
}

async function activeTabId() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab?.id;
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

  $("open-tabs").textContent = String(snap.openTabs ?? 0);
  $("cache-note").textContent = snap.fromCache
    ? `${plural(snap.fromCache, "cache hit")} ignored`
    : "";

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

  /* session hero */
  $("session-co2").innerHTML =
    sessionG < 1
      ? `${(sessionG * 1000).toFixed(1)} <small>mg CO₂e</small>`
      : `${sessionG.toFixed(3)} <small>g CO₂e</small>`;

  $("session-sub").textContent =
    `since ${formatSince(snap.sessionSince)} · ` + plural(openTabs, "open tab");

  $("session-tabs").textContent = String(openTabs);
  $("session-bytes").textContent = formatBytes(sessionBytes);
  $("session-energy").textContent = formatWh(sessionBytes);

  /* this page */
  $("page-co2").textContent = formatCO2(pageG);
  $("site-co2").textContent = formatCO2(siteG);
  $("site-visits").textContent = siteVisits
    ? `${plural(siteVisits, "visit")} this window`
    : "—";
  $("weight").textContent = formatBytes(pageBytes);
  $("energy").textContent = formatWh(pageBytes);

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
  const entries = combined.slice(0, 8);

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
  const m = snap.measured || { pages: 0, sites: 0, averageBytes: 0 };
  $("m-pages").textContent = fmtInt(m.pages);
  $("m-sites").textContent = fmtInt(m.sites);
  $("m-average").textContent = m.averageBytes
    ? `${formatBytes(m.averageBytes)} · ${formatCO2(co2(m.averageBytes))}`
    : "—";
  $("open-assessment").disabled = !m.pages;
}

/* --- actions ------------------------------------------------------------ */

$("reset").addEventListener("click", async () => {
  const tabId = await activeTabId();
  try {
    await chrome.runtime.sendMessage({ type: "reset-session", tabId });
  } catch {}
  try {
    await chrome.storage.session.remove("collapsedSites");
  } catch {}
  render();
});

/* assessment.html is an extension page: it polls the worker itself, so opening
   it is the whole operation — nothing is exported or handed over. */
$("open-assessment").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("assessment.html") });
});

$("clear-pages").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "clear-pages" });
  render();
});

/* --- settings ----------------------------------------------------------- */

async function loadSettings() {
  const local = await chrome.storage.local.get({
    grid: DEFAULT_GRID,
    readout: true,
    embodied: false
  });

  grid = Number(local.grid) || DEFAULT_GRID;
  embodied = Boolean(local.embodied);

  $("grid").value = grid;
  $("readout").checked = local.readout !== false;
  $("embodied").checked = embodied;
}

function save(patch) {
  chrome.runtime.sendMessage({ type: "save-settings", settings: patch });
}

$("grid").addEventListener("change", (e) => {
  grid = Math.min(1200, Math.max(1, Number(e.target.value) || DEFAULT_GRID));
  e.target.value = grid;
  save({ grid });
  render();
});

$("embodied").addEventListener("change", (e) => {
  embodied = e.target.checked;
  save({ embodied });
  render();
});

$("readout").addEventListener("change", (e) => {
  save({ readout: e.target.checked });
});

/* --- loop, gated on visibility ----------------------------------------- */

let timer = null;

function startLoop() {
  if (timer) return;
  render();
  timer = setInterval(render, 800);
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
