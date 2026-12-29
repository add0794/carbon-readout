/* ============================================================================
   background.js — Carbon Readout

   Counts the bytes each tab transfers, holds per-window sessions, and writes the
   page ledger the assessment reads. Pure logic lives in model.js.

   VIEWS
   beginView() closes the page a tab is leaving and opens the next one. It
   records the outgoing page only when it is genuinely a different page, has
   bytes, or has settled for VIEW_SETTLE_MS. A view begun by tabs.onUpdated
   waits for its document's hello, which claims it instead of beginning it
   again (that double call was a second, phantom visit per page).

   SESSIONS ARE SEPARATE FROM THE LEDGER
   Per-window totals, visit counts and the per-site map drive the panel and the
   chip, and die with the window. The ledger is a longer-lived record for the
   report. The two are never summed into one figure.

   STORAGE (one key per tab and per page, so a write touches only what changed)
     session  tab:<tabId>  { host, path, url, docId, windowId, fromCache,
                             lastRouteAt, lastVisitAt, viewStartedAt, awaitingDoc,
                             lastRecordKey, lastRecordAt,
                             live: { url: {bytes, type, exact, t} } }
     session  sessions     { windowId: { bytes, visits, since, sites: {
                             host: { bytes, visits, updated } } } }
     local    page:<url>   { url, host, bytes, bytesTotal, measuredLoads, types,
                             typesTotal, visits, firstSeen, lastSeen, unmeasured,
                             days: { "YYYY-MM-DD": {bytes, visits, types} } }
     local    grid, readout, embodied, assessmentPeriodDays
   Before 8.17 tabs and pages were single keys; load() and loadLedger() split
   them on first run.
   ========================================================================= */

/* From the manifest: the one place the version is written. */
const WORKER_VERSION = chrome.runtime.getManifest().version;

/* Chrome runs this as a service worker and loads model.js here; Firefox lists
   model.js ahead of this file in background.scripts. */
if (typeof importScripts === "function") importScripts("model.js");

const { hostOf, pathOf, urlKeyOf, dayKey, mergeEntry, summariseLedger } =
  globalThis.CR_MODEL;

const TABS_KEY = "tabs";
const SESSIONS_KEY = "sessions";
const PAGES_KEY = "pages";

const MAX_URLS_PER_TAB = 3000;
const MAX_LEDGER_PAGES = 2000;
const MAX_DAYS_PER_PAGE = 400;
const ROUTE_MIN_MS = 400;
const TAB_COUNT_TTL_MS = 1000;
const PRUNE_EVERY_MS = 2000;
const AWAIT_DOC_MS = 30000;

/* How long after a view or a record a repeat for the same page is still treated
   as the same view. One navigation produces tabs.onUpdated followed by the
   document's hello, tens of milliseconds apart; a reload happens seconds or
   minutes later. */
const VIEW_SETTLE_MS = 1000;

const HAS_SIDE_PANEL = Boolean(globalThis.chrome?.sidePanel?.open);
const HAS_SIDEBAR = Boolean(globalThis.chrome?.sidebarAction?.open);

console.info(
  `[carbon-readout] background ${WORKER_VERSION} — loaded ` +
    `(sidePanel: ${HAS_SIDE_PANEL}, sidebarAction: ${HAS_SIDEBAR})`
);

function safe(label, fn) {
  try {
    fn();
  } catch (e) {
    console.warn(`[carbon-readout] ${label} unavailable: ${e?.message || e}`);
  }
}

/* tabId -> per-tab live state, including the itemised byte map. */
let tabs = {};
/* windowId -> session { bytes, visits, since, sites } */
let sessions = {};

let ready = load();

/* Session storage holds one key per tab ("tab:<id>") plus "sessions", so a
   flush writes only what changed. Writing every tab's full byte map twice a
   second was the extension's largest standing cost. */
const TAB_PREFIX = "tab:";
const FLUSH_MS = 2000;

const dirtyTabs = new Set();
let sessionsDirty = false;

async function load() {
  try {
    const stored = await chrome.storage.session.get(null);
    const restored = { ...(stored[TABS_KEY] || {}) }; // pre-8.17 layout
    for (const [k, v] of Object.entries(stored)) {
      if (k.startsWith(TAB_PREFIX)) restored[k.slice(TAB_PREFIX.length)] = v;
    }
    tabs = { ...restored, ...tabs };
    sessions = { ...(stored[SESSIONS_KEY] || {}), ...sessions };
    if (stored[TABS_KEY]) {
      for (const k of Object.keys(stored[TABS_KEY])) dirtyTabs.add(k);
      await chrome.storage.session.remove(TABS_KEY);
      scheduleFlush();
    }
  } catch (e) {
    console.warn("[carbon-readout] could not read stored state:", e);
  }
}

let flushTimer = null;

function scheduleFlush(tabId) {
  if (tabId != null) dirtyTabs.add(String(tabId));
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushNow();
  }, FLUSH_MS);
}

async function flushNow() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const set = {};
  const remove = [];
  for (const key of dirtyTabs) {
    if (tabs[key]) set[TAB_PREFIX + key] = tabs[key];
    else remove.push(TAB_PREFIX + key);
  }
  dirtyTabs.clear();
  if (sessionsDirty) set[SESSIONS_KEY] = sessions;
  sessionsDirty = false;

  try {
    if (Object.keys(set).length) await chrome.storage.session.set(set);
    if (remove.length) await chrome.storage.session.remove(remove);
  } catch (e) {
    console.warn("[carbon-readout] could not persist state:", e);
  }
}

/* --- helpers ------------------------------------------------------------ */

const TYPE_BY_EXT = {
  image: ["avif", "bmp", "gif", "ico", "jpeg", "jpg", "png", "svg", "webp"],
  script: ["js", "mjs", "cjs"],
  css: ["css"],
  font: ["woff", "woff2", "ttf", "otf", "eot"],
  media: ["mp4", "webm", "ogg", "mp3", "wav", "m4a", "aac", "mov"]
};

function classify(url, initiatorType) {
  const t = (initiatorType || "").toLowerCase();
  if (t === "img" || t === "image" || t === "imageset") return "image";
  if (t === "script") return "script";
  if (t === "css" || t === "link") return "css";
  if (t === "navigation") return "doc";
  if (t === "xmlhttprequest" || t === "fetch") return "xhr";
  if (t === "audio" || t === "video") return "media";
  if (t === "beacon") return "beacon";

  let ext = "";
  try {
    const p = new URL(url).pathname;
    const dot = p.lastIndexOf(".");
    if (dot > -1) ext = p.slice(dot + 1).toLowerCase();
  } catch {}

  for (const [type, exts] of Object.entries(TYPE_BY_EXT)) {
    if (exts.includes(ext)) return type;
  }
  return "other";
}

const SETTING_DEFAULTS = {
  grid: CR_MODEL.DEFAULT_GRID,
  readout: true,
  embodied: false,
  /* Browsing history, for the assessment of your own browsing: off unless
     turned on in Settings. "off", "pages" or "sites" (origin only); "unset",
     from earlier versions that asked first, also means off. */
  history: "off",
  /* Older history is deleted; 0 keeps everything until cleared. */
  retentionDays: 90
};

