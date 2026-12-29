// Real-site check: loads ../carbon-readout into a fresh Chromium profile, visits
// five public sites and checks every screen. Prints PASS/FAIL per check, writes
// screenshots to ./out, and exits 1 if anything failed.
//   npm run setup   (once)
//   npm test
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(HERE, "../carbon-readout");
const OUT = path.join(HERE, "out");
const PROFILE = path.join(HERE, "profile");
const SITES = ["https://www.google.com/", "https://www.wikipedia.org/", "https://www.apple.com/", "https://www.bbc.com/", "https://www.theguardian.com/"];
const GRADES = ["A+", "A", "B", "C", "D", "E", "F"];

for (const d of [OUT, PROFILE]) fs.rmSync(d, { recursive: true, force: true });
fs.mkdirSync(OUT);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const pageErrors = [];
const firstVisit = {}; // bytes of each site's first visit, from step 1
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

const ctx = await chromium.launchPersistentContext(PROFILE, {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 860 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker");
  const id = new URL(sw.url()).host;
  const ext = (p) => `chrome-extension://${id}/${p}`;
  sw.on("console", (m) => m.type() === "error" && pageErrors.push("worker: " + m.text()));
  const version = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8")).version;

  // Websites' own errors are not ours: on a site, count only errors from the
  // extension's scripts. On the extension's pages, count every error.
  const watch = (page, label, site = false) => {
    if (!site) page.on("pageerror", (e) => pageErrors.push(`${label}: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error" && m.location().url.startsWith("chrome-extension://")) pageErrors.push(`${label}: ${m.text()}`);
    });
  };

  // Any extension page can message the background worker.
  const ctl = await ctx.newPage();
  await ctl.goto(ext("audit.html"));
  const send = (msg) => ctl.evaluate((m) => chrome.runtime.sendMessage(m), msg);
  const tabOf = (url) => ctl.evaluate(async (u) => {
    const host = new URL(u).hostname.replace(/^www\./, "");
    const tabs = await chrome.tabs.query({});
    return tabs.filter((t) => t.url && new URL(t.url).hostname.replace(/^www\./, "").endsWith(host)).pop()?.id;
  }, url);
  await send({ type: "save-settings", settings: { history: "pages" } });

  async function visit(url) {
    const page = await ctx.newPage();
    watch(page, url, true);
    try { await page.goto(url, { waitUntil: "load", timeout: 45000 }); } catch (e) { console.log(`note  ${url}: ${e.message.split("\n")[0]}`); }
    await wait(5000);
    return page;
  }

  // 1. Each site: badge, side panel, live meeting view.
  for (const url of SITES) {
    const name = new URL(url).hostname.replace(/^www\./, "");
    const page = await visit(url);
    await page.screenshot({ path: path.join(OUT, `${name}-page.png`) });
    // The badge is a fixed element on top of everything, with a closed shadow root.
    const badge = await page.evaluate(() => [...document.documentElement.children].concat([...document.body.children])
      .some((el) => el.style.zIndex === "2147483647" && el.style.position === "fixed"));
    check(`${name}: badge shown`, badge);

    const tabId = await tabOf(url);
    const snap = tabId ? await send({ type: "snapshot", tabId }) : null;
    firstVisit[name] = snap?.pageBytes || 0;
    check(`${name}: bytes counted`, snap?.pageBytes > 10000, snap ? `${Math.round(snap.pageBytes / 1000)} KB` : "no tab");
    check(`${name}: worker is ${version}`, snap?.workerVersion === version, snap?.workerVersion);

    const panel = await ctx.newPage();
    watch(panel, `${name} panel`);
    await panel.addInitScript((tid) => {
      const q = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (o) => (o && o.active ? q({}).then((ts) => ts.filter((t) => t.id === tid)) : q(o));
    }, tabId);
    await panel.setViewportSize({ width: 380, height: 1400 });
    await panel.goto(ext("panel.html"));
    await wait(2500);
    await panel.screenshot({ path: path.join(OUT, `${name}-panel.png`), fullPage: true });
    const p = await panel.evaluate(() => ({ grade: document.querySelector("#grade").textContent, co2: document.querySelector("#page-co2").textContent, ver: document.querySelector("#versions").textContent }));
    check(`${name}: panel grade and CO₂e`, GRADES.includes(p.grade) && /\d/.test(p.co2), `${p.grade} ${p.co2}`);
    check(`${name}: panel and worker same build`, !/different builds/.test(p.ver), p.ver);
    await panel.close();

    const meet = await ctx.newPage();
    watch(meet, `${name} meeting`);
    await meet.goto(ext(`present.html?tab=${tabId}`));
    await wait(2500);
    await meet.screenshot({ path: path.join(OUT, `${name}-meeting.png`), fullPage: true });
    const m = await meet.evaluate(() => ({ grade: document.querySelector("#grade").textContent, per: document.querySelector("#per-visit").textContent }));
    // The page may still be downloading between the two screens: allow 2%.
    const mg = (t) => { const x = /([\d.,]+)\s*(mg|g)\b/.exec(t); return x ? parseFloat(x[1].replace(/,/g, "")) * (x[2] === "g" ? 1000 : 1) : NaN; };
    const close = Math.abs(mg(m.per) - mg(p.co2)) <= 0.02 * mg(p.co2);
    check(`${name}: meeting view matches panel`, m.grade === p.grade && close, `${m.grade}, ${m.per.slice(0, 50)}`);
    await meet.close();
    await page.close();
  }

  // 2. Measure caching.
  {
    const page = await visit("https://www.wikipedia.org/");
    const r = await send({ type: "measure-page", tabId: await tabOf("https://www.wikipedia.org/") });
    check("measure caching: first and returning visit", r?.result?.cold > r?.result?.warm && r.result.warm >= 0,
      r?.result ? `${Math.round(r.result.cold / 1000)} KB · ${Math.round(r.result.warm / 1000)} KB` : JSON.stringify(r));
    await page.close();
  }

  // 3. Audits. BBC was visited above, so its files are saved: the fresh start
  // must still measure the home page as a first visit.
  async function audit(start, paths, rename) {
    const page = await visit(start);
    const tabId = await tabOf(start);
    const live = (await send({ type: "snapshot", tabId })).pageBytes;
    const begun = await send({ type: "audit-start", tabId });
    if (rename) await send({ type: "audit-rename", id: begun.audit.id, name: rename });
    await wait(6000);
    for (const p of paths) {
      try { await page.goto(new URL(p, start).href, { waitUntil: "load", timeout: 45000 }); } catch {}
      await wait(4000);
    }
    await send({ type: "audit-stop" });
    await page.close();
    const got = await send({ type: "audit-get", id: begun.audit.id });
    return { id: begun.audit.id, live, got };
  }
  const before = await audit("https://www.bbc.com/", ["/news"], "BBC before");
  const home = before.got.pages.find((p) => new URL(p.url).pathname === "/");
  check("audit: started without a naming box", Boolean(before.id));
  check("audit: rename while recording kept", before.got.meta.name === "BBC before", before.got.meta.name);
  check("audit: pages recorded", before.got.pages.length >= 2, `${before.got.pages.length} pages`);
  // How much BBC lets the browser save varies, so compare with the real first
  // visit from step 1 rather than with the visit that had saved files.
  check("audit: fresh start measures a first visit", home?.lastLoad?.total >= 0.8 * firstVisit["bbc.com"],
    `first visit ${Math.round(firstVisit["bbc.com"] / 1000)} KB, with saved files ${Math.round(before.live / 1000)} KB, audit ${Math.round((home?.lastLoad?.total || 0) / 1000)} KB`);
  const after = await audit("https://www.bbc.com/", ["/sport"], "BBC after");
  const wiki = await audit("https://en.wikipedia.org/wiki/Carbon_footprint", ["/wiki/Web_page"], null);
  check("audit: default name is site and date", /wikipedia\.org — /.test(wiki.got.meta.name), wiki.got.meta.name);

  // 4. Audit report.
  {
    const a = await ctx.newPage();
    watch(a, "audit report");
    await a.goto(ext(`audit.html#${after.id}`));
    await wait(2000);
    const label = await a.evaluate(() => (document.querySelector("#compare-field").hidden ? "" : document.querySelector("#compare-name").textContent));
    check("audit report: Compare with names the other audit", label.includes("BBC before"), label);
    await a.click("#compare");
    await wait(1500);
    const r = await a.evaluate(() => ({
      grade: document.querySelector("#c-grade").textContent,
      compare: !document.querySelector("#compare-section").hidden,
      findings: document.querySelectorAll("#findings .t").length,
    }));
    check("audit report: grade", GRADES.includes(r.grade), r.grade);
    check("audit report: comparison shown", r.compare);
    check("audit report: what to fix first", r.findings > 0, `${r.findings} findings`);
    await a.evaluate(() => (document.querySelector("#settings-fold").open = true));
    await a.fill("#views", "50000");
    await wait(800);
    const year = await a.evaluate(() => document.querySelector("#annual").textContent);
    check("audit report: page views update the year as you type", /600,000 page views/.test(year), year.slice(0, 60));
    await a.screenshot({ path: path.join(OUT, "audit-report.png"), fullPage: true });

    await a.goto("about:blank");
    await a.goto(ext(`audit.html#${wiki.id}`));
    await wait(2000);
    check("audit report: no Compare with when there is no other audit", await a.evaluate(() => document.querySelector("#compare-field").hidden));
    await a.close();
  }

  // 5. Meeting view of an audit.
  {
    const m = await ctx.newPage();
    watch(m, "meeting (audit)");
    await m.goto(ext(`present.html#${after.id}`));
    await wait(2500);
    await m.screenshot({ path: path.join(OUT, "meeting-audit.png"), fullPage: true });
    const r = await m.evaluate(() => ({ grade: document.querySelector("#grade").textContent, year: document.querySelector("#year-total").textContent, change: !document.querySelector("#change-section").hidden }));
    check("meeting view (audit): grade, year and change", GRADES.includes(r.grade) && /kg|g CO₂e/.test(r.year) && r.change, `${r.grade}, ${r.year}`);
    await m.close();
  }

  // 6. Your browsing.
  {
    const y = await ctx.newPage();
    watch(y, "your browsing");
    await y.goto(ext("assessment.html"));
    await wait(3000);
    await y.screenshot({ path: path.join(OUT, "your-browsing.png"), fullPage: true });
    const r = await y.evaluate(() => ({ total: document.querySelector("#v-total").textContent, rows: document.querySelectorAll("tbody tr").length }));
    check("your browsing: total and sites", /\d/.test(r.total) && r.rows >= 4, `${r.total}, ${r.rows} rows`);
  }

  check("no errors on any page or in the worker", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
} finally {
  await ctx.close();
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} of ${results.length} passed. Screenshots in e2e/out/.`);
process.exit(failed ? 1 : 0);
