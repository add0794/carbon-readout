/* ============================================================================
   content.js — Carbon Readout

   Runs in every frame, after model.js. Three jobs: report the exact size of
   everything the page fetched, restart the count when the page navigates
   without a reload, and draw the ambient chip in the top frame.

   The counting rules are the hard-won part:
   • transferSize is the true compressed on-wire size, headers included, but only
     for same-origin resources and hosts that send Timing-Allow-Origin.
   • The worker falls back to Content-Length (uncompressed) for everything else.
   • Cache hits are not reported as bytes, because nothing crossed the network.
     webRequest counts them, so the panel can say how many were ignored.

   Order matters: the Resource Timing loop and the mount run synchronously at the
   top, and only then does anything async happen.
   ========================================================================= */

const CONTENT_VERSION = chrome.runtime.getManifest().version;
const M = globalThis.CR_MODEL;

const SITE_KEY = location.hostname || "unknown";

/* One id per document, so the worker can tell a reload from an in-page route
   change. crypto.randomUUID needs a secure context; http:// pages fall back. */
const DOC_ID = (() => {
  try {
    if (globalThis.crypto && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through.
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
})();

/* --- announce this document (top frame only) ---------------------------- */

if (window.top === window) {
  try {
    const p = chrome.runtime.sendMessage({
      type: "hello",
      docId: DOC_ID,
      url: location.href
    });
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    // Worker asleep; the next page load retries.
  }
}

/* --- counting (every frame) --------------------------------------------
   A PerformanceObserver hands over each finished resource once, so nothing
   rescans the timing list on a timer, and it is not limited by the 250-entry
   buffer. Reports are batched: at most one message a second, none when idle.
   ---------------------------------------------------------------------- */

const SEND_MS = 1000;

/* Entries that started before the current route belong to an earlier route. */
let routeStart = 0;
let pending = [];
let sendTimer = null;
/* True while the worker is starting a new route's view; sends wait for it. */
let held = false;

function take(entries) {
  const fresh = M.freshEntries(entries, routeStart);
  if (fresh.length) pending.push(...fresh);
}

function send() {
  clearTimeout(sendTimer);
  sendTimer = null;
  if (held || !pending.length) return;
  const entries = pending;
  pending = [];
  try {
    const p = chrome.runtime.sendMessage({ type: "rt", entries });
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    // Extension reloading; these bytes are lost with it.
  }
}

function queueSend() {
  if (!sendTimer) sendTimer = setTimeout(send, SEND_MS);
}

const observer = new PerformanceObserver((list) => {
  take(list.getEntries());
  queueSend();
});
observer.observe({ type: "resource", buffered: true });

/* Pull in anything the observer has not delivered yet, and send it now. */
function flush() {
  take(observer.takeRecords());
  send();
}

/* The document download belongs to the first route only. */
let navCounted = false;
function countNavigation() {
  const nav = performance.getEntriesByType("navigation")[0];
  if (navCounted || routeStart || !nav || !(nav.transferSize > 0)) return;
  navCounted = true;
  pending.push({
    url: location.href,
    bytes: nav.transferSize,
    initiatorType: "navigation",
    fixedHeader: nav.transferSize - (nav.encodedBodySize || 0) === M.FIXED_HEADER_BYTES
  });
  queueSend();
}

if (document.readyState === "complete") countNavigation();
else addEventListener("load", countNavigation, { once: true });

/* A page being left flushes on the way out, so nothing is lost. */
addEventListener("pagehide", flush);

/* --- route watcher: an in-page navigation starts a new measurement --------
   Only the top frame speaks for the document. Sub-frames keep counting their own
   resources into the same tab, which is correct: an iframe's bytes are the page's
   bytes.
   ---------------------------------------------------------------------- */

let routeHref = location.href;

function onRouteChanged() {
  if (location.href === routeHref) return;
  routeHref = location.href;

  /* Send what belongs to the old route first, then move the watermark so its
     entries are never charged to the new one. */
  flush();
  routeStart = performance.now();

  if (window.top !== window) return;

  /* Hold the new route's bytes until the worker has started its view, or they
     land in the old page's count. */
  held = true;
  const release = () => {
    held = false;
    send();
  };
  try {
    const p = chrome.runtime.sendMessage({
      type: "route",
      url: location.href,
      docId: DOC_ID
    });
    if (p && typeof p.then === "function") p.then(release, release);
    else release();
  } catch {
    // Extension reloading; tabs.onUpdated will still see the URL change.
    release();
  }
}

/* Navigation API where it exists: it fires once per committed same-document
   navigation, including ones that pushState and replaceState cause. */
if (globalThis.navigation && typeof navigation.addEventListener === "function") {
  navigation.addEventListener("navigatesuccess", onRouteChanged);
} else {
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    if (typeof original !== "function") continue;
    history[method] = function (...args) {
      const out = original.apply(this, args);
      onRouteChanged();
      return out;
    };
  }
  addEventListener("popstate", onRouteChanged);
  addEventListener("hashchange", onRouteChanged);
}

/* --- the ambient chip (top frame only) --------------------------------- */

const cfg = {
  grid: M.DEFAULT_GRID,
  enabled: true,
  collapsed: false,
  embodied: false
};

if (window.top === window) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootChip, { once: true });
  } else {
    bootChip();
  }
}

