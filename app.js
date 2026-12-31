// Renders the dashboard state into a tall, narrow pane that never scrolls.
// Local: fetches /api/state every 60 s. Hosted (GitHub Pages): open with #g=<secret gist id>; the Mac pushes the
// state to that gist every few minutes and the page reads it every 2 min.
import { mountPomodoro } from "./pomodoro.js";

const root = document.getElementById("root");
const params = new URLSearchParams(location.search);
const GIST = new URLSearchParams(location.hash.slice(1)).get("g");
const API = GIST
  ? `https://api.github.com/gists/${encodeURIComponent(GIST)}`
  : `/api/state${params.get("fixture") ? `?fixture=${encodeURIComponent(params.get("fixture"))}` : ""}`;
const STALE_MS = 15 * 60_000; // published state older than this means the Mac stopped publishing
const RANK = { act: 3, watch: 2, ok: 1, off: 0 };
const WORD = { ok: "OK", watch: "Watch", act: "Act", off: "Off" };

let last = null; // last good state
let lastFetchOk = null; // Date of last successful fetch
let fetchFailed = false;
let etag = null;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const chip = (st) => `<span class="chip ${st}">${WORD[st]}</span>`;
const bySeverity = (a, b) => RANK[b.status] - RANK[a.status]; // Array.sort is stable: ties keep server order
const timeNow = (d) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(" AM", " am").replace(" PM", " pm");
const ago = (sec) => (sec === undefined || sec === null ? "" : sec < 90 ? "just now" : sec < 3600 ? `${Math.round(sec / 60)} min ago` : sec < 86400 ? `${Math.round(sec / 3600)} h ago` : `${Math.round(sec / 86400)} d ago`);

function header(s) {
  let right;
  const genMs = Date.parse(s.generatedAt);
  if (fetchFailed && lastFetchOk) right = `<span class="offline">Offline since ${esc(timeNow(lastFetchOk))}</span>`;
  else if (GIST && Date.now() - genMs > STALE_MS) right = `<span class="offline">Offline since ${esc(timeNow(new Date(genMs)))}</span>`;
  else if (s.header.offlineSince) right = `${esc(s.header.date)} · <span class="offline">Offline since ${esc(s.header.offlineSince)}</span>`;
  else right = `${esc(s.header.date)} · updated ${esc(s.header.updated || "…")}`;
  return `<div class="topbar"><div class="pomo-slot"></div></div><div class="head"><h1>Air and allergens</h1><span class="small">${right}</span></div>`;
}

function risk(s) {
  const calm = !s.risk.action;
  return `<section class="risk${calm ? " calm" : ""}">
    <div class="kicker">MAIN RISK</div>
    <div class="title">${esc(s.risk.title)}</div>
    ${s.risk.action ? `<div class="action"><b>Do:</b> ${esc(s.risk.action)}</div>` : ""}
  </section>`;
}

function decisions(s, hideReasons) {
  return `<section class="card" aria-label="Decisions">${s.decisions
    .map(
      (d) => `<div class="decision" tabindex="0" title="${esc(d.reason)}">
        <div class="line"><span class="name">${esc(d.label)}</span><span class="verdict">${esc(d.verdict)}</span>${chip(d.status)}</div>
        <div class="reason${hideReasons ? " on-hover" : ""}">${esc(d.reason)}</div>
      </div>`,
    )
    .join("")}</section>`;
}

function tile(t) {
  const v = t.value === null || t.value === undefined ? `<span class="num nodata">No data</span>` : `<span class="num">${esc(t.value)}</span><span class="unit">${esc(t.unit)}</span>`;
  return `<div class="tile"><div class="label" title="${esc(t.label)}">${esc(t.label)}</div><div class="val">${v}</div><div>${chip(t.status)}</div></div>`;
}