async function settings() {
  return chrome.storage.local.get(SETTING_DEFAULTS);
}

/* The two settings recordPage needs, kept in memory. */
let prefs = { history: "off", retentionDays: 90 };
const prefsReady = settings()
  .then((s) => { prefs = { history: s.history, retentionDays: s.retentionDays }; })
  .catch(() => {});

/* --- tab and session state ---------------------------------------------- */

function state(tabId) {
  const key = String(tabId);
  if (!tabs[key]) {
    tabs[key] = {
      host: "",
      path: "",
      url: "",
      docId: null,
      windowId: null,
      lastRouteAt: 0,
      lastVisitAt: 0,
      viewStartedAt: 0,
      lastRecordKey: "",
      lastRecordAt: 0,
      awaitingDoc: false,
      fromCache: 0,
      live: {}
    };
  }
  if (!tabs[key].live) tabs[key].live = {};
  return tabs[key];
}

function sessionFor(windowId) {
  const key = String(windowId);
  if (!sessions[key]) {
    sessions[key] = { bytes: 0, visits: 0, since: Date.now(), sites: {} };
    sessionsDirty = true;
  }
  if (!sessions[key].sites) sessions[key].sites = {};
  return sessions[key];
}

function totalOf(live) {
  let total = 0;
  for (const r of Object.values(live || {})) total += r.bytes || 0;
  return total;
}

/* Total plus per-type totals, from an itemised byte map. */
function summarise(live) {
  const types = {};
  let total = 0;
  for (const r of Object.values(live || {})) {
    const t = r.type || "other";
    const b = r.bytes || 0;
    types[t] = (types[t] || 0) + b;
    total += b;
  }
  return { total, types };
}

const lookingUp = new Set();

async function resolveWindowId(tabId) {
  const st = state(tabId);
  if (st.windowId != null) return st.windowId;
  if (lookingUp.has(tabId)) return null;
  lookingUp.add(tabId);
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab?.windowId != null) {
      st.windowId = tab.windowId;
      sessionFor(tab.windowId);
      return tab.windowId;
    }
  } catch {
    // Tab already gone.
  } finally {
    lookingUp.delete(tabId);
  }
  return null;
}

/* --- byte accounting, itemised ------------------------------------------ */

/* Header sizes. Chrome's Resource Timing counts every response's headers as
   a fixed 300 bytes (fixedHeader); webRequest sees the real headers (hdr).
   Where both report the same fetch, the exact size uses the real headers,
   whichever report arrives first. Calibrated against DevTools: see
   tools/calibrate.js and METHODOLOGY.md. */
function account(tabId, url, bytes, src, initiatorType, fixedHeader, hdr) {
  if (!url || !bytes || bytes <= 0) return;
  const st = state(tabId);
  const now = Date.now();
  const type = classify(url, initiatorType);
  const prev = st.live[url];

  if (src === "wr" && prev?.exact && prev.fixedHeader && prev.hdr == null &&
      now - (prev.t || 0) <= CR_MODEL.RECOUNT_AFTER_MS) {
    prev.bytes += hdr - CR_MODEL.FIXED_HEADER_BYTES;
    prev.hdr = hdr;
    scheduleFlush(tabId);
    return;
  }
  if (src === "rt" && fixedHeader && prev?.hdr != null && !prev.exact && bytes > CR_MODEL.FIXED_HEADER_BYTES) {
    bytes += prev.hdr - CR_MODEL.FIXED_HEADER_BYTES;
  }

  /* Past the cap, a new URL's bytes go into one running entry per type, so a
     page that polls forever keeps a bounded map and its total still counts. */
  const key =
    st.live[url] || Object.keys(st.live).length < MAX_URLS_PER_TAB
      ? url
      : `overflow:${type}`;

  const rec = st.live[key];
  const next =
    key === url
      ? mergeEntry(rec, bytes, src === "rt", now)
      : { bytes: (rec?.bytes || 0) + bytes, exact: false, t: now };
  if (!next) return;

  /* An exact report carries the real initiatorType; an estimate keeps the
     type it already had. */
  next.type = !rec || (src === "rt" && !rec.exact) ? type : rec.type;
  if (key === url) {
    if (src === "wr" && hdr != null) next.hdr = hdr;
    else if (rec?.hdr != null && next.exact === rec.exact) next.hdr = rec.hdr;
    else if (src === "rt" && rec?.hdr != null) next.hdr = rec.hdr; // corrected above
    if (src === "rt") next.fixedHeader = Boolean(fixedHeader);
  }
  st.live[key] = next;
  scheduleFlush(tabId);
}

/* --- the page ledger ----------------------------------------------------
   Written when a page is left, because bytes are only knowable then.

   The guard at the top is the 8.14.1 fix: recordPage is called from beginView
   and from tab removal. When a navigation and a tab close happen inside the
   settle window, both describe the same visit, and the second must not add
   another.
   ---------------------------------------------------------------------- */

/* Every ledger read-modify-write runs through this chain. Unserialised, closing
   a window fired one recordPage per tab at once and only the last write
   survived. */
let ledgerQueue = Promise.resolve();

function withLedger(fn) {
  const run = ledgerQueue.then(fn);
  ledgerQueue = run.catch(() => {});
  return run;
}

async function recordPage(st) {
  if (!st.url) return;

  /* Loads made by "Measure caching" are not visits. The
     view left after measuring ("done") is skipped once, then recording
     resumes. */
  if (st.measuring) {
    if (st.measuring === "done") st.measuring = null;
    return;
  }

  const key = urlKeyOf(st.url);
  if (!key) return;

  const now = Date.now();
  if (st.lastRecordKey === key && now - (st.lastRecordAt || 0) < VIEW_SETTLE_MS) {
    return; // same visit, second caller
  }
  st.lastRecordKey = key;
  st.lastRecordAt = now;

  /* Everything recorded is taken from st now, before the first await:
     beginView() moves st on to the next view without waiting for this. */
  const url = st.url;
  const live = st.live || {};
  const host = hostOf(url) || st.host || "";
  await auditReady;

  const { total, types } = summarise(live);
  const measuredNow = total > 0;

  /* An audit takes its own snapshot of the files, whatever the history
     setting: starting one is an explicit choice about one site. */
  const audited = inActiveAudit(host) ? CR_MODEL.analysePage(live, host) : null;

  return withLedger(async () => {
    if (audited) await writeAuditPage(key, audited, now);
    await prefsReady;
    if (prefs.history !== "pages" && prefs.history !== "sites") return;
    const k = prefs.history === "sites" ? CR_MODEL.siteKeyOf(url) : key;
    await writePage(k, host, total, types, measuredNow, now);
  });
}

