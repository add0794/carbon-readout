#!/usr/bin/env node
/* ============================================================================
   calibrate.js — Carbon Readout

   How closely does the extension's byte count match Chrome's own? Loads each
   site in headless Chrome with the built extension installed, and compares
   the extension's total for the page with the sum of DevTools'
   encodedDataLength for the same load (the figure the DevTools Network panel
   reports as "transferred"), including cross-site iframes, which run as
   their own targets. Each site is loaded once, from an empty cache; the
   count restarts when the top-level document changes, as the extension's
   does. DevTools counts a request when it finishes, so a video still
   streaming at the end is in the extension's figure and not in DevTools'.

     sh source/build.sh chrome && node source/tools/calibrate.js [--json] [url ...]

   With no URLs, a fixed list of public sites is used. Sites change daily, so
   the result is a snapshot: what it measures is the extension's counting
   against the browser's, not the sites' weight.
   ========================================================================= */

"use strict";

const path = require("path");
const { findChrome, launch } = require("./cdp.js");

const DIST = path.resolve(__dirname, "..", "dist", "chrome");
const SITES = [
  "https://example.com/",
  "https://www.wikipedia.org/",
  "https://en.wikipedia.org/wiki/Carbon_footprint",
  "https://www.bbc.co.uk/news",
  "https://www.theguardian.com/international",
  "https://www.gov.uk/",
  "https://www.mozilla.org/en-US/",
  "https://developer.mozilla.org/en-US/",
  "https://github.com/",
  "https://stackoverflow.com/questions",
  "https://www.w3.org/",
  "https://www.python.org/",
  "https://nodejs.org/en",
  "https://www.apple.com/",
  "https://www.microsoft.com/en-us/",
  "https://www.nasa.gov/",
  "https://www.nytimes.com/",
  "https://www.cnn.com/",
  "https://www.ikea.com/us/en/",
  "https://www.booking.com/"
];

const QUIET_MS = 3000;
const PAGE_MAX_MS = 45000;
const BATCH_MS = 1500; // content.js sends its batch at most every second
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const sites = args.filter((a) => /^https?:\/\//.test(a));
  const list = sites.length ? sites : SITES;

  const chrome = findChrome();
  if (!chrome) { console.error("Chrome not found; set CHROME=/path/to/chrome."); process.exit(2); }
  const cdp = launch(chrome, ["--enable-unsafe-extension-debugging"]);
  const rows = [];

  try {
    const { id: extId } = await cdp.send("Extensions.loadUnpacked", { path: DIST });
    let sw;
    for (let i = 0; i < 40 && !sw; i++) {
      const { targetInfos } = await cdp.send("Target.getTargets");
      sw = targetInfos.find((t) => t.type === "service_worker" && t.url.startsWith(`chrome-extension://${extId}/`));
      if (!sw) await sleep(250);
    }
    if (!sw) throw new Error("The extension's service worker did not start.");
    const { sessionId: swS } = await cdp.send("Target.attachToTarget", { targetId: sw.targetId, flatten: true });
    const inWorker = async (expr) => {
      const r = await cdp.send("Runtime.evaluate", {
        expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true
      }, swS);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value;
    };

    for (const url of list) {
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
      await cdp.send("Network.enable", {}, sessionId);
      await cdp.send("Page.enable", {}, sessionId);
      await cdp.send("Network.clearBrowserCache", {}, sessionId);
      await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId);

      /* The page and every iframe target attached under it. */
      const sessions = new Set([sessionId]);
      let devtools = 0, requests = 0, loaded = false, last = Date.now();
      const onMsg = (m) => {
        if (m.method === "Target.attachedToTarget" && sessions.has(m.sessionId)) {
          const child = m.params.sessionId;
          sessions.add(child);
          cdp.send("Network.enable", {}, child).catch(() => {});
          cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, child).catch(() => {});
          cdp.send("Runtime.runIfWaitingForDebugger", {}, child).catch(() => {});
          return;
        }
        if (!sessions.has(m.sessionId)) return;
        if (m.method === "Page.loadEventFired" && m.sessionId !== sessionId) return;
        /* A new top-level document (a redirect page, a bot check that
           reloads) starts the count again, as the extension's view does. */
        if (m.method === "Page.frameNavigated" && m.sessionId === sessionId && !m.params.frame.parentId) {
          devtools = 0;
          requests = 0;
          return;
        }
        if (m.method === "Network.loadingFinished") {
          devtools += m.params.encodedDataLength || 0;
          requests++;
          last = Date.now();
        } else if (m.method === "Network.requestWillBeSent" || m.method === "Network.dataReceived") {
          last = Date.now();
        } else if (m.method === "Page.loadEventFired") {
          loaded = true;
          last = Date.now();
        }
      };
      cdp.on(onMsg);

      const started = Date.now();
      let error = null;
      try {
        await cdp.send("Page.navigate", { url }, sessionId);
        while (Date.now() - started < PAGE_MAX_MS) {
          await sleep(250);
          if (loaded && Date.now() - last >= QUIET_MS) break;
        }
        await sleep(BATCH_MS);
      } catch (e) {
        error = e.message;
      }

      /* The tab is found by where it ended up, after any redirect. */
      const finalUrl = await cdp.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, sessionId)
        .then((r) => r.result.value).catch(() => url);
      const ext = await inWorker(`
        await ready;
        const all = await chrome.tabs.query({});
        const t = all.find((x) => x.url === ${JSON.stringify(finalUrl)});
        const st = t && tabs[String(t.id)];
        return st ? totalOf(st.live) : null;`).catch(() => null);
      const row = {
        url,
        devtoolsBytes: devtools,
        extensionBytes: ext,
        requests,
        ratio: ext != null && devtools ? Number((ext / devtools).toFixed(4)) : null,
        timedOut: !loaded || undefined,
        finalUrl: finalUrl !== url ? finalUrl : undefined,
        error: error || (ext == null ? "extension had no figure for the tab" : undefined)
      };
      rows.push(row);
      if (!json) {
        console.log(
          `${row.ratio != null ? (row.ratio * 100).toFixed(1).padStart(6) + "%" : "     —"}  ` +
          `${String(devtools).padStart(9)} B DevTools  ${String(ext ?? "—").padStart(9)} B extension  ${url}` +
          (row.error ? `  (${row.error})` : row.timedOut ? "  (load timed out)" : "")
        );
      }
      await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
    }
  } finally {
    await cdp.close();
  }

  const ratios = rows.map((r) => r.ratio).filter((r) => r != null).sort((a, b) => a - b);
  const median = ratios.length ? ratios[Math.floor(ratios.length / 2)] : null;
  const within = (f) => ratios.filter((r) => Math.abs(r - 1) <= f).length;
  const summary = {
    sites: rows.length,
    compared: ratios.length,
    medianRatio: median,
    within2pct: within(0.02),
    within5pct: within(0.05),
    within10pct: within(0.1),
    lowest: ratios[0] ?? null,
    highest: ratios[ratios.length - 1] ?? null
  };
  if (json) {
    console.log(JSON.stringify({ generated: new Date().toISOString(), summary, rows }, null, 2));
  } else {
    console.log(
      `\n${summary.compared} of ${summary.sites} sites compared. Median ${(median * 100).toFixed(1)}% of DevTools; ` +
      `${summary.within2pct} within 2%, ${summary.within5pct} within 5%, ${summary.within10pct} within 10%; ` +
      `range ${(summary.lowest * 100).toFixed(1)}–${(summary.highest * 100).toFixed(1)}%.`
    );
  }
})().catch((e) => {
  console.error(`calibrate: ${e.message}`);
  process.exit(2);
});
