#!/usr/bin/env node
/* ============================================================================
   e2e-firefox.js — Carbon Readout

   Loads the built extension (source/dist/extension) into headless Firefox as
   a temporary add-on and checks it against the local test site: what it
   counts, the badge and moving it, history off by default, an audit, first
   and returning measurement, and every extension page.

     sh source/build.sh && node --experimental-websocket source/tools/e2e-firefox.js

   Drives Firefox over WebDriver BiDi, built into Firefox; needs Firefox 140+
   and Node 20.10+ (Node 22+ needs no flag). Set FIREFOX=/path/to/firefox if
   it is not in the usual place. Exit code 1 if any check fails.
   ========================================================================= */

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { serve } = require("./site.js");

const DIST = path.resolve(process.env.EXTENSION_DIR || path.join(__dirname, "..", "dist", "extension"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* A temporary add-on needs a known ID and internal UUID so the test can open
   its pages; both are set only in the copy under test. */
const TEST_ID = "carbon-readout-e2e@example.invalid";
const TEST_UUID = "6d1e0c2a-5b0f-4c8e-9f2e-0e2a6b7c8d90";
const EXT = `moz-extension://${TEST_UUID}`;

function findFirefox() {
  if (process.env.FIREFOX) return process.env.FIREFOX;
  return [
    "/Applications/Firefox.app/Contents/MacOS/firefox",
    "/usr/bin/firefox",
    "C:\\Program Files\\Mozilla Firefox\\firefox.exe"
  ].find((p) => fs.existsSync(p));
}

/* --- Firefox over WebDriver BiDi ----------------------------------------- */

function launch(firefox) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cr-ff-"));
  const prefs = {
    "extensions.webextensions.uuids": JSON.stringify({ [TEST_ID]: TEST_UUID }),
    "browser.shell.checkDefaultBrowser": false,
    "browser.startup.homepage_override.mstone": "ignore",
    "datareporting.policy.dataSubmissionEnabled": false,
    "toolkit.telemetry.reportingpolicy.firstRun": false,
    "browser.aboutwelcome.enabled": false
  };
  fs.writeFileSync(path.join(profile, "user.js"),
    Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n"));

  const proc = spawn(firefox, ["--headless", "--no-remote", "--profile", profile, "--remote-debugging-port", "0"],
    /* Lets the test evaluate script in extension pages; this throwaway profile only. */
    { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } });

  const url = new Promise((resolve, reject) => {
    let buf = "";
    const t = setTimeout(() => reject(new Error("Firefox did not start WebDriver BiDi.")), 30000);
    proc.stderr.on("data", (d) => {
      buf += d;
      const m = buf.match(/WebDriver BiDi listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
  });

  return {
    url,
    close: async () => {
      proc.kill();
      await new Promise((r) => (proc.exitCode != null ? r() : proc.once("exit", r)));
      for (let i = 0; i < 5; i++) {
        try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(300); }
      }
    }
  };
}

function connect(url) {
  const ws = new WebSocket(`${url}/session`);
  let next = 1;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.type === "error" ? reject(new Error(`${m.error}: ${m.message}`)) : resolve(m.result);
    } else if (m.type === "event") {
      listeners.forEach((f) => f(m));
    }
  };
  return {
    open: new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error("Could not connect to Firefox.")); }),
    send: (method, params = {}) => new Promise((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    }),
    on: (f) => listeners.push(f),
    close: () => ws.close()
  };
}

/* --- checks ---------------------------------------------------------------- */

let failed = 0;
function check(label, ok, detail) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
}
const within = (a, b, frac) => b > 0 && Math.abs(a - b) / b <= frac;