async function writePage(key, host, total, types, measuredNow, now) {
  try {
    const pages = await ledgerPages();
    const prev = pages[key] || {};

    /* Records written before the running sum existed are seeded from their last
       weight, so an average starts from something true rather than from zero. */
    const prevBytes = prev.bytes || 0;
    const prevTotal =
      typeof prev.bytesTotal === "number" ? prev.bytesTotal : prevBytes;
    const prevLoads =
      typeof prev.measuredLoads === "number"
        ? prev.measuredLoads
        : prevBytes > 0
          ? 1
          : 0;
    const prevTypesTotal = prev.typesTotal || prev.types || {};

    const typesTotal = { ...prevTypesTotal };
    if (measuredNow) {
      for (const [t, b] of Object.entries(types)) {
        typesTotal[t] = (typesTotal[t] || 0) + b;
      }
    }

    /* Per-day totals, so a "last N days" view sums only those days instead of
       the page's all-time bytes. Records from before this existed carry none;
       the dashboard falls back to lastSeen for them. */
    const days = { ...(prev.days || {}) };
    const today = dayKey(now);
    const day = days[today] || { bytes: 0, visits: 0, types: {} };
    day.visits += 1;
    if (measuredNow) {
      day.bytes += total;
      const dt = { ...day.types };
      for (const [t, b] of Object.entries(types)) dt[t] = (dt[t] || 0) + b;
      day.types = dt;
    }
    days[today] = day;
    const dayKeys = Object.keys(days).sort();
    for (const d of dayKeys.slice(0, Math.max(0, dayKeys.length - MAX_DAYS_PER_PAGE))) {
      delete days[d];
    }

    const rec = {
      url: key,
      host,
      bytes: measuredNow ? total : prevBytes,
      types: measuredNow ? types : prev.types || {},
      bytesTotal: prevTotal + (measuredNow ? total : 0),
      measuredLoads: prevLoads + (measuredNow ? 1 : 0),
      typesTotal,
      visits: (prev.visits || 0) + 1,
      days,
      firstSeen: prev.firstSeen || now,
      lastSeen: now,
      unmeasured: !measuredNow && prevTotal === 0
    };

    /* One key per page: leaving a page writes that page, not the ledger. */
    await chrome.storage.local.set({ [PAGE_PREFIX + key]: rec });
    pages[key] = rec;

    /* Bound the ledger by dropping the least recently seen pages. */
    const keys = Object.keys(pages);
    if (keys.length > MAX_LEDGER_PAGES) {
      const drop = keys
        .sort((a, b) => (pages[a].lastSeen || 0) - (pages[b].lastSeen || 0))
        .slice(0, keys.length - MAX_LEDGER_PAGES);
      await chrome.storage.local.remove(drop.map((k) => PAGE_PREFIX + k));
      for (const k of drop) delete pages[k];
    }
    ledgerChanged();
    if (now - lastRetention > RETENTION_EVERY_MS) await applyRetention();
  } catch (e) {
    console.warn("[carbon-readout] could not record page:", e);
  }
}

/* --- the ledger in memory ----------------------------------------------
   Read from storage once per worker start, then kept current by writePage,
   so the panel's and the assessment's polls never touch disk. The sorted
   list and its summary are rebuilt only after a write.
   ---------------------------------------------------------------------- */

const PAGE_PREFIX = "page:";
let ledgerMap = null;
let ledgerLoading = null;
let ledgerView = null; // { pages, measured }

function ledgerPages() {
  if (ledgerMap) return Promise.resolve(ledgerMap);
  if (!ledgerLoading) ledgerLoading = loadLedger();
  return ledgerLoading;
}

async function loadLedger() {
  const map = {};
  try {
    const stored = await chrome.storage.local.get(null);
    for (const [k, v] of Object.entries(stored)) {
      if (k.startsWith(PAGE_PREFIX)) map[k.slice(PAGE_PREFIX.length)] = v;
    }

    /* Pre-8.17 layout: the whole ledger under one "pages" key. Split it once. */
    const legacy = stored[PAGES_KEY];
    if (legacy && typeof legacy === "object") {
      const split = {};
      for (const [k, v] of Object.entries(legacy)) {
        if (!map[k]) {
          map[k] = v;
          split[PAGE_PREFIX + k] = v;
        }
      }
      if (Object.keys(split).length) await chrome.storage.local.set(split);
      await chrome.storage.local.remove(PAGES_KEY);
    }
  } catch (e) {
    console.warn("[carbon-readout] could not read the ledger:", e);
  }
  ledgerMap = map;
  await applyRetention();
  return map;
}

/* --- retention and sites-only -------------------------------------------
   Both rewrite stored records, so both run inside withLedger (or from
   loadLedger, which it awaits). */

const DAY_MS = 86400000;
const RETENTION_EVERY_MS = 3600000;
let lastRetention = 0;

async function applyRetention() {
  lastRetention = Date.now();
  await prefsReady;
  const days = Number(prefs.retentionDays) || 0;
  if (!days || !ledgerMap) return;
  const cutoff = Date.now() - days * DAY_MS;

  const set = {};
  const remove = [];
  for (const [k, rec] of Object.entries(ledgerMap)) {
    const kept = CR_MODEL.retain(rec, cutoff);
    if (kept === rec) continue;
    if (kept) {
      ledgerMap[k] = kept;
      set[PAGE_PREFIX + k] = kept;
    } else {
      delete ledgerMap[k];
      remove.push(PAGE_PREFIX + k);
    }
  }
  try {
    if (remove.length) await chrome.storage.local.remove(remove);
    if (Object.keys(set).length) await chrome.storage.local.set(set);
  } catch (e) {
    console.warn("[carbon-readout] could not apply retention:", e);
  }
  if (remove.length || Object.keys(set).length) ledgerChanged();
}

/* Switching to sites-only folds every page record into its site's record, so
   the full addresses are gone from storage, not just hidden. */
async function convertToSites() {
  const map = await ledgerPages();
  const sites = CR_MODEL.toSites(map);
  const oldKeys = Object.keys(map).filter((k) => !(k in sites));
  try {
    await chrome.storage.local.set(
      Object.fromEntries(Object.entries(sites).map(([k, v]) => [PAGE_PREFIX + k, v]))
    );
    if (oldKeys.length) await chrome.storage.local.remove(oldKeys.map((k) => PAGE_PREFIX + k));
  } catch (e) {
    console.warn("[carbon-readout] could not convert to sites:", e);
    return;
  }
  for (const k of Object.keys(map)) delete map[k];
  Object.assign(map, sites);
  ledgerChanged();
}

/* --- site audits ---------------------------------------------------------
   An audit records one site's pages, with what each is made of, from Start
   to Stop. Storage, one key per audited page so a page leave writes one
   small entry:
     local  activeAudit             id of the running audit, if any
     local  audit:<id>              { id, name, host, startedAt, stoppedAt,
                                      pages, visits, bytes, truncated }
     local  auditpage:<id>:<url>    { url, visits, measuredLoads, bytesTotal,
                                      typesTotal, sameSiteTotal,
                                      otherDomainTotal, firstSeen, lastSeen,
                                      lastLoad: analysePage() + at }
   ---------------------------------------------------------------------- */

const AUDIT_PREFIX = "audit:";
const AUDIT_PAGE_PREFIX = "auditpage:";
const ACTIVE_AUDIT_KEY = "activeAudit";
const MAX_AUDIT_PAGES = 1000;

let activeAudit = null;
const auditReady = (async () => {
  try {
    const { [ACTIVE_AUDIT_KEY]: id } = await chrome.storage.local.get(ACTIVE_AUDIT_KEY);
    if (!id) return;
    const { [AUDIT_PREFIX + id]: meta } = await chrome.storage.local.get(AUDIT_PREFIX + id);
    activeAudit = meta && !meta.stoppedAt ? meta : null;
  } catch {
    // No audit, then.
  }
})();