function bootChip() {
  try {
    runChip();
    console.debug(`[carbon-readout] content ${CONTENT_VERSION} chip mounted`);
  } catch (e) {
    console.warn("[carbon-readout] chip failed to mount:", e);
  }
}

function runChip() {
  const host = document.createElement("div");
  host.style.cssText = [
    "all: initial",
    "position: fixed",
    "top: 8px",
    "left: 8px",
    "z-index: 2147483647",
    "pointer-events: none"
  ].join(";");

  /* Closed, so the page's own scripts cannot read the figures. */
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }

      .chip, .pill-dot {
        --bg: rgba(15, 21, 18, 0.93);
        --bg-soft: rgba(15, 21, 18, 0.85);
        --line: #2b3a32;
        --ink: #e8f0ea;
        --muted: #8fa79a;
        --dim: #6f8a7c;
        --accent: #5ed18f;
        --amber: #e0b155;
        --red: #e07b6a;
        --shadow: rgba(0, 0, 0, 0.3);
      }

      @media (prefers-color-scheme: light) {
        .chip, .pill-dot {
          --bg: rgba(255, 255, 255, 0.96);
          --bg-soft: rgba(255, 255, 255, 0.9);
          --line: #d5e0d9;
          --ink: #101915;
          --muted: #5b7367;
          --dim: #8aa295;
          --accent: #1e8a55;
          --amber: #a86b00;
          --red: #c0392b;
          --shadow: rgba(15, 30, 22, 0.16);
        }
      }

      .chip {
        pointer-events: auto;
        cursor: pointer;
        touch-action: none;
        user-select: none;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        font: 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        background: var(--bg);
        border: 1px solid var(--line);
        border-radius: 999px;
        padding: 6px 10px 6px 9px;
        color: var(--ink);
        box-shadow: 0 4px 14px var(--shadow);
        backdrop-filter: blur(6px);
        white-space: nowrap;
      }
      .dot {
        width: 6px; height: 6px; border-radius: 50%;
        background: var(--accent); flex: 0 0 auto;
      }
      .g { font-weight: 800; color: var(--accent); min-width: 1.1em; text-align: center; }
      /* Grade colours: A+ to B green, C and D amber, E and F red. A budget,
         when set, takes over: near is amber, over is red. */
      .chip.mid, .chip.near { --accent: var(--amber); }
      .chip.low, .chip.over { --accent: var(--red); }
      .v {
        font-weight: 700; font-variant-numeric: tabular-nums;
        color: var(--accent); letter-spacing: -0.01em;
      }
      .u { color: var(--muted); font-size: 10px; letter-spacing: 0.06em; }
      .s {
        color: var(--muted); font-variant-numeric: tabular-nums;
        padding-left: 7px; border-left: 1px solid var(--line);
      }
      .x {
        all: unset; cursor: pointer; color: var(--dim); font-size: 13px;
        line-height: 1; padding: 0 0 0 3px;
      }
      .x:hover { color: var(--ink); }

      .chip.dragging { cursor: grabbing; }
      .pill-dot {
        pointer-events: auto;
        touch-action: none;
        display: none;
        align-items: center;
        justify-content: center;
        width: 26px; height: 26px;
        border-radius: 50%;
        background: var(--bg-soft);
        border: 1px solid var(--line);
        cursor: pointer;
        box-shadow: 0 3px 10px var(--shadow);
        opacity: 0.72;
      }
      .pill-dot:hover { opacity: 1; border-color: var(--accent); }
      .pill-dot .dot { width: 7px; height: 7px; }

      @media (prefers-reduced-motion: no-preference) {
        .chip, .pill-dot { transition: opacity 120ms ease; }
      }
    </style>

    <!-- Not a live region: it updates every 2 s, and announcing each update
         would flood a screen reader. -->
    <div class="chip" id="chip" role="group" aria-label="Carbon readout" title="Click for the side panel. Drag to move.">
      <span class="dot" aria-hidden="true"></span>
      <span class="g" id="g" hidden></span>
      <span class="v" id="v">—</span>
      <span class="u" aria-hidden="true">CO₂e</span>
      <span class="s" id="s">measuring…</span>
      <button class="x" id="x" title="Collapse to a dot" aria-label="Collapse carbon readout to a dot">×</button>
    </div>

    <button class="pill-dot" id="pill-dot" title="Carbon readout hidden — click to show. Turn it off for good in the side panel (Show badge on pages)." aria-label="Show carbon readout. Turn it off for good in the side panel.">
      <span class="dot" aria-hidden="true"></span>
    </button>
  `;

  const chip = root.getElementById("chip");
  const pillDot = root.getElementById("pill-dot");
  const elV = root.getElementById("v");
  const elG = root.getElementById("g");
  const elS = root.getElementById("s");

  function applyState() {
    host.style.display = cfg.enabled ? "block" : "none";
    chip.style.display = cfg.collapsed ? "none" : "inline-flex";
    pillDot.style.display = cfg.collapsed ? "inline-flex" : "none";
    place();
  }

  /* --- position ----------------------------------------------------------
     Kept as fractions of the free space, x and y from 0 to 1, so the badge
     stays in the same corner or edge whatever the window size, and its
     width can change with the figures without it drifting. Saved for all
     sites in badgePos; the panel sets the presets. */

  const MARGIN = 8;
  const DEFAULT_POS = { x: 1, y: 1 }; // bottom right: sites keep their controls at the top
  let pos = DEFAULT_POS;

  function room() {
    const el = cfg.collapsed ? pillDot : chip;
    return {
      w: Math.max(0, document.documentElement.clientWidth - el.offsetWidth - 2 * MARGIN),
      h: Math.max(0, window.innerHeight - el.offsetHeight - 2 * MARGIN)
    };
  }

  function place() {
    const r = room();
    host.style.left = `${Math.round(MARGIN + pos.x * r.w)}px`;
    host.style.top = `${Math.round(MARGIN + pos.y * r.h)}px`;
  }

  const clamp01 = (n) => Math.min(1, Math.max(0, Number(n) || 0));
  function setPos(p) {
    pos = p && typeof p === "object" ? { x: clamp01(p.x), y: clamp01(p.y) } : DEFAULT_POS;
    place();
  }

  addEventListener("resize", place, { passive: true });
  /* The figures change the badge's width; keep it anchored where it was put. */
  new ResizeObserver(() => { if (!drag) place(); }).observe(chip);

  /* Dragging: past 4 px a press becomes a move, and the click it would
     otherwise make (collapse, expand) is swallowed. */
  let drag = null;
  let swallowClick = false;

  function onDown(e) {
    if (e.button !== 0 || e.target.closest?.(".x")) return;
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, left: host.offsetLeft, top: host.offsetTop, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.sx;
    const dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    chip.classList.add("dragging");
    const r = room();
    host.style.left = `${Math.round(Math.min(MARGIN + r.w, Math.max(MARGIN, drag.left + dx)))}px`;
    host.style.top = `${Math.round(Math.min(MARGIN + r.h, Math.max(MARGIN, drag.top + dy)))}px`;
  }

  async function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    chip.classList.remove("dragging");
    if (!moved) return;
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 0);
    const r = room();
    let x = r.w ? (host.offsetLeft - MARGIN) / r.w : 0.5;
    const y = r.h ? (host.offsetTop - MARGIN) / r.h : 0;
    if (Math.abs(x - 0.5) < 0.03) x = 0.5; // easy to put back in the centre
    setPos({ x, y });
    try {
      await chrome.storage.local.set({ badgePos: pos });
    } catch {
      // Kept for this page only.
    }
  }

  for (const el of [chip, pillDot]) {
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
  }
  pillDot.addEventListener("click", (e) => {
    if (swallowClick) e.stopImmediatePropagation();
  }, true);

  /* Session storage is trusted-contexts only unless the worker called
     setAccessLevel. Every access is guarded: a failure costs the per-site
     memory of a collapsed chip, never the chip. */

  async function readCollapsed() {
    try {
      const r = await chrome.storage.session.get({ collapsedSites: {} });
      return Boolean((r.collapsedSites || {})[SITE_KEY]);
    } catch {
      return false;
    }
  }

  async function writeCollapsed(value) {
    try {
      const r = await chrome.storage.session.get({ collapsedSites: {} });
      const map = r.collapsedSites || {};
      if (value) map[SITE_KEY] = true;
      else delete map[SITE_KEY];
      await chrome.storage.session.set({ collapsedSites: map });
    } catch {
      // Remembered for this page load only.
    }
  }

  async function setCollapsed(value) {
    cfg.collapsed = value;
    applyState();
    await writeCollapsed(value);
  }

  root.getElementById("x").addEventListener("click", () => setCollapsed(true));

  /* A click that was not a drag, and not on ×, opens the side panel. */
  chip.addEventListener("click", async (e) => {
    if (swallowClick || e.target.closest?.(".x")) return;
    try {
      const r = await chrome.runtime.sendMessage({ type: "open-panel-from-badge" });
      if (!r?.ok) throw new Error(r?.error);
    } catch {
      /* Firefox opens its sidebar only from the extension's own controls,
         not from a click on a page: say how instead, for a few seconds. */
      hint = `Side panel: ${/Mac/.test(navigator.platform) ? "⌘⇧E" : "Ctrl+Shift+E"} or the toolbar icon`;
      elS.textContent = hint;
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => { hint = ""; tick(); }, 4000);
    }
  });
  pillDot.addEventListener("click", () => setCollapsed(false));

  let hint = "", hintTimer = 0;

  const grams = (bytes, green) => M.co2(bytes, cfg.grid, cfg.embodied, green);

  async function tick() {
    if (!cfg.enabled) return;
    if (document.visibilityState !== "visible") return;

    let snap;
    try {
      snap = await chrome.runtime.sendMessage({ type: "live-self" });
    } catch {
      return;
    }
    if (!snap) {
      elV.textContent = "—";
      elS.textContent = "waiting for data…";
      return;
    }

    const bytes = snap.pageBytes || 0;

    /* A tab that has fetched nothing measurable yet — a fresh route, a page
       still loading, a cache-only page — must not display a figure left over
       from the page before it. */
    const rating = bytes ? M.gradeOf(bytes, snap.green) : null;
    if (!bytes) {
      elV.textContent = "—";
      elS.textContent = "measuring…";
    } else {
      elV.textContent = M.formatCO2(grams(bytes, snap.green));
      elS.textContent = hint || M.formatBytes(bytes) + (snap.budget === "over" ? " · over budget" : "");
    }
    elG.hidden = !rating;
    elG.textContent = rating ? rating.grade : "";

    /* Colour by grade; a budget set in the site's audit report takes over. */
    const band = !rating || snap.budget ? "" : rating.lighterThan >= 80 ? "" : rating.lighterThan >= 60 ? "mid" : "low";
    chip.classList.toggle("mid", band === "mid");
    chip.classList.toggle("low", band === "low");
    chip.classList.toggle("near", snap.budget === "near");
    chip.classList.toggle("over", snap.budget === "over");

    const model = cfg.embodied ? "operational + embodied" : "operational only";
    chip.title =
      (snap.host ? `${snap.host} — this page, live\n` : "Not a trackable page\n") +
      (rating ? `Grade ${rating.grade}: lighter than ${rating.lighterThan}% of web pages\n` : "") +
      `${M.formatBytes(bytes)}: ${M.formula(cfg.grid, cfg.embodied, snap.green)} ` +
      `(${model})\n` +
      (snap.budgetBytes
        ? `Budget ${M.formatBytes(snap.budgetBytes)}: ${snap.budget === "over" ? "over" : snap.budget === "near" ? "within 20%" : "within"}\n`
        : "") +
      "This is an estimate from page weight, not a measurement.\n" +
      "Click for the side panel; drag to move.\n" +
      "Hide for good: side panel → Settings → Show badge on pages.";
  }

  document.documentElement.appendChild(host);
  applyState();
  tick();

  /* Every 2 s, visible tabs only: often enough to watch a page load, and the
     reply is one tab's total, no ledger read. */
  setInterval(() => {
    if (document.visibilityState === "visible") tick();
  }, 2000);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") tick();
  });

  /* Settings last: nothing above this line can leave the chip unmounted. */
  (async () => {
    try {
      const local = await chrome.storage.local.get({
        badgePos: null,
        readout: true,
        grid: M.DEFAULT_GRID,
        embodied: false
      });
      cfg.grid = Number(local.grid) || M.DEFAULT_GRID;
      cfg.enabled = local.readout !== false;
      cfg.embodied = Boolean(local.embodied);
      cfg.collapsed = await readCollapsed();
      pos = local.badgePos ? { x: clamp01(local.badgePos.x), y: clamp01(local.badgePos.y) } : pos;
      applyState();
      tick();
    } catch (e) {
      console.warn("[carbon-readout] settings unavailable, using defaults:", e);
    }
  })();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.grid) cfg.grid = Number(changes.grid.newValue) || M.DEFAULT_GRID;
    if (changes.embodied) cfg.embodied = Boolean(changes.embodied.newValue);
    if (changes.badgePos) setPos(changes.badgePos.newValue);
    if (changes.readout) {
      cfg.enabled = changes.readout.newValue !== false;
      applyState();
    }
    tick();
  });
}