function indoor(s, tight, hideOk) {
  let tiles = [...s.indoor].sort(bySeverity);
  let label = `${esc(s.indoorMeta.room)} · Airthings · ${ago(s.indoorMeta.ageSec)}`;
  if (tight || hideOk) {
    const hum = tiles.find((t) => t.id === "humidity");
    const rest = tiles.filter((t) => t.id !== "humidity" && t.status !== "ok");
    tiles = [hum, ...rest].filter(Boolean);
    label = `${esc(s.indoorMeta.room)} · ${tiles.length} of ${s.indoor.length} shown, rest OK`;
  }
  if (s.indoorMeta.stale) label = `${esc(s.indoorMeta.room)} · ${esc(s.indoorMeta.stale)}`;
  return `<div class="section"><h2>INDOOR</h2><span class="small">${label}</span></div>
    <div class="tiles">${tiles.map(tile).join("")}</div>`;
}

function outdoor(s, tight, hideOk) {
  let rows = [...s.outdoor].sort(bySeverity);
  let label = esc(s.location.name);
  const keep = (r) => r.status !== "ok" || (tight && r.id === "dewpoint");
  if (tight || hideOk) {
    const shown = rows.filter(keep);
    if (shown.length < rows.length) label += ` · ${rows.length - shown.length} more OK`;
    rows = shown;
  }
  if (s.outdoorMeta.stale) label += ` · ${esc(s.outdoorMeta.stale)}`;
  return `<div class="section"><h2>OUTDOOR</h2><span class="small">${label}</span></div>
    ${rows.length ? `<section class="card rows">${rows
      .map((r) => `<div class="row"><span class="label">${esc(r.label)}</span><span class="value">${esc(r.value)}</span>${chip(r.status)}</div>`)
      .join("")}</section>` : ""}`;
}

function bars(i) {
  return `<span class="bars" role="img" aria-label="${i} of 5">${[1, 2, 3, 4, 5].map((n) => `<span class="${n <= i ? "on" : ""}"></span>`).join("")}</span>`;
}

function pollenModule(s, hideZero, hideRelief) {
  const p = s.pollen;
  const sc = p.score;
  const delta = sc.deltaVsYesterday === null ? "" : `${sc.deltaVsYesterday >= 0 ? "+" : "−"}${Math.abs(sc.deltaVsYesterday)} vs yesterday`;
  const avg = sc.avg7d === null ? "" : `7-day average ${sc.avg7d}`;
  const plants = p.plants.filter((x) => !hideZero || x.index > 0);
  const label = [p.seasonLabel, p.stale].filter(Boolean).map(esc).join(" · ");
  return `<div class="section"><h2>POLLEN</h2><span class="small">${label}</span></div>
  <section class="card" style="gap:7px">
    <div class="score-line">
      <div class="score-big"><span class="n">${sc.today ?? "–"}</span><span class="of">/ 100</span></div>
      <div class="score-meta"><span class="t">Allergen score today</span><span class="small" style="font-size:12px">${[delta, avg].filter(Boolean).join(" · ")}</span></div>
      ${chip(sc.status)}
    </div>
    ${plants
      .map((x) => `<div class="plant"><span class="name">${esc(x.label)}</span>${bars(x.index)}<span class="idx">${x.index}/5</span><span class="note">${esc(x.note)}</span></div>`)
      .join("")}
    ${p.forecast.length ? `<div class="kicker2">5-DAY SCORE FORECAST</div>
    <div class="days">${p.forecast
      .map((d) => `<div class="day ${d.status}"><span class="d">${esc(d.label)}</span><span class="s">${d.score}</span><span class="w">${esc(d.note)}</span></div>`)
      .join("")}</div>` : ""}
    ${hideRelief ? "" : `<div class="reason relief"><b>Relief:</b> ${esc(p.relief || "no rain in the forecast")}. <b>Storm watch:</b> ${esc(p.stormWatch || "none")}.</div>`}
  </section>`;
}