function inActiveAudit(host) {
  return Boolean(activeAudit && host && CR_MODEL.sameSite(host, activeAudit.host));
}

function auditPageKey(id, url) {
  return `${AUDIT_PAGE_PREFIX}${id}:${url}`;
}

async function writeAuditPage(key, analysis, now) {
  const meta = activeAudit;
  if (!meta) return;
  const storeKey = auditPageKey(meta.id, key);
  try {
    const { [storeKey]: prev } = await chrome.storage.local.get(storeKey);
    if (!prev && meta.pages >= MAX_AUDIT_PAGES) {
      meta.truncated = true;
      await chrome.storage.local.set({ [AUDIT_PREFIX + meta.id]: meta });
      return;
    }
    const p = prev || {
      url: key, visits: 0, measuredLoads: 0, bytesTotal: 0, typesTotal: {},
      sameSiteTotal: 0, otherDomainTotal: 0, firstSeen: now, lastLoad: null
    };
    const measured = analysis.total > 0;
    p.visits += 1;
    p.lastSeen = now;
    if (measured) {
      p.measuredLoads += 1;
      p.bytesTotal += analysis.total;
      p.sameSiteTotal += analysis.sameSiteBytes;
      p.otherDomainTotal += analysis.otherDomainBytes;
      for (const [t, b] of Object.entries(analysis.types)) {
        p.typesTotal[t] = (p.typesTotal[t] || 0) + b;
      }
      p.lastLoad = { at: now, ...analysis };
    }

    if (!prev) meta.pages += 1;
    meta.visits += 1;
    meta.bytes += analysis.total;
    await chrome.storage.local.set({ [storeKey]: p, [AUDIT_PREFIX + meta.id]: meta });
  } catch (e) {
    console.warn("[carbon-readout] could not record audit page:", e);
  }
}

/* An audit measures first visits. Files the browser already saved would
   make pages look lighter (a BBC home page measured 3.41 MB on its own and
   937 KB in an audit straight after), so the saved files are cleared and the
   open page reloaded before the audit begins. The reload must begin a new
   view first: the page as it was, with saved files, is then recorded outside
   the audit. */
let auditStarting = null;

async function freshStart(tabId) {
  try {
    await chrome.browsingData.removeCache({});
  } catch (e) {
    console.warn("[carbon-readout] could not clear saved files:", e);
  }
  const st = tabs[String(tabId)];
  const before = st?.viewStartedAt || 0;
  try {
    await chrome.tabs.reload(Number(tabId), { bypassCache: true });
  } catch {
    return;
  }
  for (let i = 0; i < 30 && (tabs[String(tabId)]?.viewStartedAt || 0) === before; i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function startAudit(host, name) {
  await auditReady;
  if (activeAudit) return activeAudit;
  const now = Date.now();
  const meta = {
    id: now.toString(36),
    name: name || `${host} — ${new Date(now).toLocaleDateString()}`,
    host,
    startedAt: now,
    stoppedAt: null,
    pages: 0,
    visits: 0,
    bytes: 0,
    truncated: false
  };
  await chrome.storage.local.set({ [AUDIT_PREFIX + meta.id]: meta, [ACTIVE_AUDIT_KEY]: meta.id });
  activeAudit = meta;
  return meta;
}

/* Pages still open on the site have not been left, so Stop records them as
   they stand; otherwise an audit of a single page would come back empty. */
async function stopAudit() {
  await auditReady;
  const meta = activeAudit;
  if (!meta) return null;
  const now = Date.now();
  for (const st of Object.values(tabs)) {
    if (!st.url || !inActiveAudit(st.host)) continue;
    const key = urlKeyOf(st.url);
    if (key) await writeAuditPage(key, CR_MODEL.analysePage(st.live || {}, st.host), now);
  }
  meta.stoppedAt = now;
  activeAudit = null;
  await chrome.storage.local.set({ [AUDIT_PREFIX + meta.id]: meta });
  await chrome.storage.local.remove(ACTIVE_AUDIT_KEY);
  return meta;
}

async function listAudits() {
  const all = await chrome.storage.local.get(null);
  return Object.entries(all)
    .filter(([k]) => k.startsWith(AUDIT_PREFIX))
    .map(([, v]) => v)
    .sort((a, b) => b.startedAt - a.startedAt);
}

async function getAudit(id) {
  const all = await chrome.storage.local.get(null);
  const prefix = `${AUDIT_PAGE_PREFIX}${id}:`;
  return {
    meta: all[AUDIT_PREFIX + id] || null,
    pages: Object.entries(all).filter(([k]) => k.startsWith(prefix)).map(([, v]) => v)
  };
}

/* A running audit's meta is rewritten on every page, from memory: rename
   that copy too, or the next page puts the old name back. */
async function renameAudit(id, name) {
  const key = AUDIT_PREFIX + id;
  const { [key]: meta } = await chrome.storage.local.get(key);
  if (!meta) return false;
  meta.name = name;
  if (activeAudit?.id === id) activeAudit.name = name;
  await chrome.storage.local.set({ [key]: activeAudit?.id === id ? activeAudit : meta });
  return true;
}

async function deleteAudit(id) {
  if (activeAudit?.id === id) await stopAudit();
  const all = await chrome.storage.local.get(null);
  const prefix = `${AUDIT_PAGE_PREFIX}${id}:`;
  await chrome.storage.local.remove(
    Object.keys(all).filter((k) => k.startsWith(prefix)).concat(AUDIT_PREFIX + id)
  );
}

/* --- per-site settings ---------------------------------------------------
   For a site you audit: a page-weight budget, monthly views and audience mix
   for the annual estimate, and the green-hosting result. Written by
   audit.html, read here for the badge's budget colour.
     local  site:<host>  { budgetBytes, monthlyViews, audience: [{code, share}],
                           green: { green, hostedBy, checkedAt } }
   ---------------------------------------------------------------------- */

const SITE_PREFIX = "site:";
const siteSettings = {};
const sitesReady = (async () => {
  try {
    const all = await chrome.storage.local.get(null);
    for (const [k, v] of Object.entries(all)) {
      if (k.startsWith(SITE_PREFIX)) siteSettings[k.slice(SITE_PREFIX.length)] = v;
    }
  } catch {
    // No budgets, then.
  }
})();

function siteFor(host) {
  if (!host) return null;
  if (siteSettings[host]) return siteSettings[host];
  for (const [h, v] of Object.entries(siteSettings)) {
    if (CR_MODEL.sameSite(host, h)) return v;
  }
  return null;
}

/* Sends one hostname, the audited site's, to the Green Web Foundation —
   only when the user presses "Check green hosting" in the audit report. */
const HOST_RE = /^[a-z0-9.-]+$/i;

async function checkGreen(host) {
  if (!host || !HOST_RE.test(host)) throw new Error("Not a hostname.");
  const res = await fetch(
    `https://api.thegreenwebfoundation.org/api/v3/greencheck/${encodeURIComponent(host)}`,
    { credentials: "omit", referrerPolicy: "no-referrer" }
  );
  if (!res.ok) throw new Error(`Green Web Foundation returned ${res.status}.`);
  const j = await res.json();
  const green = { green: j.green === true, hostedBy: String(j.hosted_by || ""), checkedAt: Date.now() };
  const key = SITE_PREFIX + host;
  const { [key]: prev } = await chrome.storage.local.get(key);
  await chrome.storage.local.set({ [key]: { ...(prev || {}), green } });
  return green;
}

/* --- first and returning visit -------------------------------------------
   Reloads the tab bypassing the cache (a first visit), waits for it to
   settle, then navigates to the same address normally (a returning visit,
   served from cache where the site allows). Measures what crossed the
   network each time. The page as it was is recorded first; the measuring
   loads are not recorded as visits.
   ---------------------------------------------------------------------- */

const SETTLE_QUIET_MS = 2500;
const SETTLE_MAX_MS = 45000;

async function tabComplete(tabId) {
  try {
    return (await chrome.tabs.get(tabId)).status === "complete";
  } catch {
    throw new Error("The tab was closed.");
  }
}

/* Settled: a new view has begun since `since`, the tab has finished loading,
   and no bytes have arrived for SETTLE_QUIET_MS. */
async function settle(tabId, since) {
  const start = Date.now();
  let last = -1, quietSince = Date.now();
  while (Date.now() - start < SETTLE_MAX_MS) {
    await new Promise((r) => setTimeout(r, 500));
    const st = tabs[String(tabId)];
    if (!st) throw new Error("The tab was closed.");
    if ((st.viewStartedAt || 0) < since) continue;
    const total = totalOf(st.live);
    if (total !== last) { last = total; quietSince = Date.now(); continue; }
    if (Date.now() - quietSince >= SETTLE_QUIET_MS && (await tabComplete(tabId))) return total;
  }
  return Math.max(0, last);
}

async function measurePage(tabId) {
  await ready;
  const st = tabs[String(tabId)];
  if (!st?.url || !hostOf(st.url)) throw new Error("Not a trackable page.");
  if (st.measuring && st.measuring !== "done") throw new Error("Already measuring this tab.");
  const url = st.url;
  const host = st.host;

  st.measuring = null;
  await recordPage(st);
  st.measuring = "cold";
  /* The reloads are new documents at the same address: none may be taken
     for a hello still expected from an earlier navigation. */
  st.awaitingDoc = false;

  try {
    let since = Date.now();
    await chrome.tabs.reload(tabId, { bypassCache: true });
    const cold = await settle(tabId, since);

    tabs[String(tabId)].measuring = "warm";
    tabs[String(tabId)].awaitingDoc = false;
    since = Date.now();
    await chrome.tabs.update(tabId, { url });
    const warm = await settle(tabId, since);

    const result = { url: urlKeyOf(url), host, cold, warm, at: Date.now() };
    const now = tabs[String(tabId)];
    if (now) {
      now.measuring = "done";
      now.lastMeasure = result;
    }
    if (inActiveAudit(host)) await withLedger(() => writeAuditMeasure(result));
    return result;
  } catch (e) {
    const now = tabs[String(tabId)];
    if (now) now.measuring = null;
    throw e;
  }
}

async function writeAuditMeasure(m) {
  const meta = activeAudit;
  if (!meta) return;
  const key = auditPageKey(meta.id, m.url);
  const { [key]: prev } = await chrome.storage.local.get(key);
  const p = prev || {
    url: m.url, visits: 0, measuredLoads: 0, bytesTotal: 0, typesTotal: {},
    sameSiteTotal: 0, otherDomainTotal: 0, firstSeen: m.at, lastSeen: m.at, lastLoad: null
  };
  p.cold = m.cold;
  p.warm = m.warm;
  p.measuredAt = m.at;
  const write = { [key]: p };
  if (!prev) {
    meta.pages += 1;
    write[AUDIT_PREFIX + meta.id] = meta;
  }
  await chrome.storage.local.set(write);
}

safe("settings listener", () => {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [k, c] of Object.entries(changes)) {
      if (!k.startsWith(SITE_PREFIX)) continue;
      const h = k.slice(SITE_PREFIX.length);
      if (c.newValue) siteSettings[h] = c.newValue;
      else delete siteSettings[h];
    }
    if (changes.history) prefs.history = changes.history.newValue;
    if (changes.retentionDays) prefs.retentionDays = changes.retentionDays.newValue;
    if (changes.history?.newValue === "sites") withLedger(convertToSites);
    if (changes.retentionDays) withLedger(applyRetention);
  });
});

