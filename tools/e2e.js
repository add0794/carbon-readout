#!/usr/bin/env node
/* ============================================================================
   e2e.js — Carbon Readout

   Loads the built Chrome extension (dist/chrome) into headless Chrome and
   checks it against a local test site whose file sizes are known: what the
   extension counts, the badge, history consent, an audit, the meeting view, moving the badge, first and returning
   measurement, a budget, and the audit report and panel pages.

     sh build.sh chrome && node tools/e2e.js

   Needs Chrome 137+ (Extensions.loadUnpacked over the DevTools pipe). The
   test site serves on 127.0.0.1; "localhost" stands in for another domain.
   Exit code 1 if any check fails.
   ========================================================================= */

"use strict";

const http = require("http");
const path = require("path");
const { findChrome, launch } = require("./cdp.js");

const DIST = path.resolve(__dirname, "..", "dist", "chrome");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* --- the test site ------------------------------------------------------ */

const FILES = {
  "/img/hero.png": { bytes: 300000, type: "image/png" },
  "/app.js": { bytes: 50000, type: "text/javascript" },
  "/style.css": { bytes: 10000, type: "text/css" },
  "/p2.js": { bytes: 20000, type: "text/javascript" },
  "/ext/widget.png": { bytes: 120000, type: "image/png" } // fetched via localhost
};
/* Images are a valid 1×1 PNG padded to size: Chrome stops downloading an
   image it cannot decode, which would make the byte counts unpredictable. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
const bodies = Object.fromEntries(Object.entries(FILES).map(([p, f]) => [
  p,
  f.type === "image/png"
    ? Buffer.concat([PNG, Buffer.alloc(f.bytes - PNG.length)])
    : Buffer.from("/*" + "x".repeat(f.bytes - 4) + "*/")
]));

function page(port, title, extra) {
  return `<!doctype html><html><head><title>${title}</title>
<link rel="stylesheet" href="/style.css"></head><body><h1>${title}</h1>
<img src="/img/hero.png" width="10" height="10">
${extra(port)}
<a href="/page2">next</a></body></html>`;
}

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const port = server.address().port;
      const url = req.url.split("?")[0];
      if (url === "/" || url === "/page2") {
        const html = url === "/"
          ? page(port, "Home", (p) => `<script src="/app.js"></script><img src="http://localhost:${p}/ext/widget.png" width="10" height="10">`)
          : page(port, "Page two", () => `<script src="/p2.js"></script>`);
        res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-cache" });
        return res.end(html);
      }
      const f = FILES[url];
      if (!f) { res.writeHead(404); return res.end(); }
      res.writeHead(200, {
        "Content-Type": f.type,
        "Content-Length": f.bytes,
        "Cache-Control": "max-age=3600",
        "Timing-Allow-Origin": url.startsWith("/ext/") ? "" : "*"
      });
      res.end(bodies[url]);
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

/* --- checks ---------------------------------------------------------------- */

let failed = 0;
function check(label, ok, detail) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
}
const within = (a, b, frac) => b > 0 && Math.abs(a - b) / b <= frac;

