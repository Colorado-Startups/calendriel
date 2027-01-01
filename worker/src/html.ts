import { safeHoloceneLabel } from "../../src/lib/holocene-earth.ts";
import { validUrl } from "../../src/lib/ics-builder.ts";
import { isExpired } from "../../src/lib/rss-builder.ts";
import type { BuildDocument, EventRecord } from "../../src/lib/types.ts";

export function escHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function constellationSvg(doc: BuildDocument, counts: Map<string, number>): string {
  const regions = doc.regions.length > 0
    ? doc.regions
    : [...counts.keys()].map((slug) => ({ slug, label: slug, cities: [] }));
  const width = 760;
  const height = 160;
  const step = width / Math.max(regions.length, 1);

  const nodes = regions.map((r, idx) => {
    const cx = Math.round(step * idx + step / 2);
    const cy = idx % 2 === 0 ? 64 : 102;
    const count = counts.get(r.slug) ?? 0;
    const lit = count > 0;
    return { slug: r.slug, label: r.label, cx, cy, count, lit };
  });

  const lines = nodes
    .slice(1)
    .map((n, i) => {
      const prev = nodes[i];
      if (!prev) return "";
      return `<line x1="${prev.cx}" y1="${prev.cy}" x2="${n.cx}" y2="${n.cy}" stroke="#B8C2E0" stroke-width="2" stroke-dasharray="${n.lit && prev.lit ? "0" : "4 4"}"/>`;
    })
    .join("");

  const stars = nodes
    .map(
      (n) =>
        `<g class="star" data-region="${escHtml(n.slug)}" tabindex="0" role="button" aria-label="${escHtml(n.label)}: ${n.count} events">` +
        `<circle cx="${n.cx}" cy="${n.cy}" r="${n.lit ? 18 : 13}" fill="${n.lit ? "#FFD100" : "#E3E8F5"}" stroke="#001970" stroke-width="2.5"/>` +
        `<text x="${n.cx}" y="${n.cy + 4}" text-anchor="middle" font-size="12" font-weight="700" fill="#001970">${n.count}</text>` +
        `<text x="${n.cx}" y="${n.cy + 34}" text-anchor="middle" font-size="12" font-weight="600" fill="#001970">${escHtml(n.label)}</text>` +
        `</g>`,
    )
    .join("");

  return `<svg viewBox="0 0 ${width} ${height}" class="fog-map" role="img" aria-label="Regional event constellation map">${lines}${stars}</svg>`;
}