function ledgerChanged() {
  ledgerView = null;
}

async function ledgerSnapshot() {
  if (ledgerView) return ledgerView;
  const pages = Object.values(await ledgerPages());
  pages.sort((a, b) => (b.bytes || 0) - (a.bytes || 0));
  ledgerView = { pages, measured: summariseLedger(pages) };
  return ledgerView;
}

async function clearLedger() {
  const map = await ledgerPages();
  await chrome.storage.local.remove(Object.keys(map).map((k) => PAGE_PREFIX + k));
  for (const k of Object.keys(map)) delete map[k];
  ledgerChanged();
}

/* Every open tab with an http(s) URL, and what it has loaded so far. This is
   what lets the dashboard include pages that have not been left yet. */
function openPages() {
  const list = [];
  for (const t of Object.values(tabs)) {
    if (!t.url) continue;
    const host = hostOf(t.url);
    if (!host) continue; // chrome://, the Web Store, other extensions
    list.push({
      url: urlKeyOf(t.url) || t.url,
      host,
      path: t.path || pathOf(t.url),
      bytes: totalOf(t.live || {})
    });
  }
  return list;
}

/* --- the two halves of the session model --------------------------------
   Bytes are only knowable once you leave a page, so they commit then.
   A visit is knowable the moment a page opens, so it opens then. Mixing the
   two is what once made a site's count fall when a New Tab took focus.
   ---------------------------------------------------------------------- */

/* Both write only to a session that exists: a tab can finish closing after its
   window has, and sessionFor would bring that window's session back. */
function commitBytes(host, bytes, windowId) {
  if (!host || !bytes || windowId == null) return;
  const s = sessions[String(windowId)];
  if (!s) return;

  const entry = s.sites[host] || { bytes: 0, visits: 0, updated: 0 };
  entry.bytes += bytes;
  entry.updated = Date.now();
  s.sites[host] = entry;

  s.bytes += bytes;
  sessionsDirty = true;
  scheduleFlush();
}

function openVisit(host, windowId) {
  if (!host || windowId == null) return;
  const s = sessions[String(windowId)];
  if (!s) return;

  const entry = s.sites[host] || { bytes: 0, visits: 0, updated: 0 };
  entry.visits += 1;
  entry.updated = Date.now();
  s.sites[host] = entry;

  s.visits += 1;
  sessionsDirty = true;
  scheduleFlush();
}

/* THE 8.15.0 FIX LIVES HERE.

   st.url is pre-set by the "loading" handler before beginView ever runs, so on a
   fresh navigation it already names the page that is about to load. Recording
   "the page being left" then closed out a page that had not started, which is
   where the phantom zero-byte visit came from — and every page ended up with two
   visits, one of them empty.

   So record only when the outgoing page is genuinely different, or has bytes, or
   the settle window has passed (a reload). A first arrival records nothing. */
