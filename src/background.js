/* ============================================================================
   background.js — Carbon Readout v8.14.0

   WHAT CHANGED IN 8.14.0 — the ledger keeps a RUNNING SUM, so a per-visit
   average becomes possible

   Until now a page record held one weight, replaced on every load. That cannot
   answer "what does visiting this page cost on average", because caching means
   loads differ enormously: a cold first visit transfers megabytes, a warm
   revisit transfers almost nothing. Averaging requires a sum, not a snapshot.

   Each record now carries:
     bytes          last MEASURED weight      — what a new visitor would pay
     bytesTotal     sum of every measurement  — the numerator of the average
     measuredLoads  how many loads produced a weight
     types / typesTotal   the same split, last and cumulative
     visits         every page view, including cache-served ones

   HOW THE AVERAGE IS FORMED
   Average per visit = bytesTotal ÷ visits. Visits is the denominator, not
   measuredLoads, because a cache-served visit is still a visit and in this
   byte model it costs nothing over the network. Excluding those would bias the
   average upward — it would report the cold-load price as if it were typical.

   The consequence is worth stating plainly, and the dashboard does: a page you
   revisit often averages down toward its cached cost, while `bytes` still shows
   what a first-time visitor transfers. Two different questions, two fields.

   WHAT CHANGED IN 8.13.0 — a visit is recorded even when a page weighs nothing
   measurable. beginView() only recorded a page when the live byte map was
   non-empty, so every-cached loads vanished from the ledger entirely, and
   recordPage() then dropped the rest on a zero total.

   WHAT CHANGED IN 8.8.0 — the crawler is gone
   The sitemap crawl needed an http(s) URL, kept receiving a file:// path, and
   failed silently. Removed with it: the sitemap fetcher, the hidden-tab crawl
   loop, the crawl store and the browsingData permission.

   SESSIONS ARE SEPARATE
   Per-window totals, visit counts and the per-site map drive the panel and the
   chip. The ledger is a longer-lived record for the report.

   STORAGE
     session  tabs      { tabId: { host, path, url, docId, windowId, cold,
                          fromCache, lastRouteAt, lastVisitAt,
                          live: { url: {bytes, type, exact, t} } } }
     session  sessions  { windowId: { bytes, visits, since, sites: {
                          host: { bytes, visits, updated } } } }
     local    pages     { "https://host/path": { url, host, bytes, bytesTotal,
                          measuredLoads, types, typesTotal, visits,
                          firstSeen, lastSeen, unmeasured } }
     local    settings  { grid, readout, embodied, pageviews }
   ========================================================================= */

const WORKER_VERSION = "8.14.0";

/* Live readout, not a measurement run. True would force every load cold, making
   reads comparable at the cost of loading each page twice — and it would make
   the per-visit average meaningless, because every load would be cold. */
const AUTO_COLD = false;

const TABS_KEY = "tabs";
const SESSIONS_KEY = "sessions";
const PAGES_KEY = "pages";

const MAX_URLS_PER_TAB = 3000;
const MAX_LEDGER_PAGES = 2000;
const RECOUNT_AFTER_MS = 2000;
const ROUTE_MIN_MS = 400;
const TAB_COUNT_TTL_MS = 1000;
const PRUNE_EVERY_MS = 2000;
const LEDGER_TTL_MS = 2000;

const HAS_SIDE_PANEL = Boolean(globalThis.chrome?.sidePanel?.open);
const HAS_SIDEBAR = Boolean(globalThis.chrome?.sidebarAction?.open);

