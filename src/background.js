/* ============================================================================
   background.js — Carbon Readout

   Counts the bytes each tab transfers, holds per-window sessions, and writes the
   page ledger the assessment reads. Pure logic lives in model.js; version
   history is in CHANGELOG.md.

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

   STORAGE
     session  tabs      { tabId: { host, path, url, docId, windowId, fromCache,
                          lastRouteAt, lastVisitAt, viewStartedAt, awaitingDoc,
                          lastRecordKey, lastRecordAt,
                          live: { url: {bytes, type, exact, t} } } }
     session  sessions  { windowId: { bytes, visits, since, sites: {
                          host: { bytes, visits, updated } } } }
     local    pages     { "https://host/path": { url, host, bytes, bytesTotal,
                          measuredLoads, types, typesTotal, visits,
                          days: { "YYYY-MM-DD": {bytes, visits, types} },
                          firstSeen, lastSeen, unmeasured } }
     local    settings  { grid, readout, embodied }
   ========================================================================= */

const WORKER_VERSION = "8.17.0";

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
const LEDGER_TTL_MS = 2000;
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
/* Cached ledger view, so an 800ms panel tick is not a disk read. */
let ledgerCache = { at: 0, pages: [] };

let ready = load();

async function load() {
  try {
    const stored = await chrome.storage.session.get([TABS_KEY, SESSIONS_KEY]);
    tabs = { ...(stored[TABS_KEY] || {}), ...tabs };
    sessions = { ...(stored[SESSIONS_KEY] || {}), ...sessions };
  } catch (e) {
    console.warn("[carbon-readout] could not read stored state:", e);
  }
}

let flushTimer = null;

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushNow();
  }, 500);
}

async function flushNow() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  try {
    await chrome.storage.session.set({
      [TABS_KEY]: tabs,
      [SESSIONS_KEY]: sessions
    });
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

async function settings() {
  return chrome.storage.local.get({
    grid: 494,
    readout: true,
    embodied: false
  });
}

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

function account(tabId, url, bytes, src, initiatorType) {
  if (!url || !bytes || bytes <= 0) return;
  const st = state(tabId);
  const now = Date.now();
  const type = classify(url, initiatorType);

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
  st.live[key] = next;
  scheduleFlush();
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

function recordPage(st) {
  if (!st.url) return Promise.resolve();

  const key = urlKeyOf(st.url);
  if (!key) return Promise.resolve();

  const now = Date.now();
  if (st.lastRecordKey === key && now - (st.lastRecordAt || 0) < VIEW_SETTLE_MS) {
    return Promise.resolve(); // same visit, second caller
  }

  /* Snapshot now: the caller resets or deletes st once this returns. */
  const { total, types } = summarise(st.live || {});
  const host = hostOf(st.url) || st.host || "";
  const measuredNow = total > 0;

  st.lastRecordKey = key;
  st.lastRecordAt = now;

  return withLedger(() => writePage(key, host, total, types, measuredNow, now));
}

async function writePage(key, host, total, types, measuredNow, now) {
  try {
    const stored = await chrome.storage.local.get(PAGES_KEY);
    const pages = stored[PAGES_KEY] || {};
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

    pages[key] = {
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

    /* Bound the ledger by dropping the least recently seen pages. */
    const keys = Object.keys(pages);
    if (keys.length > MAX_LEDGER_PAGES) {
      keys
        .sort((a, b) => (pages[a].lastSeen || 0) - (pages[b].lastSeen || 0))
        .slice(0, keys.length - MAX_LEDGER_PAGES)
        .forEach((k) => delete pages[k]);
    }

    await chrome.storage.local.set({ [PAGES_KEY]: pages });
    ledgerCache.at = 0;
  } catch (e) {
    console.warn("[carbon-readout] could not record page:", e);
  }
}

async function ledger() {
  const now = Date.now();
  if (now - ledgerCache.at < LEDGER_TTL_MS && ledgerCache.pages.length) {
    return ledgerCache.pages;
  }
  try {
    const stored = await chrome.storage.local.get(PAGES_KEY);
    const pages = Object.values(stored[PAGES_KEY] || {});
    pages.sort((a, b) => (b.bytes || 0) - (a.bytes || 0));
    ledgerCache = { at: now, pages };
    return pages;
  } catch {
    return ledgerCache.pages;
  }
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
  flushNow();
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
  flushNow();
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
  const wid = windowId ?? (await resolveWindowId(tabId));
  if (wid != null) {
    st.windowId = wid;
    sessionFor(wid);
  }

  const newHost = hostOf(url);
  const newKey = urlKeyOf(url);
  const now = Date.now();

  const prevKey = st.url ? urlKeyOf(st.url) : "";
  const sameKey = Boolean(prevKey) && prevKey === newKey;
  const settled = now - (st.viewStartedAt || 0) >= VIEW_SETTLE_MS;
  const hasBytes = Boolean(st.live && Object.keys(st.live).length);
  const keyChanged = Boolean(prevKey) && Boolean(newKey) && prevKey !== newKey;

  /* Record the page being left — but only if there is a page being left. */
  if (st.url && (keyChanged || hasBytes || settled)) {
    await recordPage(st);
  }

  if (st.host && st.live && Object.keys(st.live).length) {
    commitBytes(st.host, totalOf(st.live), st.windowId);
  }

  if (
    newHost &&
    st.windowId != null &&
    now - (st.lastVisitAt || 0) >= ROUTE_MIN_MS
  ) {
    openVisit(newHost, st.windowId);
    st.lastVisitAt = now;
  }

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
  scheduleFlush();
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
    scheduleFlush();
    return;
  }

  await beginView(tabId, url, st.windowId);
}

/* --- what the panel and the chip read ----------------------------------- */

async function snapshotFor(tabId) {
  await ready;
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

  const pages = await ledger();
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
    measured: summariseLedger(pages)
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
          account(tabId, e.url, e.bytes, "rt", e.initiatorType);
        }
      }
      sendResponse({ ok: true });
      return;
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
    if (msg?.type === "live-self") {
      (async () => {
        await ready;
        const st = tabs[String(sender.tab?.id)];
        sendResponse(
          st ? { host: st.host || "", pageBytes: totalOf(st.live) } : null
        );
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
        const pages = await ledger();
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
          pages: pages,
          measured: summariseLedger(pages),
          open: open,
          openBytes: open.reduce((a, p) => a + p.bytes, 0),
          openPage: openPage,
          settings: s
        });
      })();
      return true;
    }

    if (msg?.type === "clear-pages") {
      withLedger(async () => {
        await chrome.storage.local.set({ [PAGES_KEY]: {} });
        ledgerCache = { at: 0, pages: [] };
      }).finally(() => sendResponse({ ok: true }));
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
        for (const t of Object.values(tabs)) {
          if (t.windowId !== windowId) continue;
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

      account(details.tabId, details.url, size, "wr", rtMap[details.type] || "");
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
    scheduleFlush();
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
          scheduleFlush();
        }
      } else {
        if (newPath) st.path = newPath;
        if (newHost) st.host = newHost;
        st.url = newUrl;
        scheduleFlush();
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
      scheduleFlush();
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
    scheduleFlush();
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
    scheduleFlush();
  });
});

safe("window removed", () => {
  chrome.windows.onRemoved.addListener(async (windowId) => {
    await ready;
    delete sessions[String(windowId)];
    for (const [key, t] of Object.entries(tabs)) {
      if (t.windowId === windowId) delete tabs[key];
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