async function beginView(tabId, url, windowId, opts) {
  const st = state(tabId);
  if (windowId != null) st.windowId = windowId;

  const newHost = hostOf(url);
  const newKey = urlKeyOf(url);
  const now = Date.now();

  const prevKey = st.url ? urlKeyOf(st.url) : "";
  const settled = now - (st.viewStartedAt || 0) >= VIEW_SETTLE_MS;
  const hasBytes = Boolean(st.live && Object.keys(st.live).length);
  const keyChanged = Boolean(prevKey) && Boolean(newKey) && prevKey !== newKey;

  /* The switch to the new view happens before anything waits. A document's
     hello can arrive during any await; had awaitingDoc not been set yet, the
     hello would begin the same view a second time and leave the flag stuck,
     swallowing the next reload. recordPage() takes what it records from st
     before its own first await. */
  const leaving = st.url && (keyChanged || hasBytes || settled) ? recordPage(st) : null;
  const oldHost = st.host;
  const oldBytes = hasBytes ? totalOf(st.live) : 0;

  st.host = newHost;
  st.path = pathOf(url);
  st.url = url;
  st.lastRouteAt = now;
  st.viewStartedAt = now;
  st.live = {};
  st.fromCache = 0;
  /* A view begun by tabs.onUpdated is waiting for its document's hello, which
     must claim it rather than begin (and record) the same page a second time. */
  st.awaitingDoc = Boolean(opts?.expectDoc);
  scheduleFlush(tabId);

  /* Session bookkeeping, which may need to look up the window. */
  if (st.windowId == null) {
    const wid = await resolveWindowId(tabId);
    if (wid != null) st.windowId = wid;
  }
  if (st.windowId != null) sessionFor(st.windowId);

  if (oldHost && oldBytes) commitBytes(oldHost, oldBytes, st.windowId);

  if (
    newHost &&
    st.windowId != null &&
    now - (st.lastVisitAt || 0) >= ROUTE_MIN_MS
  ) {
    openVisit(newHost, st.windowId);
    st.lastVisitAt = now;
  }

  await leaving;
}

async function noteDocument(tabId, docId, url) {
  if (!docId) return;
  const st = state(tabId);
  if (st.docId === docId) return;
  st.docId = docId;

  if (
    st.awaitingDoc &&
    urlKeyOf(st.url) === urlKeyOf(url) &&
    Date.now() - (st.viewStartedAt || 0) < AWAIT_DOC_MS
  ) {
    st.awaitingDoc = false;
    st.url = url;
    scheduleFlush(tabId);
    return;
  }

  await beginView(tabId, url, st.windowId);
}

/* --- what the panel and the chip read ----------------------------------- */

/* The panel shows a few files, not the whole page. */
function trimBreakdown(a) {
  return {
    total: a.total,
    sameSiteBytes: a.sameSiteBytes,
    otherDomainBytes: a.otherDomainBytes,
    otherDomains: a.otherDomains.slice(0, 3),
    files: a.files,
    types: a.types,
    top: a.top.slice(0, 5),
    heavyImages: a.heavyImages.length,
    legacyImages: a.legacyImages.length,
    fonts: a.fonts
  };
}

async function snapshotFor(tabId) {
  await ready;
  await auditReady;
  await sitesReady;
  await pruneTabs();

  const st = tabs[String(tabId)] || { host: "", path: "", live: {}, windowId: null };
  let windowId = st.windowId;
  if (windowId == null) windowId = await resolveWindowId(tabId);

  const s = windowId != null ? sessions[String(windowId)] : null;
  const sites = (s && s.sites) || {};

  /* Every open tab in this window, whether or not it has been committed. */
  let liveBytes = 0;
  const liveHosts = {};
  let liveTabs = 0;

  for (const t of Object.values(tabs)) {
    if (windowId != null && t.windowId !== windowId) continue;
    if (!t.live) continue;
    const total = totalOf(t.live);
    if (!total) continue;
    liveTabs += 1;
    liveBytes += total;
    if (t.host) liveHosts[t.host] = (liveHosts[t.host] || 0) + total;
  }

  const ledgerNow = await ledgerSnapshot();
  const pageBytes = totalOf(st.live || {});
  const committedBytes = s?.bytes || 0;

  return {
    workerVersion: WORKER_VERSION,
    host: st.host || "",
    path: st.path || "",
    pageUrl: st.url || "",
    urlKey: urlKeyOf(st.url || ""),
    pageBytes,
    sessionCommittedBytes: committedBytes,
    sessionTotalBytes: committedBytes + liveBytes,
    sessionVisits: s?.visits || 0,
    sessionSince: s?.since || 0,
    liveBytes,
    liveTabs,
    liveHosts,
    sites,
    siteCommittedBytes: sites[st.host]?.bytes || 0,
    siteVisits: sites[st.host]?.visits || 0,
    fromCache: st.fromCache || 0,
    openTabs: await countOpenTabs(windowId),
    windowId,
    measured: ledgerNow.measured,
    audit: activeAudit,
    budgetBytes: siteFor(st.host)?.budgetBytes || 0,
    measuring: Boolean(st.measuring && st.measuring !== "done"),
    lastMeasure: st.lastMeasure && st.lastMeasure.url === urlKeyOf(st.url || "") ? st.lastMeasure : null,
    breakdown: st.live && hostOf(st.url || "")
      ? { ...trimBreakdown(CR_MODEL.analysePage(st.live, st.host)), green: siteFor(st.host)?.green?.green === true }
      : null
  };
}

let tabCountCache = { windowId: null, count: 0, at: 0 };

async function countOpenTabs(windowId) {
  const now = Date.now();
  if (
    tabCountCache.windowId === windowId &&
    now - tabCountCache.at < TAB_COUNT_TTL_MS
  ) {
    return tabCountCache.count;
  }
  try {
    const list = await chrome.tabs.query(windowId != null ? { windowId } : {});
    tabCountCache = { windowId, count: list.length, at: now };
    return list.length;
  } catch {
    return tabCountCache.count;
  }
}

let lastPrune = 0;

async function pruneTabs() {
  const now = Date.now();
  if (now - lastPrune < PRUNE_EVERY_MS) return;
  lastPrune = now;

  let open = [];
  try {
    open = await chrome.tabs.query({});
  } catch {
    return;
  }

  const openIds = new Set(open.map((t) => String(t.id)));
  let changed = false;
  for (const key of Object.keys(tabs)) {
    if (!openIds.has(key)) {
      delete tabs[key];
      dirtyTabs.add(key);
      changed = true;
    }
  }
  if (changed) scheduleFlush();
}

/* --- message channel, registered first --------------------------------- */