console.info(
  `[carbon-readout] background ${WORKER_VERSION} — loaded ` +
    `(sidePanel: ${HAS_SIDE_PANEL}, sidebarAction: ${HAS_SIDEBAR}, ` +
    `autoCold: ${AUTO_COLD})`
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

function hostOf(url) {
  try {
    const u = new URL(url);
    if (!["http:", "https:"].includes(u.protocol)) return "";
    return u.hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function pathOf(url) {
  try {
    const u = new URL(url);
    if (!["http:", "https:"].includes(u.protocol)) return "";
    return u.pathname || "/";
  } catch {
    return "";
  }
}

/* The ledger key: origin plus path, query stripped. Two loads of ?utm_source=x
   and ?ref=y are the same page for reporting. */
function urlKeyOf(url) {
  try {
    const u = new URL(url);
    if (!["http:", "https:"].includes(u.protocol)) return "";
    return `${u.origin}${u.pathname}`;
  } catch {
    return "";
  }
}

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
    embodied: false,
    pageviews: 0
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
      cold: false,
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

  const rec = st.live[url];
  const now = Date.now();

  if (!rec) {
    if (Object.keys(st.live).length >= MAX_URLS_PER_TAB) {
      /* Stop deduplicating on pathological pages rather than growing forever.
         The hash keeps the key unique; the total still counts. */
      st.live[`${url}#${now}`] = {
        bytes,
        type: classify(url, initiatorType),
        exact: src === "rt",
        t: now
      };
    } else {
      st.live[url] = {
        bytes,
        type: classify(url, initiatorType),
        exact: src === "rt",
        t: now
      };
    }
  } else if (src === "rt" && !rec.exact) {
    rec.bytes = bytes;
    rec.exact = true;
    rec.type = classify(url, initiatorType);
    rec.t = now;
  } else if (now - (rec.t || 0) > RECOUNT_AFTER_MS) {
    rec.bytes += bytes;
    rec.t = now;
  } else if (bytes > rec.bytes) {
    rec.bytes = bytes;
    rec.t = now;
  } else {
    return;
  }

  scheduleFlush();
}

/* --- the page ledger ----------------------------------------------------
   Written when a page is left, because bytes are only knowable then.

   Four numbers, and the difference between them is the whole point:

     visits        every page view, cache-served ones included
     bytes         the last load that produced a weight — a new visitor's cost
     bytesTotal    the running sum of every measured weight
     measuredLoads how many loads produced one

   Per-visit average = bytesTotal ÷ visits. Visits is the denominator on
   purpose: a cache hit costs nothing on the network in this model, so leaving
   it out would report the cold-load price as the typical one.
   ---------------------------------------------------------------------- */

async function recordPage(st) {
  if (!st.url) return;

  const key = urlKeyOf(st.url);
  if (!key) return;

  const { total, types } = summarise(st.live || {});
  const host = hostOf(st.url) || st.host || "";
  const measuredNow = total > 0;

  try {
    const stored = await chrome.storage.local.get(PAGES_KEY);
    const pages = stored[PAGES_KEY] || {};
    const prev = pages[key] || {};

    /* Older records predate the running sum; seed it from the last weight so
       the average starts from something true rather than from zero. */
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

    pages[key] = {
      url: key,
      host,
      /* last measured weight — never overwritten by a cache-only load */
      bytes: measuredNow ? total : prevBytes,
      types: measuredNow ? types : prev.types || {},
      /* the running sum that makes an average possible */
      bytesTotal: prevTotal + (measuredNow ? total : 0),
      measuredLoads: prevLoads + (measuredNow ? 1 : 0),
      typesTotal,
      /* every view, including the ones that transferred nothing */
      visits: (prev.visits || 0) + 1,
      firstSeen: prev.firstSeen || Date.now(),
      lastSeen: Date.now(),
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

/* The counts, stated once so no consumer has to guess which it holds.
   averageBytes is PER VISIT — cumulative weight divided by every view — which
   is not the same as the mean of each page's last weight. */
function summariseLedger(pages) {
  const hosts = new Set();
  let measuredBytes = 0;
  let visits = 0;
  let measured = 0;
  let unmeasured = 0;

  for (const p of pages || []) {
    if (p.host) hosts.add(p.host);
    const v = p.visits || 0;
    visits += v;

    const cum =
      typeof p.bytesTotal === "number" ? p.bytesTotal : p.bytes || 0;

    if (cum > 0) {
      measuredBytes += cum;
      measured += 1;
    } else {
      unmeasured += 1;
    }
  }

  return {
    pages: (pages || []).length,
    measuredPages: measured,
    unmeasuredPages: unmeasured,
    visits: visits,
    sites: hosts.size,
    bytesTotal: measuredBytes,
    averageBytes: visits ? Math.round(measuredBytes / visits) : 0
  };
}

/* --- the two halves of the session model --------------------------------
   Bytes are only knowable once you leave a page, so they commit then.
   A visit is knowable the moment a page opens, so it opens then. Mixing the
   two is what once made a site's count fall when a New Tab took focus.
   ---------------------------------------------------------------------- */

function commitBytes(host, bytes, windowId) {
  if (!host || !bytes || windowId == null) return;
  const s = sessionFor(windowId);

  const entry = s.sites[host] || { bytes: 0, visits: 0, updated: 0 };
  entry.bytes += bytes;
  entry.updated = Date.now();
  s.sites[host] = entry;

  s.bytes += bytes;
  flushNow();
}

function openVisit(host, windowId) {
  if (!host || windowId == null) return;
  const s = sessionFor(windowId);

  const entry = s.sites[host] || { bytes: 0, visits: 0, updated: 0 };
  entry.visits += 1;
  entry.updated = Date.now();
  s.sites[host] = entry;

  s.visits += 1;
  flushNow();
}

async function beginView(tabId, url, windowId) {
  const st = state(tabId);
  const wid = windowId ?? (await resolveWindowId(tabId));
  if (wid != null) {
    st.windowId = wid;
    sessionFor(wid);
  }

  const newHost = hostOf(url);
  const now = Date.now();

  /* Record the page being left whatever it weighed. Gating this on a non-empty
     byte map is what made light and cached pages vanish from the ledger. */
  if (st.url) await recordPage(st);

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
  st.live = {};
  st.fromCache = 0;
  st.cold = false;
  scheduleFlush();
}

async function noteDocument(tabId, docId, url) {
  if (!docId) return;
  const st = state(tabId);
  if (st.docId === docId) return;
  st.docId = docId;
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
    autoCold: AUTO_COLD,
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
    cold: Boolean(st.cold),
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
        if (msg.cacheHits) {
          const st = state(tabId);
          st.fromCache = (st.fromCache || 0) + msg.cacheHits;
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

    /* The chip asks about its own tab. Both names are answered, because
       content.js has used each across versions and a missing handler is
       silent — the chip simply sits on "waiting for data…". */
    if (msg?.type === "snapshot-self" || msg?.type === "live-self") {
      (async () => {
        await ready;
        const tabId = sender.tab?.id;
        if (tabId == null) {
          sendResponse(null);
          return;
        }
        const snap = await snapshotFor(tabId);
        sendResponse({
          host: snap.host,
          pageBytes: snap.pageBytes,
          liveBytes: snap.pageBytes,
          sessionTotalBytes: snap.sessionTotalBytes,
          requests: Object.keys(tabs[String(tabId)]?.live || {}).length,
          cold: snap.cold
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

       `pages` is the ledger; `measured` is the same thing summarised, for any
       consumer that does not want to count it itself. `openPage` is the tab the
       request was sent from — the dashboard uses it ONLY to say a page is
       pending, never to add it to a total, because its bytes are not final. */
    if (msg?.type === "assessment") {
      (async () => {
        await ready;
        const s = await settings();
        const pages = await ledger();

        let openPage = null;
        const senderTab = sender.tab?.id;
        if (senderTab != null) {
          const st = tabs[String(senderTab)];
          if (st && st.url) {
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
          openPage: openPage,
          settings: s
        });
      })();
      return true;
    }

    if (msg?.type === "clear-pages") {
      (async () => {
        await chrome.storage.local.set({ [PAGES_KEY]: {} });
        ledgerCache = { at: 0, pages: [] };
        sendResponse({ ok: true });
      })();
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

      if (isNewDocument) {
        await beginView(tabId, newUrl, windowId);
      } else if (newPath && newPath !== st.path) {
        /* Same document, different path: an in-page navigation. A burst of
           route changes within ROUTE_MIN_MS is one view, not several. */
        const now = Date.now();
        if (now - (st.lastRouteAt || 0) >= ROUTE_MIN_MS) {
          await beginView(tabId, newUrl, windowId);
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
      if (!st.host) st.host = hostOf(tab?.url || "");
      if (!st.path) st.path = pathOf(tab?.url || "");
      if (!st.url) st.url = tab?.url || "";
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
       to vanish from the ledger entirely. */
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