(async () => {
  const chrome = findChrome();
  if (!chrome) { console.error("Chrome not found; set CHROME=/path/to/chrome."); process.exit(2); }
  const server = await serve();
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  const cdp = launch(chrome, ["--enable-unsafe-extension-debugging"]);
  const exceptions = [];
  cdp.on((m) => {
    if (m.method === "Runtime.exceptionThrown") exceptions.push(m.params.exceptionDetails);
  });

  try {
    const { id: extId } = await cdp.send("Extensions.loadUnpacked", { path: DIST });
    check("extension loads", Boolean(extId), extId);

    /* The worker: evaluate inside it to read and drive its state. */
    let sw;
    for (let i = 0; i < 40 && !sw; i++) {
      const { targetInfos } = await cdp.send("Target.getTargets");
      sw = targetInfos.find((t) => t.type === "service_worker" && t.url.startsWith(`chrome-extension://${extId}/`));
      if (!sw) await sleep(250);
    }
    if (!sw) throw new Error("The service worker did not start.");
    const { sessionId: swS } = await cdp.send("Target.attachToTarget", { targetId: sw.targetId, flatten: true });
    await cdp.send("Runtime.enable", {}, swS);
    const inWorker = async (expr) => {
      const r = await cdp.send("Runtime.evaluate", {
        expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true
      }, swS);
      if (r.exceptionDetails) throw new Error(`worker: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    };

    /* A page tab, with its own DevTools network log as the reference. */
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: pg } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Network.enable", {}, pg);
    await cdp.send("Page.enable", {}, pg);
    await cdp.send("Runtime.enable", {}, pg);
    let devtoolsBytes = 0;
    cdp.on((m) => {
      if (m.sessionId === pg && m.method === "Network.loadingFinished") devtoolsBytes += m.params.encodedDataLength || 0;
    });
    const go = async (url) => {
      devtoolsBytes = 0;
      await cdp.send("Page.navigate", { url }, pg);
      await sleep(3500);
    };
    const tabId = () => inWorker(`
      const [t] = await chrome.tabs.query({ url: "${origin}/*" });
      return t ? t.id : null;`);
    const live = (id) => inWorker(`await ready; return totalOf(tabs[String(${id})]?.live);`);

    /* 1. Counting. */
    await go(`${origin}/`);
    const tid = await tabId();
    check("worker sees the tab", tid != null, `tab ${tid}`);
    const counted = await live(tid);
    const bodiesHome = 300000 + 50000 + 10000 + 120000;
    check("counts what DevTools counts (±3%)", within(counted, devtoolsBytes, 0.03),
      `extension ${counted} B, DevTools ${devtoolsBytes} B`);
    check("counts the other domain's file without Timing-Allow-Origin", counted > bodiesHome,
      `${counted} B ≥ ${bodiesHome} B of bodies`);

    /* 2. Badge. */
    const badge = await cdp.send("Runtime.evaluate", {
      expression: `[...document.documentElement.children].some((e) => e.style.zIndex === "2147483647")`,
      returnByValue: true
    }, pg);
    check("badge is on the page", badge.result.value === true);

    /* Moving the badge: drag it with the mouse, then pick a preset. */
    const badgeRect = async () => (await cdp.send("Runtime.evaluate", {
      expression: `(() => { const h = [...document.documentElement.children].find((e) => e.style.zIndex === "2147483647");
        const r = h.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, vw: document.documentElement.clientWidth, vh: innerHeight }; })()`,
      returnByValue: true
    }, pg)).result.value;
    const mouse = (type, x, y) => cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 }, pg);
    let r0 = await badgeRect();
    check("badge starts at the top centre", Math.abs(r0.x + r0.w / 2 - r0.vw / 2) < 2 && r0.y === 8, `${r0.x},${r0.y}`);
    const sx = r0.x + 20, sy = r0.y + r0.h / 2;
    await mouse("mousePressed", sx, sy);
    for (let i = 1; i <= 5; i++) await mouse("mouseMoved", sx + i * 2000, sy + i * 2000);
    await mouse("mouseReleased", sx + 10000, sy + 10000);
    await sleep(300);
    const saved = await inWorker(`return (await chrome.storage.local.get("badgePos")).badgePos;`);
    let r1 = await badgeRect();
    check("dragging moves the badge and saves where", saved?.x === 1 && saved?.y === 1 &&
      Math.abs(r1.x + r1.w - (r1.vw - 8)) < 2 && Math.abs(r1.y + r1.h - (r1.vh - 8)) < 2,
      `saved ${JSON.stringify(saved)}, at ${r1.x},${r1.y}`);
    const collapsed = await inWorker(`return (await chrome.storage.session.get({ collapsedSites: {} })).collapsedSites;`);
    check("a drag is not a click", !Object.keys(collapsed || {}).length, JSON.stringify(collapsed));
    await inWorker(`await chrome.storage.local.set({ badgePos: { x: 0, y: 0 } }); await new Promise((r) => setTimeout(r, 200));`);
    r1 = await badgeRect();
    check("a preset position applies on open pages", r1.x === 8 && r1.y === 8, `${r1.x},${r1.y}`);
    await inWorker(`await chrome.storage.local.remove("badgePos");`);

    /* 3. Consent: nothing recorded before history is on. */
    await go(`${origin}/page2`);
    let pages = await inWorker(`const all = await chrome.storage.local.get(null);
      return Object.keys(all).filter((k) => k.startsWith("page:")).length;`);
    check("no history before consent", pages === 0, `${pages} pages`);
    await inWorker(`await chrome.storage.local.set({ history: "pages" }); await new Promise((r) => setTimeout(r, 200));`);
    await go(`${origin}/`);
    pages = await inWorker(`await new Promise((r) => setTimeout(r, 500)); const all = await chrome.storage.local.get(null);
      return Object.keys(all).filter((k) => k.startsWith("page:"));`);
    check("history records after consent", pages.length === 1, pages.join(", "));

    /* 4. Audit, from an empty cache so the home page loads in full. */
    await cdp.send("Network.clearBrowserCache", {}, pg);
    const started = await inWorker(`await auditReady; const a = await startAudit("127.0.0.1", "e2e"); return a.id;`);
    await go(`${origin}/page2`);
    await go(`${origin}/`);
    const audit = await inWorker(`await withLedger(stopAudit); return getAudit("${started}");`);
    const home = audit.pages.find((p) => p.url === `${origin}/`);
    const two = audit.pages.find((p) => p.url === `${origin}/page2`);
    check("audit records both pages", Boolean(home && two), `${audit.pages.length} pages`);
    /* Page two loads first, from the empty cache; the home page then gets
       the hero image from cache, so its heaviest file is the other domain's. */
    check("heaviest file is the hero image", two?.lastLoad?.top?.[0]?.url === `${origin}/img/hero.png`,
      two?.lastLoad?.top?.[0]?.url);
    check("cached files are not counted again", !home?.lastLoad?.top?.some((f) => f.url.endsWith("/hero.png")),
      home?.lastLoad?.top?.[0]?.url);
    check("other domain is attributed", within(home?.lastLoad?.otherDomainBytes || 0, 120000, 0.05),
      `${home?.lastLoad?.otherDomainBytes} B from ${home?.lastLoad?.otherDomains?.[0]?.host}`);
    check("large image is flagged", two?.lastLoad?.heavyImages?.length === 1);

    /* 5. First and returning visit. The page as it was is recorded first, as
       one visit; the two measuring loads are not. */
    const visitsNow = () => inWorker(`await new Promise((r) => setTimeout(r, 300));
      const all = await chrome.storage.local.get(null);
      return Object.keys(all).filter((k) => k.startsWith("page:")).reduce((t, k) => t + all[k].visits, 0);`);
    const before = await visitsNow();
    const m = await inWorker(`return measurePage(${tid});`);
    check("first visit loads everything", m.cold > bodiesHome, `${m.cold} B`);
    check("returning visit uses the cache", m.warm < m.cold * 0.2, `${m.warm} B`);
    await go(`${origin}/page2`); // leave the measured view: skipped once
    await go(`${origin}/`); // leave page2: recorded
    const after = await visitsNow();
    check("measuring loads are not visits", after === before + 2, `${before} → ${after} (expected +2: the page as it was, then page2)`);

    /* 6. Budget. */
    await inWorker(`await chrome.storage.local.set({ "site:127.0.0.1": { budgetBytes: 100 } }); await new Promise((r) => setTimeout(r, 200));`);
    const status = await inWorker(`return CR_MODEL.budgetStatus(totalOf(tabs[String(${tid})].live), siteFor("127.0.0.1")?.budgetBytes);`);
    check("budget is applied to the site", status === "over", status);

    /* 7. Extension pages render without errors. */
    for (const [file, expr] of [
      ["audit.html", `document.getElementById("c-pages").textContent`],
      ["panel.html", `document.getElementById("audit-start") ? "ok" : ""`],
      ["assessment.html", `document.title`],
      [`present.html#${started}`, `document.getElementById("grade").textContent`],
      [`present.html?tab=${tid}`, `document.getElementById("grade").textContent`]
    ]) {
      const before = exceptions.length;
      const { targetId: t } = await cdp.send("Target.createTarget", { url: "about:blank" });
      const { sessionId: s } = await cdp.send("Target.attachToTarget", { targetId: t, flatten: true });
      await cdp.send("Runtime.enable", {}, s);
      await cdp.send("Page.navigate", { url: `chrome-extension://${extId}/${file}` }, s);
      await sleep(1500);
      const r = await cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true }, s);
      const errs = exceptions.slice(before).map((e) => e.exception?.description?.split("\n")[0] || e.text);
      check(`${file.replace(/[#?].*/, "")}${file.includes("?") ? " (live)" : ""} renders without errors`,
        Boolean(r.result?.value) && r.result.value !== "–" && !errs.length,
        errs.length ? errs.join("; ") : String(r.result?.value));
      await cdp.send("Target.closeTarget", { targetId: t });
    }
  } catch (e) {
    check("run completed", false, e.message);
  } finally {
    await cdp.close();
    server.close();
  }
  console.log(failed ? `${failed} check(s) failed.` : "All checks passed.");
  process.exit(failed ? 1 : 0);
})();