export const APP_CLIENT_JS = `(function(){
  var LS_SAVED="calendriel_itinerary_v1";
  var LS_SEEN="calendriel_last_visit_v1";
  var LS_PREFS="calendriel_ui_prefs_v1";
  var LS_CAL="calendriel_system_v1";
  function readJson(k,fallback){try{var v=localStorage.getItem(k);return v?JSON.parse(v):fallback;}catch(e){return fallback;}}
  function writeJson(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}
  var saved=new Set(readJson(LS_SAVED,[]));
  var prefs=readJson(LS_PREFS,{hidden:false,paused:false});
  var calMode=readJson(LS_CAL,"holocene")==="roman"?"roman":"holocene";
  var now=Date.now();
  var last=Number(readJson(LS_SEEN,0));
  writeJson(LS_SEEN,now);

  var hud=document.getElementById("mirror-hud");
  var garden=document.getElementById("garden-note");
  if(garden){
    var daysAway=last?Math.floor((now-last)/86400000):0;
    garden.textContent=daysAway>=3
      ?"Your community calendar rested quietly while you were away. New events await."
      :"Local-only itinerary: bookmarks stay in your browser with zero tracking cookies.";
  }

  function applyCal(){
    var isHec=calMode==="holocene";
    document.body.setAttribute("data-cal-system",calMode);
    var hb2=document.getElementById("cal-hec");
    var rb2=document.getElementById("cal-rec");
    if(hb2)hb2.setAttribute("aria-pressed",isHec?"true":"false");
    if(rb2)rb2.setAttribute("aria-pressed",isHec?"false":"true");
    var badge=document.getElementById("cal-today");
    if(badge)badge.textContent=badge.getAttribute(isHec?"data-hec":"data-rec")||"";
    document.querySelectorAll("[data-hec-date]").forEach(function(el){
      var h=el.getAttribute("data-hec-date")||"";
      var r=el.getAttribute("data-rec-date")||"";
      el.textContent=isHec?(h+(r?" ("+r+")":"")):(r+(h?" ("+h+")":""));
    });
  }
  var cH=document.getElementById("cal-hec");
  var cR=document.getElementById("cal-rec");
  if(cH)cH.addEventListener("click",function(){calMode="holocene";writeJson(LS_CAL,calMode);applyCal();});
  if(cR)cR.addEventListener("click",function(){calMode="roman";writeJson(LS_CAL,calMode);applyCal();});

  function applyPrefs(){
    if(hud)hud.hidden=Boolean(prefs.hidden);
    document.body.classList.toggle("reduce-motion",Boolean(prefs.paused));
    var hb=document.getElementById("toggle-hud");
    if(hb)hb.textContent=prefs.hidden?"Show Mirror HUD":"Hide Mirror HUD";
    var pb=document.getElementById("toggle-motion");
    if(pb)pb.textContent=prefs.paused?"Resume motion":"Pause motion";
  }

  var hb=document.getElementById("toggle-hud");
  if(hb)hb.addEventListener("click",function(){prefs.hidden=!prefs.hidden;writeJson(LS_PREFS,prefs);applyPrefs();});
  var pb=document.getElementById("toggle-motion");
  if(pb)pb.addEventListener("click",function(){prefs.paused=!prefs.paused;writeJson(LS_PREFS,prefs);applyPrefs();});

  var activeRegion="all";
  function refreshCards(){
    var countEl=document.getElementById("saved-count");
    if(countEl)countEl.textContent=String(saved.size);
    document.querySelectorAll("[data-ev-id]").forEach(function(el){
      var id=el.getAttribute("data-ev-id")||"";
      var reg=el.getAttribute("data-ev-region")||"statewide";
      el.hidden=activeRegion!=="all"&&reg!==activeRegion;
      var btn=el.querySelector("[data-bookmark]");
      if(btn){
        var on=saved.has(id);
        btn.textContent=on?"Saved":"Save";
        btn.setAttribute("aria-pressed",on?"true":"false");
      }
    });
  }

  document.querySelectorAll("[data-bookmark]").forEach(function(btn){
    btn.addEventListener("click",function(){
      var id=btn.getAttribute("data-bookmark")||"";
      if(saved.has(id))saved.delete(id);else saved.add(id);
      writeJson(LS_SAVED,Array.from(saved));
      refreshCards();
    });
  });

  document.querySelectorAll(".star[data-region]").forEach(function(st){
    function pick(){
      var r=st.getAttribute("data-region")||"all";
      activeRegion=activeRegion===r?"all":r;
      refreshCards();
    }
    st.addEventListener("click",pick);
    st.addEventListener("keydown",function(e){if(e.key==="Enter"||e.key===" "){e.preventDefault();pick();}});
  });

  applyPrefs();
  applyCal();
  refreshCards();
})();`;

