/* ============================================================================
   present.js — Carbon Readout

   The meeting view: one site, for a client. Plain language, a grade, and
   everyday equivalents. Two sources:
     present.html#<auditId>   a finished or running audit
     present.html?tab=<id>    the page open in that tab, live

   Grades: CR_MODEL.gradeOf (Sustainable Web Design ratings). Equivalents:
   CR_MODEL.equivalents (US EPA). Everything is built as text.
   ========================================================================= */

const M = globalThis.CR_MODEL;
const G = globalThis.CR_GRIDS;
const $ = (id) => document.getElementById(id);

const GRADE_COLOURS = {
  "A+": "var(--g-aplus)", A: "var(--g-a)", B: "var(--g-b)", C: "var(--g-c)",
  D: "var(--g-d)", E: "var(--g-e)", F: "var(--g-f)"
};

let settings = { grid: M.DEFAULT_GRID, embodied: false };
let siteKey = "";
let site = {};

const fmt = (n, digits = 0) =>
  n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });

/* Round to something sayable aloud: two significant figures. */
function sayable(n) {
  if (!(n > 0)) return "0";
  if (n >= 100) return fmt(Number(n.toPrecision(2)));
  if (n >= 10) return fmt(Math.round(n));
  return fmt(n, 1);
}

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function gridFor() {
  const mix = (site.audience || []).map((a) => ({ g: G.data[a.code]?.g, share: a.share }));
  return M.weightedGrid(mix) || settings.grid;
}
const green = () => site.green?.green === true;
const co2 = (bytes) => M.co2(bytes, gridFor(), settings.embodied, green());

async function loadSite(host) {
  siteKey = `site:${host}`;
  site = (await chrome.storage.local.get(siteKey))[siteKey] || {};
}

/* --- the picture ---------------------------------------------------------- */

/* view: { host, when, live, fullBytes, summary, pages, change } */
function paint(view) {
  $("site").textContent = view.host;
  $("when").textContent = "";
  if (view.live) $("when").append(el("span", "Live", "live"));
  else $("when").textContent = view.when;
  document.title = `${view.host} — Carbon Readout`;

  if (!view.fullBytes) {
    $("content").hidden = true;
    $("empty").hidden = false;
    $("empty").textContent = view.live
      ? "Waiting for the page to load…"
      : "This audit has no measured pages yet.";
    return;
  }
  $("empty").hidden = true;
  $("content").hidden = false;

  /* Grade, on the full page weight. */
  const r = M.gradeOf(view.fullBytes, green());
  const g = $("grade");
  g.textContent = r.grade;
  g.style.background = GRADE_COLOURS[r.grade];
  /* Dark letters on A to E, as in the panel and the audit report: white fails 3:1 there. */
  g.style.color = r.grade === "A+" || r.grade === "F" ? "#fff" : "#14201a";
  g.setAttribute("aria-label", `Grade ${r.grade}`);
  /* Same wording as the panel and the audit report: E is heavier than half. */
  $("verdict").textContent = r.lighterThan > 50
    ? `Lighter than ${r.lighterThan}% of web pages`
    : "Heavier than half of web pages";

  /* Each visit is a first visit: the weight the grade uses, the same
     whichever pages were opened most during the audit. */
  const perVisit = co2(view.fullBytes);
  const eq = M.equivalents(perVisit);
  $("per-visit").textContent = "";
  $("per-visit").append(
    "Each page view: ",
    el("b", `${M.formatCO2(perVisit)} CO₂e`),
    ` — about the same as driving ${M.formatDistance(eq.metresDriven)}.`,
    el("br"),
    `${M.formatBytes(view.fullBytes)} for a first visit.`
  );

  paintYear(view);
  paintChange(view.change);
  paintCauses(view);
  paintMethod(view);
}

function paintYear(view) {
  if (document.activeElement !== $("views")) $("views").value = site.monthlyViews || "";
  const a = M.annualEstimate(view.fullBytes, site.monthlyViews, gridFor(), settings.embodied, green());
  const box = $("equivs");
  box.textContent = "";
  if (!a) {
    $("year-total").textContent = "How many page views a month?";
    $("views-hint").textContent = "From the site's analytics.";
    return;
  }
  $("views-hint").textContent = "";
  const kg = a.grams / 1000;
  $("year-total").textContent = `${sayable(kg)} kg CO₂e `;
  $("year-total").append(el("small", `a year, for ${fmt(a.views)} page views`));

  const e = M.equivalents(a.grams);
  for (const [n, w] of [
    [M.formatDistance(e.metresDriven), "driven in an average petrol car"],
    [sayable(e.phoneCharges), "smartphones charged"],
    [sayable(e.treeYears), e.treeYears >= 0.95 && e.treeYears < 1.05 ? "tree absorbing CO₂ for a year" : "trees absorbing CO₂ for a year"]
  ]) {
    const d = el("div", null, "eq");
    d.append(el("div", n, "n"), el("div", w, "w"));
    box.append(d);
  }
}

