/* ============================================================================
   content.js — Carbon Readout v7.2.8

   Two jobs: read the page's exact Resource Timing sizes, and draw the centred
   readout. Runs in every frame for the counting; the chip only draws in the top
   frame, so it appears once per page.

   SELF-CONTAINED. The carbon constants and formatters are defined here rather
   than in a shared file, because a Manifest V3 content script cannot import and
   a second file to load is a second thing to get wrong. panel.js carries its
   own copy of the same numbers — see the note there about keeping them equal.

   Order matters: the Resource Timing loop and the mount run synchronously at
   the top, and only then does anything async happen. In an earlier version an
   async storage call threw before the mount and the chip never existed at all.

   Units are decimal throughout (1 MB = 1,000,000 bytes), matching the GB the
   carbon maths divides by, so bytes and CO2 reconcile on screen.
   ========================================================================= */

const KWH_PER_GB = 0.194;          // operational: 0.055 + 0.059 + 0.080
const KWH_PER_GB_EMBODIED = 0.106; // 0.012 + 0.013 + 0.081
const DEFAULT_GRID = 494;          // gCO2e/kWh, global average

const SITE_KEY = location.hostname || "unknown";

/* One id per document. crypto.randomUUID needs a secure context, so http://
   pages fall back to time + randomness. Either way it is unique per load and
   stable for the life of the document. */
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

/* --- announce this document (top frame only) ----------------------------
   Fires at document_start, before any bytes are counted, so the worker can
   close out the previous page and open a visit for this one. */

if (window.top === window) {
  try {
    const p = chrome.runtime.sendMessage({
      type: "hello",
      docId: DOC_ID,
      url: location.href
    });
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    // Worker asleep or extension reloading; the next page load retries.
  }
}

/* --- counting (every frame) -------------------------------------------- */

const seen = new Set();

function report(entries) {
  if (!entries.length) return;
  try {
    const p = chrome.runtime.sendMessage({ type: "rt", entries });
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    // Service worker asleep or extension reloading — the next poll retries.
  }
}

function collect() {
  const fresh = [];

  for (const e of performance.getEntriesByType("resource")) {
    if (!e.name || seen.has(e.name)) continue;
    seen.add(e.name);
    if (e.transferSize > 0) fresh.push({ url: e.name, bytes: e.transferSize });
  }

  const nav = performance.getEntriesByType("navigation")[0];
  if (nav && nav.transferSize > 0 && !seen.has(location.href)) {
    seen.add(location.href);
    fresh.push({ url: location.href, bytes: nav.transferSize });
  }

  report(fresh);
}

setInterval(() => {
  if (document.visibilityState === "visible") collect();
}, 1000);

collect();

/* Hidden pages still flush once on the way out, so nothing is lost. */
addEventListener("load", collect);
addEventListener("pagehide", collect);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") collect();
});

/* --- the chip (top frame only) ----------------------------------------- */

const cfg = {
  grid: DEFAULT_GRID,
  enabled: true,
  collapsed: false,
  embodied: false
};

if (window.top === window) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootPill, { once: true });
  } else {
    bootPill();
  }
}