export function renderCalendarHtml(
  doc: BuildDocument,
  origin: string,
  nowMs = Date.now(),
): string {
  const tz = doc.timeZone || "America/Denver";
  const events: EventRecord[] = (doc.events ?? []).filter((ev) => !isExpired(ev, nowMs, tz));
  const counts = new Map<string, number>();
  for (const r of doc.regions) counts.set(r.slug, 0);
  for (const ev of events) {
    const slug = ev.region || "statewide";
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }

  const totalRegions = Math.max(doc.regions.length, counts.size);
  const litRegions = [...counts.values()].filter((n) => n > 0).length;
  const freshFeeds = doc.counts.feedsFailed === 0;
  const stonesLit = (events.length > 0 ? 1 : 0) + (litRegions >= totalRegions ? 1 : 0) + (freshFeeds ? 1 : 0);

  const regionRows = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(
      ([slug, n]) =>
        `<tr><td><code>${escHtml(slug)}</code></td><td>${n}</td><td><a href="/calendar/${encodeURIComponent(slug)}.ics">${escHtml(slug)}.ics</a></td></tr>`,
    )
    .join("");

  const todayIso = new Date(nowMs - 7 * 3_600_000).toISOString().slice(0, 10);
  const todayHec = safeHoloceneLabel(todayIso) ?? todayIso;
  const eventItems = events
    .slice(0, 40)
    .map((ev) => {
      const safeUrl = validUrl(ev.url);
      const region = ev.region || "statewide";
      const hecDate = safeHoloceneLabel(ev.start);
      const dateSpan = hecDate
        ? `<span data-hec-date="${escHtml(hecDate)}" data-rec-date="${escHtml(ev.start)}">${escHtml(hecDate)} (${escHtml(ev.start)})</span>`
        : `<span>${escHtml(ev.start)}</span>`;
      return (
        `<li class="ev-row" data-ev-id="${escHtml(ev.id)}" data-ev-region="${escHtml(region)}">` +
        `<div><strong>${escHtml(ev.title)}</strong><div class="meta">${dateSpan} | ${escHtml(ev.location || "Online")} | <code>${escHtml(region)}</code></div></div>` +
        `<div class="ev-actions">` +
        (safeUrl ? `<a class="btn-sm" href="${escHtml(safeUrl)}" rel="noopener">Details</a>` : "") +
        `<button type="button" class="btn-sm" data-bookmark="${escHtml(ev.id)}" aria-pressed="false">Save</button>` +
        `</div></li>`
      );
    })
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escHtml(doc.community)} | Calendriel</title>
<style>
:root{color-scheme:only light;--bg:#FFFFFF;--surface:#FAF3DD;--ink:#001970;--dim:#384C8F;--rule:#D6DAE8;--gold:#FFD100;--accent:#0568A4;--red:#C3002F;--red-border:#DE565D;--red-mist:#FEEFEF}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,sans-serif}
body[data-cal-system="roman"]{background:var(--red-mist)}
body[data-cal-system="roman"] .card{background:#FFFFFF;border-color:var(--red-border)}
body[data-cal-system="roman"] h1,body[data-cal-system="roman"] h2{color:var(--red)}
.cal-toggle{display:inline-flex;gap:3px;padding:3px;border-radius:8px;border:1px solid var(--rule);background:#FFFFFF}
.cal-btn{border:1px solid transparent;border-radius:6px;padding:.25rem .6rem;font-size:.82rem;font-weight:700;background:transparent;color:var(--ink);cursor:pointer}
.cal-btn-hec[aria-pressed="true"]{background:var(--gold);border-color:var(--ink);color:var(--ink)}
.cal-btn-rec[aria-pressed="true"]{background:var(--red);border-color:var(--red);color:#FFFFFF}
main{max-width:60rem;margin:0 auto;padding:1.5rem 1rem}
.card{background:var(--surface);border:1px solid var(--rule);border-radius:12px;padding:1rem;margin:1rem 0}
.kpis{display:flex;gap:.75rem;flex-wrap:wrap;margin:.75rem 0}
.kpi{background:var(--bg);border:1px solid var(--rule);border-radius:8px;padding:.65rem .9rem;min-width:9rem}
.btn{display:inline-block;background:var(--gold);color:var(--ink);font-weight:700;padding:.55rem .95rem;border-radius:8px;text-decoration:none;border:1px solid var(--ink)}
.btn-sm{background:var(--bg);color:var(--ink);border:1px solid var(--rule);border-radius:6px;padding:.3rem .65rem;font-size:.85rem;text-decoration:none;cursor:pointer}
.controls{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center}
.fog-map{width:100%;height:auto;display:block;background:var(--bg);border:1px solid var(--rule);border-radius:8px}
.star{cursor:pointer}
.stones{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem}
.stone{padding:.3rem .7rem;border-radius:999px;border:1px solid var(--rule);background:var(--bg);font-size:.85rem;font-weight:600}
.stone.lit{background:var(--gold);border-color:var(--ink)}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:.45rem;border-bottom:1px solid var(--rule)}
.ev-list{list-style:none;padding:0;margin:0}
.ev-row{display:flex;justify-content:space-between;align-items:center;gap:1rem;padding:.65rem 0;border-bottom:1px solid var(--rule)}
.ev-row[hidden]{display:none}
.ev-actions{display:flex;gap:.4rem;shrink:0}
.meta{color:var(--dim);font-size:.9rem}
@media (max-width:600px){.ev-row{flex-direction:column;align-items:flex-start}}
</style>
</head>
<body data-cal-system="holocene">
<main>
<header>
  <div class="controls" style="justify-content:space-between">
    <h1>${escHtml(doc.community)}</h1>
    <div class="controls">
      <div class="cal-toggle" role="group" aria-label="Calendar system">
        <button id="cal-hec" type="button" class="cal-btn cal-btn-hec" aria-pressed="true">Holocene Earth</button>
        <button id="cal-rec" type="button" class="cal-btn cal-btn-rec" aria-pressed="false">Roman Empire</button>
      </div>
      <button id="toggle-motion" type="button" class="btn-sm">Pause motion</button>
      <button id="toggle-hud" type="button" class="btn-sm">Hide Mirror HUD</button>
    </div>
  </div>
  <p class="meta">Topic: <strong>${escHtml(doc.topic)}</strong> | Today: <strong id="cal-today" data-hec="${escHtml(todayHec)}" data-rec="${escHtml(todayIso)}">${escHtml(todayHec)}</strong> | Calendriel is an open-source AI-powered Hero Agent from Colorado Startups.</p>
  <div class="kpis">
    <div class="kpi"><strong>${events.length}</strong><div class="meta">upcoming events</div></div>
    <div class="kpi"><strong>${doc.counts.sources}</strong><div class="meta">public feeds</div></div>
    <div class="kpi"><strong>${doc.counts.blockedByNoiseShield}</strong><div class="meta">noise blocked</div></div>
    <div class="kpi"><strong id="saved-count">0</strong><div class="meta">saved locally</div></div>
  </div>
</header>

<section id="mirror-hud" class="card" aria-label="Mirror of Events community progress">
  <h2>Constellation Fog Map &amp; Co-op Stones (${stonesLit}/3)</h2>
  <p id="garden-note" class="meta">Local-only itinerary: bookmarks stay in your browser with zero tracking cookies.</p>
  ${constellationSvg(doc, counts)}
  <div class="stones">
    <span class="stone ${events.length > 0 ? "lit" : ""}">Stone 1: Beacon Lit</span>
    <span class="stone ${litRegions >= totalRegions ? "lit" : ""}">Stone 2: All Regions Lit (${litRegions}/${totalRegions})</span>
    <span class="stone ${freshFeeds ? "lit" : ""}">Stone 3: Feeds Fresh</span>
  </div>
</section>

<section class="card">
  <h2>Subscribe &amp; AI Desktop MCP</h2>
  <p class="controls">
    <a class="btn" href="/calendar.ics">Subscribe calendar.ics</a>
    <a class="btn-sm" href="/events.json">events.json</a>
    <a class="btn-sm" href="/feed.xml">feed.xml</a>
    <a class="btn-sm" href="/mcp/server-card">MCP Server Card</a>
  </p>
  <p class="meta">Streamable HTTP <code>/mcp</code> endpoint: <code>${escHtml(origin)}/mcp</code></p>
</section>

<section class="card">
  <h2>Regions</h2>
  <table><thead><tr><th>Region</th><th>Events</th><th>Regional ICS</th></tr></thead><tbody>${regionRows}</tbody></table>
</section>

<section class="card">
  <h2>Upcoming Events</h2>
  <ul class="ev-list">${eventItems || '<li class="meta">No upcoming events indexed yet.</li>'}</ul>
</section>
</main>
<script src="/app.js"></script>
</body>
</html>`;
}