safe("message channel", () => {
  if (!globalThis.chrome?.runtime?.onMessage) {
    throw new Error(
      "chrome.runtime is not available here. background.js must run as the " +
        "extension's background context, not pasted into a web page's console."
    );
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    /* Resource Timing reports from content.js, every frame. */
    if (msg?.type === "rt") {
      const tabId = sender.tab?.id;
      if (tabId != null) {
        for (const e of msg.entries || []) {
          account(tabId, e.url, e.bytes, "rt", e.initiatorType, e.fixedHeader);
        }
      }
      sendResponse({ ok: true });
      return;
    }

    /* A click on the badge. sidePanel.open and sidebarAction.open need the
       click's user gesture, so they are called before anything is awaited. */
    if (msg?.type === "open-panel-from-badge") {
      const windowId = sender.tab?.windowId;
      const opening = HAS_SIDE_PANEL && windowId != null
        ? chrome.sidePanel.open({ windowId })
        : HAS_SIDEBAR ? chrome.sidebarAction.open() : Promise.reject(new Error("no panel"));
      opening.then(() => sendResponse({ ok: true }), (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
      return true;
    }

    if (msg?.type === "hello") {
      (async () => {
        await ready;
        const tabId = sender.tab?.id;
        if (tabId == null || sender.frameId !== 0) {
          sendResponse({ ok: false });
          return;
        }
        await noteDocument(tabId, msg.docId, msg.url);
        sendResponse({ ok: true });
      })();
      return true;
    }

    /* A same-document navigation produces two signals: this one from content.js,
       and tabs.onUpdated's changeInfo.url. ROUTE_MIN_MS lets exactly one of them
       commit the view, so the badge and the panel cannot disagree about how many
       visits happened. */
    if (msg?.type === "route") {
      (async () => {
        await ready;
        const tabId = sender.tab?.id;
        if (tabId == null || sender.frameId !== 0) {
          sendResponse({ ok: false });
          return;
        }
        const st = state(tabId);
        /* A same-document route has no hello coming. */
        st.awaitingDoc = false;
        const now = Date.now();
        if (now - (st.lastRouteAt || 0) < ROUTE_MIN_MS) {
          sendResponse({ ok: true, committed: false });
          return;
        }
        await beginView(tabId, msg.url, st.windowId);
        sendResponse({ ok: true, committed: true });
      })();
      return true;
    }

    /* The chip asks about its own tab: just this page, no ledger read. */
    if (msg?.type === "measure-page") {
      measurePage(msg.tabId)
        .then((result) => sendResponse({ ok: true, result }))
        .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
      return true;
    }

    if (msg?.type === "live-self") {
      (async () => {
        await ready;
        await sitesReady;
        const st = tabs[String(sender.tab?.id)];
        if (!st) return sendResponse(null);
        const pageBytes = totalOf(st.live);
        const site = siteFor(st.host);
        sendResponse({
          host: st.host || "",
          pageBytes,
          budgetBytes: site?.budgetBytes || 0,
          budget: CR_MODEL.budgetStatus(pageBytes, site?.budgetBytes),
          green: site?.green?.green === true
        });
      })();
      return true;
    }

    if (msg?.type === "snapshot") {
      (async () => {
        const snap = await snapshotFor(msg.tabId);
        const s = await settings();
        sendResponse({ ...snap, settings: s });
      })();
      return true;
    }

    /* What assessment.html polls.

       `pages`    the ledger — pages already left
       `measured` the same thing summarised, average over measured visits
       `open`     every open tab with an http(s) URL and what it has loaded so
                  far. The dashboard adds these and unions the URLs, so an open
                  page is counted once, not once as open and once as recorded.
       `openPage` the tab the request came from, used only to say something is
                  in flight. */
    if (msg?.type === "assessment") {
      (async () => {
        await ready;
        const s = await settings();
        const ledgerNow = await ledgerSnapshot();
        const open = openPages();

        let openPage = null;
        const senderTab = sender.tab?.id;
        if (senderTab != null) {
          const st = tabs[String(senderTab)];
          if (st && st.url && hostOf(st.url)) {
            openPage = {
              host: st.host || hostOf(st.url),
              path: st.path || pathOf(st.url),
              bytes: totalOf(st.live || {})
            };
          }
        }

        sendResponse({
          workerVersion: WORKER_VERSION,
          pages: ledgerNow.pages,
          measured: ledgerNow.measured,
          open: open,
          openBytes: open.reduce((a, p) => a + p.bytes, 0),
          openPage: openPage,
          settings: s
        });
      })();
      return true;
    }

    /* Audits. The panel starts and stops them; audit.html reads them. */
    if (msg?.type?.startsWith("audit-")) {
      (async () => {
        await ready;
        await auditReady;
        if (msg.type === "audit-start") {
          const host = tabs[String(msg.tabId)]?.host || "";
          if (!host) return { ok: false, error: "Not a trackable page." };
          /* A second press while starting, or while recording, changes nothing. */
          if (activeAudit) return { ok: true, audit: activeAudit };
          if (!auditStarting) {
            auditStarting = (async () => {
              await freshStart(msg.tabId);
              return startAudit(host, msg.name);
            })().finally(() => { auditStarting = null; });
          }
          return { ok: true, audit: await auditStarting };
        }
        if (msg.type === "audit-stop") {
          return { ok: true, audit: await withLedger(stopAudit) };
        }
        if (msg.type === "audit-list") return { ok: true, audits: await listAudits() };
        if (msg.type === "audit-green") return { ok: true, green: await checkGreen(msg.host) };
        if (msg.type === "audit-get") return { ok: true, ...(await getAudit(msg.id)) };
        if (msg.type === "audit-rename") {
          const name = String(msg.name || "").trim().slice(0, 200);
          if (!name) return { ok: false, error: "A name is needed." };
          return { ok: await withLedger(() => renameAudit(msg.id, name)) };
        }
        if (msg.type === "audit-delete") {
          await withLedger(() => deleteAudit(msg.id));
          return { ok: true };
        }
        return { ok: false, error: "Unknown audit message." };
      })()
        .then(sendResponse)
        .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
      return true;
    }

    if (msg?.type === "clear-pages") {
      withLedger(clearLedger).finally(() => sendResponse({ ok: true }));
      return true;
    }

    /* --- reset -------------------------------------------------------- */

    if (msg?.type === "reset-session") {
      (async () => {
        await ready;
        const tabId = msg.tabId ?? sender.tab?.id;
        const windowId = await resolveWindowId(tabId);
        if (windowId == null) {
          sendResponse({ ok: false });
          return;
        }

        sessions[String(windowId)] = {
          bytes: 0,
          visits: 0,
          since: Date.now(),
          sites: {}
        };

        /* Zero the live maps too, or the total reappears on the next tick. */
        sessionsDirty = true;
        for (const [key, t] of Object.entries(tabs)) {
          if (t.windowId !== windowId) continue;
          dirtyTabs.add(key);
          t.live = {};
          t.fromCache = 0;
          t.lastVisitAt = 0;
          t.lastRecordKey = "";
          t.lastRecordAt = 0;
        }

        /* The tabs still open are still page views in the new session. */
        for (const t of Object.values(tabs)) {
          if (t.windowId !== windowId) continue;
          if (t.host) openVisit(t.host, windowId);
        }

        lastPrune = 0;
        await flushNow();
        sendResponse({ ok: true });
      })();
      return true;
    }

    if (msg?.type === "save-settings") {
      (async () => {
        await chrome.storage.local.set(msg.settings || {});
        sendResponse({ ok: true });
      })();
      return true;
    }
  });
});

safe("session storage scope", () => {
  if (typeof chrome.storage?.session?.setAccessLevel !== "function") {
    throw new Error(
      "setAccessLevel is not exposed — the chip will remember its collapsed " +
        "state for this page load only"
    );
  }
  chrome.storage.session.setAccessLevel({
    accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS"
  });
});

/* --- webRequest: the fallback size source ------------------------------- */

safe("webRequest", () => {
  if (!chrome.webRequest?.onCompleted) {
    throw new Error("chrome.webRequest.onCompleted is not exposed");
  }

  chrome.webRequest.onCompleted.addListener(
    (details) => {
      if (details.tabId == null || details.tabId < 0) return;

      /* Served from cache: no bytes crossed the network, so nothing to count.
         The visit is still recorded separately — see recordPage. */
      if (details.fromCache) {
        const st = state(details.tabId);
        st.fromCache = (st.fromCache || 0) + 1;
        return;
      }

      let size = 0;
      for (const h of details.responseHeaders || []) {
        if (h.name.toLowerCase() === "content-length") {
          size = Number(h.value) || 0;
          break;
        }
      }
      const hdr = CR_MODEL.headerBytes(details.statusLine, details.responseHeaders);

      /* The type here is a guess from the request type; Resource Timing usually
         overwrites it with the real initiatorType a moment later. */
      const rtMap = {
        main_frame: "doc",
        sub_frame: "doc",
        stylesheet: "css",
        script: "script",
        image: "image",
        font: "font",
        media: "media",
        xmlhttprequest: "xhr",
        websocket: "other",
        other: "other"
      };

      account(details.tabId, details.url, size + hdr, "wr", rtMap[details.type] || "", false, hdr);
    },
    { urls: ["<all_urls>"] },
    ["responseHeaders"]
  );
});

/* --- opening the panel and the assessment ------------------------------- */

async function openPanel() {
  if (HAS_SIDE_PANEL) {
    const [tab] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true
    });
    if (tab?.windowId != null) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
      return true;
    }
    return false;
  }

  if (HAS_SIDEBAR) {
    await chrome.sidebarAction.open();
    return true;
  }

  return false;
}