function bootPill() {
  try {
    runChip();
    console.debug("[carbon-readout] chip mounted");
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
    "left: 50%",
    "transform: translateX(-50%)",
    "z-index: 2147483647",
    "pointer-events: none"
  ].join(";");

  const root = host.attachShadow({ mode: "open" });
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
          --shadow: rgba(15, 30, 22, 0.16);
        }
      }

      /* expanded: one line, pill shaped, deliberately small */
      .chip {
        pointer-events: auto;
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

      /* collapsed: a dot you can click to bring it back */
      .pill-dot {
        pointer-events: auto;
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

    <div class="chip" id="chip" role="status" aria-live="polite" aria-label="Carbon readout">
      <span class="dot" aria-hidden="true"></span>
      <span class="v" id="v">—</span>
      <span class="u" aria-hidden="true">CO₂e</span>
      <span class="s" id="s">measuring…</span>
      <button class="x" id="x" title="Collapse to a dot" aria-label="Collapse carbon readout to a dot">×</button>
    </div>

    <button class="pill-dot" id="pill-dot" title="Show carbon readout" aria-label="Expand carbon readout">
      <span class="dot" aria-hidden="true"></span>
    </button>
  `;

  const chip = root.getElementById("chip");
  const pillDot = root.getElementById("pill-dot");
  const elV = root.getElementById("v");
  const elS = root.getElementById("s");

  function applyState() {
    host.style.display = cfg.enabled ? "block" : "none";
    chip.style.display = cfg.collapsed ? "none" : "inline-flex";
    pillDot.style.display = cfg.collapsed ? "inline-flex" : "none";
  }

  /* --- collapse state: session storage, best effort ---------------------
     chrome.storage.session is trusted-contexts only unless background.js has
     called setAccessLevel, so every access here is guarded. A failure costs the
     per-site memory, never the chip. */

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
  pillDot.addEventListener("click", () => setCollapsed(false));

  /* --- rendering ------------------------------------------------------- */

  const kwhPerGb = () =>
    KWH_PER_GB + (cfg.embodied ? KWH_PER_GB_EMBODIED : 0);

  const grams = (bytes) => (bytes / 1e9) * kwhPerGb() * cfg.grid;

  function fmtCO2(g) {
    if (!isFinite(g) || g <= 0) return "0 mg";
    if (g < 1) return `${(g * 1000).toFixed(1)} mg`;
    return `${g.toFixed(3)} g`;
  }

  /* Decimal units, matching the GB the carbon maths divides by. */
  function fmtBytes(b) {
    if (!b) return "0 B";
    if (b < 1000) return `${Math.round(b)} B`;
    if (b < 1e6) return `${(b / 1e3).toFixed(0)} KB`;
    return `${(b / 1e6).toFixed(1)} MB`;
  }

  async function tick() {
    if (!cfg.enabled) return;
    if (document.visibilityState !== "visible") return;

    let snap;
    try {
      snap = await chrome.runtime.sendMessage({ type: "snapshot-self" });
    } catch {
      return; // worker asleep; next tick retries
    }
    if (!snap) {
      elS.textContent = "waiting for data…";
      return;
    }

    const pageBytes = snap.pageBytes || 0;
    const page = grams(pageBytes);
    const windowG = grams(snap.sessionTotalBytes || 0);

    elV.textContent = fmtCO2(page);
    elS.textContent = `${fmtBytes(pageBytes)} · window ${fmtCO2(windowG)}`;

    /* The chip stays one line, so the full model note lives in the tooltip. */
    const model = cfg.embodied ? "operational + embodied" : "operational only";
    chip.title = snap.host
      ? `${snap.host} — this page so far\n` +
        `Window session total: ${fmtCO2(windowG)}\n` +
        `Bytes × ${kwhPerGb().toFixed(3)} kWh/GB × ${cfg.grid} gCO₂e/kWh (${model})`
      : "Not a trackable page";
  }

  /* --- mount and start -------------------------------------------------- */

  document.documentElement.appendChild(host);
  applyState();
  tick();

  setInterval(() => {
    if (document.visibilityState === "visible") tick();
  }, 1000);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") tick();
  });

  /* Settings last: nothing above this line can leave the chip unmounted. */
  (async () => {
    try {
      const local = await chrome.storage.local.get({
        readout: true,
        grid: DEFAULT_GRID,
        embodied: false
      });
      cfg.grid = Number(local.grid) || DEFAULT_GRID;
      cfg.enabled = local.readout !== false;
      cfg.embodied = Boolean(local.embodied);
      cfg.collapsed = await readCollapsed();
      applyState();
      tick();
    } catch (e) {
      console.warn("[carbon-readout] settings unavailable, using defaults:", e);
    }
  })();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.grid) cfg.grid = Number(changes.grid.newValue) || DEFAULT_GRID;
    if (changes.embodied) cfg.embodied = Boolean(changes.embodied.newValue);
    if (changes.readout) {
      cfg.enabled = changes.readout.newValue !== false;
      applyState();
    }
    tick();
  });
}