function paintChange(change) {
  $("change-section").hidden = !change;
  if (!change) return;
  const pct = Math.round((change.after / change.before - 1) * 100);
  const kind = M.changeKind(change.before, change.after);
  const d = $("delta");
  d.textContent = `${pct <= 0 ? "−" : "+"}${Math.abs(pct)}%`;
  d.className = "delta " + ({ lighter: "down", heavier: "up", same: "same" })[kind];
  $("change-title").textContent = `Since ${change.since}`;
  $("change-text").textContent =
    `${({ lighter: "Lighter", heavier: "Heavier", same: "About the same" })[kind]}: ` +
    `${M.formatBytes(change.before)} → ${M.formatBytes(change.after)} a page view, ` +
    `across ${change.matched} page${change.matched === 1 ? "" : "s"} measured both times.`;

  const views = (Number(site.monthlyViews) || 0) * 12;
  let detail;
  if (kind === "same") {
    detail = "Pages vary by a few percent from one load to the next.";
  } else if (views) {
    const grams = Math.abs(co2(change.before) - co2(change.after)) * views;
    detail =
      `At ${fmt(views)} page views a year, that is ${sayable(grams / 1000)} kg CO₂e ${pct <= 0 ? "saved" : "added"} — ` +
      `about ${M.formatDistance(M.equivalents(grams).metresDriven)} of driving.`;
  } else {
    detail = "Add monthly page views above to see it over a year.";
  }
  const few = M.fewMatchedNote(change.matched);
  $("change-detail").textContent = few ? `${detail} ${few}` : detail;
}

function paintCauses(view) {
  const list = M.causes(view.summary, view.pages, 3);
  const box = $("causes");
  box.textContent = "";
  $("causes-section").hidden = !list.length;
  for (const c of list) {
    const d = el("div", null, "cause");
    const body = el("div");
    body.append(el("div", c.title, "t"));
    if (c.detail) body.append(el("div", c.detail, "d"));
    d.append(el("div", `${Math.round(c.share * 100)}%`, "pct"), body);
    box.append(d);
  }
}

function paintMethod(view) {
  const audience = M.weightedGrid((site.audience || []).map((a) => ({ g: G.data[a.code]?.g, share: a.share })));
  $("method").textContent =
    `Grade: Sustainable Web Design digital carbon ratings, from page weight against the HTTP Archive (June 2023), ` +
    `graded on the ${view.live ? "page as loaded" : "average first-visit weight of the pages audited"}` +
    `${green() ? ", green host verified by the Green Web Foundation" : ""}. ` +
    `CO₂e: ${M.METHOD}, ${M.formula(gridFor(), settings.embodied, green())}` +
    ` (grid: ${audience ? "visitors' countries" : gridFor() === M.DEFAULT_GRID ? M.GRID_SOURCE : "custom setting"}). ` +
    `Equivalents: ${M.EQUIV.source}. Estimates for scale, from data transferred.`;
}

/* --- sources -------------------------------------------------------------- */

async function fromAudit(id) {
  const res = await chrome.runtime.sendMessage({ type: "audit-get", id }).catch(() => null);
  if (!res?.meta) return null;
  const { meta, pages } = res;
  await loadSite(meta.host);
  const summary = M.summariseAudit(pages);

  /* The most recent earlier audit of the same site, for before and after. */
  let change = null;
  const list = (await chrome.runtime.sendMessage({ type: "audit-list" }).catch(() => null))?.audits || [];
  const prev = list
    .filter((a) => a.id !== meta.id && a.startedAt < meta.startedAt && M.sameSite(a.host, meta.host))
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  if (prev) {
    const before = await chrome.runtime.sendMessage({ type: "audit-get", id: prev.id }).catch(() => null);
    const c = before?.pages ? M.compareAudits(before.pages, pages) : null;
    if (c?.matched && c.beforeAverage) {
      change = {
        before: c.beforeAverage,
        after: c.afterAverage,
        matched: c.matched,
        since: new Date(prev.startedAt).toLocaleDateString([], { day: "numeric", month: "long" })
      };
    }
  }

  return {
    host: meta.host,
    when: new Date(meta.startedAt).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }),
    live: false,
    fullBytes: summary.fullLoadAverage,
    summary,
    pages,
    change
  };
}

async function fromTab(tabId) {
  const snap = await chrome.runtime.sendMessage({ type: "snapshot", tabId }).catch(() => null);
  if (!snap?.host) return null;
  if (siteKey !== `site:${snap.host}`) await loadSite(snap.host);
  const b = snap.breakdown;
  return {
    host: snap.host,
    live: true,
    fullBytes: snap.pageBytes || 0,
    summary: {
      heaviestFiles: (b?.top || []).map((f) => ({ ...f, pages: 1 })),
      otherDomainShare: b?.total ? b.otherDomainBytes / b.total : 0,
      otherDomains: b?.otherDomains || []
    },
    pages: [{ typesTotal: b?.types || {} }],
    change: null
  };
}

/* --- wiring --------------------------------------------------------------- */

const params = new URLSearchParams(location.search);
const tabId = Number(params.get("tab")) || null;
const auditId = location.hash.slice(1);
let current = null;

async function refresh() {
  current = tabId ? await fromTab(tabId) : auditId ? await fromAudit(auditId) : null;
  if (!current) {
    $("content").hidden = true;
    $("empty").hidden = false;
    $("empty").textContent = tabId
      ? "That tab is closed or is not a web page."
      : "Open this from the side panel: Present, on a page or an audit.";
    return;
  }
  paint(current);
}

/* Live: the year and the savings follow every keystroke. */
$("views").addEventListener("input", async (e) => {
  const v = Math.max(0, Math.round(Number(e.target.value) || 0));
  site = { ...site, monthlyViews: v };
  await chrome.storage.local.set({ [siteKey]: site });
  if (current) paint(current);
});

chrome.storage.local.get({ grid: M.DEFAULT_GRID, embodied: false }).then((s) => {
  settings = { grid: Number(s.grid) || M.DEFAULT_GRID, embodied: Boolean(s.embodied) };
  refresh();
  if (tabId) setInterval(refresh, 2000);
});