function openAssessment() {
  chrome.tabs
    .create({ url: chrome.runtime.getURL("assessment.html") })
    .catch(() => {});
}

safe("panel behaviour", () => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(() => {});
    return;
  }

  /* Firefox has no setPanelBehavior, so wire the toolbar icon by hand. An
     action click is a user gesture, which sidebarAction.open requires. */
  if (HAS_SIDEBAR && chrome.action?.onClicked) {
    chrome.action.onClicked.addListener(() => {
      openPanel().catch(() => {});
    });
    return;
  }

  throw new Error("neither sidePanel nor sidebarAction is available");
});

/* --- tab and window lifecycle ------------------------------------------- */

safe("tab created", () => {
  chrome.tabs.onCreated.addListener(async (tab) => {
    await ready;
    if (tab?.windowId == null) return;
    state(tab.id).windowId = tab.windowId;
    sessionFor(tab.windowId);
    tabCountCache.at = 0;
    scheduleFlush(tab.id);
  });
});

safe("tab updated", () => {
  chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    await ready;
    const windowId = tab?.windowId ?? null;

    if (changeInfo.url !== undefined) {
      const st = state(tabId);
      const newUrl = changeInfo.url;
      const newHost = hostOf(newUrl);
      const newPath = pathOf(newUrl);

      const isNewDocument =
        st.docId == null || (newHost && st.host && newHost !== st.host);

      /* Either case may be a cross-document load whose hello is still to come;
         expectDoc lets that hello claim this view instead of recording it. A
         same-document route clears the flag when content.js reports it. */
      if (isNewDocument) {
        await beginView(tabId, newUrl, windowId, { expectDoc: true });
      } else if (newPath && newPath !== st.path) {
        /* Same document, different path: an in-page navigation. A burst of
           route changes within ROUTE_MIN_MS is one view, not several.
           content.js sends the same signal; the guard keeps it to one commit. */
        const now = Date.now();
        if (now - (st.lastRouteAt || 0) >= ROUTE_MIN_MS) {
          await beginView(tabId, newUrl, windowId, { expectDoc: true });
        } else {
          st.path = newPath;
          st.url = newUrl;
          scheduleFlush(tabId);
        }
      } else {
        if (newPath) st.path = newPath;
        if (newHost) st.host = newHost;
        st.url = newUrl;
        scheduleFlush(tabId);
      }
      return;
    }

    if (changeInfo.status === "loading") {
      const st = state(tabId);
      if (windowId != null) {
        st.windowId = windowId;
        sessionFor(windowId);
      }
      /* NOTE: st.url is deliberately NOT pre-set here any more. Writing the
         incoming URL into the "current page" slot is what made beginView record
         a page it had not left. host and path are enough for display. */
      if (!st.host) st.host = hostOf(tab?.url || "");
      if (!st.path) st.path = pathOf(tab?.url || "");
      scheduleFlush(tabId);
    }
  });
});

safe("tab attached", () => {
  chrome.tabs.onAttached.addListener(async (tabId, info) => {
    await ready;
    if (info?.newWindowId == null) return;
    state(tabId).windowId = info.newWindowId;
    sessionFor(info.newWindowId);
    tabCountCache.at = 0;
    scheduleFlush(tabId);
  });
});

safe("tab removed", () => {
  chrome.tabs.onRemoved.addListener(async (tabId) => {
    await ready;
    const st = tabs[String(tabId)];
    if (!st) return;

    /* Record the visit whatever it weighed — a tab closed on a cached page used
       to vanish from the ledger entirely. recordPage refuses a repeat inside the
       settle window, so a fast close after a navigation is one visit. */
    await recordPage(st);
    if (st.host && st.live && Object.keys(st.live).length) {
      commitBytes(st.host, totalOf(st.live), st.windowId);
    }

    delete tabs[String(tabId)];
    tabCountCache.at = 0;
    scheduleFlush(tabId);
  });
});

safe("window removed", () => {
  chrome.windows.onRemoved.addListener(async (windowId) => {
    await ready;
    delete sessions[String(windowId)];
    sessionsDirty = true;
    for (const [key, t] of Object.entries(tabs)) {
      if (t.windowId !== windowId) continue;
      delete tabs[key];
      dirtyTabs.add(key);
    }
    tabCountCache.at = 0;
    scheduleFlush();
  });
});

/* --- the shortcuts ------------------------------------------------------ */

safe("commands", () => {
  if (!chrome.commands?.onCommand) {
    throw new Error(
      "chrome.commands.onCommand is not exposed — the shortcuts will not work. " +
        "Use the toolbar icon instead."
    );
  }

  chrome.commands.onCommand.addListener(async (command) => {
    if (command === "open-panel") {
      try {
        await openPanel();
      } catch {
        // Nothing focused, or the panel is already open.
      }
      return;
    }

    if (command === "open-assessment") openAssessment();
  });
});

safe("installed hook", () => {
  chrome.runtime.onInstalled.addListener(() => {
    console.info(
      `[carbon-readout] background ${WORKER_VERSION} installed/updated`
    );
  });
});