function offSeasonCard(s) {
  const p = s.pollen;
  const text = p.nextSeason ? p.nextSeason.text : p.score.today === null ? "No pollen data yet." : "";
  return `<section class="card offcard">
    <div class="line"><span class="n">${p.score.today ?? "–"}</span><span class="small" style="font-size:12px">/ 100</span><span class="t">Allergen score · off-season</span>${chip(p.score.status)}</div>
    ${text ? `<div class="reason">${esc(text)}${p.stale ? ` (${esc(p.stale)})` : ""}</div>` : ""}
  </section>`;
}

/** Collapse levels from spec 3: 1 hide OK outdoor rows, 2 hide OK indoor tiles but humidity, 3 hide decision reasons,
 *  4 hide plant bars at 0, 5 hide the relief line. */
function html(s, level) {
  const tight = s.mode === "in_season";
  const parts = [header(s), risk(s), decisions(s, tight || level >= 3)];
  if (tight) {
    parts.push(pollenModule(s, level >= 4, level >= 5), indoor(s, true, level >= 2), outdoor(s, true, level >= 1));
  } else {
    parts.push(indoor(s, false, level >= 2), outdoor(s, false, level >= 1), offSeasonCard(s));
  }
  return parts.join("");
}

function render(s) {
  for (let level = 0; level <= 5; level++) {
    root.innerHTML = html(s, level);
    mountPomodoro(root.querySelector(".pomo-slot")); // before measuring: its strip takes height
    root.dataset.collapse = String(level);
    root.dataset.fits = String(root.scrollHeight <= root.clientHeight + 1);
    if (root.dataset.fits === "true") return;
  }
}

function skeleton() {
  const t = (l) => `<div class="tile"><div class="label">${l}</div><div class="val"><span class="num skeleton">...</span></div><div>${chip("off")}</div></div>`;
  root.innerHTML = `<div class="topbar"><div class="pomo-slot"></div></div><div class="head"><h1>Air and allergens</h1><span class="small">loading…</span></div>
    <section class="risk calm"><div class="kicker">MAIN RISK</div><div class="title skeleton">...</div></section>
    <div class="section"><h2>INDOOR</h2></div>
    <div class="tiles">${["Humidity", "Hours over 50%, 7d", "CO2 peak overnight", "PM2.5", "PM1", "Temperature"].map(t).join("")}</div>`;
  mountPomodoro(root.querySelector(".pomo-slot"));
}

async function refresh() {
  try {
    if (GIST) {
      // Conditional request: an unchanged gist answers 304 and doesn't use up the 60/hour anonymous API limit.
      const r = await fetch(API, { headers: etag ? { "If-None-Match": etag } : {}, cache: "no-store" });
      if (r.status !== 304) {
        if (!r.ok) throw new Error(String(r.status));
        etag = r.headers.get("ETag");
        last = JSON.parse((await r.json()).files["state.json"].content);
      }
    } else {
      const r = await fetch(API, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      last = await r.json();
    }
    lastFetchOk = new Date();
    fetchFailed = false;
  } catch {
    fetchFailed = true;
  }
  if (last) render(last);
  else skeleton();
}

skeleton();
refresh();
setInterval(refresh, GIST ? 120_000 : 60_000);
// The data refreshes every minute but the page's own code doesn't: when app.js, pomodoro.js or style.css change
// (a local edit, or a new GitHub Pages deploy), reload. A running pomodoro survives (it's in localStorage).
const CODE = ["app.js", "pomodoro.js", "style.css"];
const codeHash = async () => (await Promise.all(CODE.map((f) => fetch(f, { cache: "no-store" }).then((r) => (r.ok ? r.text() : ""))))).join("\u0000");
const loadedCode = codeHash().catch(() => null);
setInterval(async () => {
  try {
    const [then, now] = [await loadedCode, await codeHash()];
    if (then && now && then !== now && !document.querySelector(".pomo input")) {
      // GitHub Pages lets browsers cache files for 10 min: refresh the cached copies first, or the reload runs old code
      await Promise.all(CODE.map((f) => fetch(f, { cache: "reload" })));
      location.reload();
    }
  } catch {
    // offline: try again next time
  }
}, 5 * 60_000);

let resizeTimer;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => last && render(last), 100);
});