(async () => {
  const firefox = findFirefox();
  if (!firefox) { console.error("Firefox not found; set FIREFOX=/path/to/firefox."); process.exit(2); }
  if (typeof WebSocket === "undefined") {
    console.error("This Node has no WebSocket: run with node --experimental-websocket (Node 20.10+), or use Node 22+.");
    process.exit(2);
  }

  /* The copy under test, with the test ID. */
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), "cr-ext-"));
  fs.cpSync(DIST, ext, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(ext, "manifest.json"), "utf8"));
  manifest.browser_specific_settings.gecko.id = TEST_ID;
  /* WebDriver BiDi may not open extension pages, so the copy under test opens
     its own panel in a tab, which the test then drives. */
  fs.writeFileSync(path.join(ext, "e2e-open.js"), `browser.tabs.create({ url: browser.runtime.getURL("panel.html") });`);
  manifest.background.scripts.push("e2e-open.js");
  fs.writeFileSync(path.join(ext, "manifest.json"), JSON.stringify(manifest, null, 2));

  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const ff = launch(firefox);
  let bidi;

  try {
    bidi = connect(await ff.url);
    await bidi.open;
    await bidi.send("session.new", { capabilities: {} });
    await bidi.send("session.subscribe", { events: ["log.entryAdded", "network.responseCompleted"] });

    const errors = [];
    let netBytes = 0;
    let pg = null;
    bidi.on((m) => {
      if (m.method === "log.entryAdded" && m.params.level === "error") {
        errors.push({ context: m.params.source?.context, text: m.params.text });
      }
      if (m.method === "network.responseCompleted" && m.params.context === pg) {
        netBytes += m.params.response.bytesReceived || 0;
      }
    });

    const { extension } = await bidi.send("webExtension.install", { extensionData: { type: "path", path: ext } });
    check("extension installs", extension === TEST_ID, extension);

    const { contexts } = await bidi.send("browsingContext.getTree", {});
    pg = contexts[0].context;
    let ex = null;
    for (let i = 0; i < 40 && !ex; i++) {
      const tree = await bidi.send("browsingContext.getTree", {});
      ex = tree.contexts.find((c) => c.url.startsWith(EXT))?.context;
      if (!ex) await sleep(250);
    }
    if (!ex) throw new Error("The extension's page did not open.");

    const evalIn = async (context, body) => {
      const r = await bidi.send("script.evaluate", {
        expression: `(async () => JSON.stringify(await (async () => { ${body} })()))()`,
        target: { context }, awaitPromise: true
      });
      if (r.type === "exception") throw new Error(r.exceptionDetails.text);
      return r.result.value === undefined ? undefined : JSON.parse(r.result.value);
    };
    const go = async (context, url) => {
      await bidi.send("browsingContext.navigate", { context, url, wait: "complete" });
      await sleep(1200);
    };
    /* The extension's own page stands in for the background: messages and storage. */
    /* Extension pages can only be reached from an extension page. */
    const goExt = async (file) => {
      await evalIn(ex, `location.href = ${JSON.stringify(`${EXT}/${file}`)}; return true;`).catch(() => {});
      for (let i = 0; i < 40; i++) {
        await sleep(250);
        const ready = await evalIn(ex, `return document.readyState === "complete" && location.href;`).catch(() => false);
        if (ready && ready.endsWith(file)) break;
      }
      await sleep(1200);
    };
    const inExt = (body) => evalIn(ex, body);
    const msg = (m) => inExt(`return chrome.runtime.sendMessage(${JSON.stringify(m)});`);

    /* 1. Counting. */
    netBytes = 0;
    await go(pg, `${origin}/`);
    const tid = await inExt(`const t = (await chrome.tabs.query({})).find((t) => (t.url || "").startsWith("${origin}/")); return t ? t.id : null;`);
    check("extension sees the tab", tid != null, `tab ${tid}`);
    let snap = await msg({ type: "snapshot", tabId: tid });
    const bodiesHome = 300000 + 50000 + 10000 + 120000;
    check("counts the page's files", snap?.pageBytes >= bodiesHome && snap.pageBytes < bodiesHome * 1.03,
      `${snap?.pageBytes} B for ${bodiesHome} B of files`);
    if (netBytes) {
      check("counts what Firefox's network log counts (±3%)", within(snap?.pageBytes, netBytes, 0.03),
        `extension ${snap?.pageBytes} B, Firefox ${netBytes} B`);
    }
    check("other domain is attributed", within(snap?.breakdown?.otherDomainBytes || 0, 120000, 0.05),
      `${snap?.breakdown?.otherDomainBytes} B`);

    /* 2. Badge, and moving it. */
    const badgeRect = () => evalIn(pg, `const h = [...document.documentElement.children].find((e) => e.style.zIndex === "2147483647");
      if (!h) return null; const r = h.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height, vw: document.documentElement.clientWidth, vh: innerHeight };`);
    const r0 = await badgeRect();
    check("badge is on the page, top centre", r0 && Math.abs(r0.x + r0.w / 2 - r0.vw / 2) < 2 && r0.y === 8,
      r0 ? `${r0.x},${r0.y}` : "missing");
    if (r0) {
      const sx = Math.round(r0.x + 20), sy = Math.round(r0.y + r0.h / 2);
      await bidi.send("input.performActions", {
        context: pg,
        actions: [{
          type: "pointer", id: "mouse", parameters: { pointerType: "mouse" },
          actions: [
            { type: "pointerMove", x: sx, y: sy },
            { type: "pointerDown", button: 0 },
            { type: "pointerMove", x: sx + 100, y: sy + 100, duration: 100 },
            { type: "pointerMove", x: r0.vw - 1, y: r0.vh - 1, duration: 100 },
            { type: "pointerUp", button: 0 }
          ]
        }]
      });
      await sleep(300);
      const saved = await inExt(`return (await chrome.storage.local.get("badgePos")).badgePos;`);
      const r1 = await badgeRect();
      check("dragging moves the badge and saves where", saved?.x === 1 && saved?.y === 1 &&
        Math.abs(r1.x + r1.w - (r1.vw - 8)) < 2 && Math.abs(r1.y + r1.h - (r1.vh - 8)) < 2,
        `saved ${JSON.stringify(saved)}, at ${r1.x},${r1.y}`);
      await inExt(`await chrome.storage.local.remove("badgePos");`);
    }

    /* 3. Browsing history is off by default. */
    await go(pg, `${origin}/page2`);
    const pages = await inExt(`const all = await chrome.storage.local.get(null);
      return Object.keys(all).filter((k) => k.startsWith("page:")).length;`);
    check("no history unless turned on", pages === 0, `${pages} pages`);

    /* 4. Audit. */
    const started = await msg({ type: "audit-start", tabId: tid, name: "e2e" });
    check("audit starts", started?.ok === true, started?.error || started?.audit?.host);
    await go(pg, `${origin}/`);
    await go(pg, `${origin}/page2`);
    await msg({ type: "audit-stop" });
    const audit = await msg({ type: "audit-get", id: started?.audit?.id });
    check("audit records both pages", audit?.pages?.length === 2, `${audit?.pages?.length} pages`);

    /* 5. First and returning visit. */
    await go(pg, `${origin}/`);
    const m = await msg({ type: "measure-page", tabId: tid });
    check("first visit loads everything", m?.result?.cold > bodiesHome, `${m?.result?.cold} B${m?.error ? ` (${m.error})` : ""}`);
    check("returning visit uses the cache", m?.result?.warm < m?.result?.cold * 0.2, `${m?.result?.warm} B`);

    /* 6. Every extension page renders without errors. */
    for (const [file, expr] of [
      ["panel.html", `document.getElementById("page-co2").textContent`],
      ["assessment.html", `document.title`],
      ["audit.html", `document.getElementById("c-pages").textContent`],
      [`present.html#${started?.audit?.id}`, `document.getElementById("grade").textContent`],
      [`present.html?tab=${tid}`, `document.getElementById("grade").textContent`]
    ]) {
      const before = errors.length;
      await goExt(file);
      if (file.includes("#")) await evalIn(ex, `location.reload(); return true;`).then(() => sleep(1500));
      const value = await evalIn(ex, `return ${expr};`).catch((e) => `error: ${e.message}`);
      const errs = errors.slice(before).map((e) => e.text);
      check(`${file.replace(/[#?].*/, "")}${file.includes("?") ? " (live)" : ""} renders without errors`,
        Boolean(value) && value !== "–" && value !== "—" && !String(value).startsWith("error") && !errs.length,
        errs.length ? errs.join("; ") : String(value));
    }
  } catch (e) {
    check("run completed", false, e.message);
  } finally {
    bidi?.close();
    await ff.close();
    server.close();
    fs.rmSync(ext, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} check(s) failed.` : "All checks passed.");
  process.exit(failed ? 1 : 0);
})();
