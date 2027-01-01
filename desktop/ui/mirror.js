(function () {
  var LS_PREFS = "calendriel_desktop_prefs_v1";
  var prefs = { hidden: false, paused: false };
  try {
    var raw = localStorage.getItem(LS_PREFS);
    if (raw) prefs = Object.assign(prefs, JSON.parse(raw));
  } catch (e) {}

  var done = { q1: true, q2: false, q3: false, q4: false, q5: false };

  function savePrefs() {
    try { localStorage.setItem(LS_PREFS, JSON.stringify(prefs)); } catch (e) {}
  }

  function applyPrefs() {
    var hud = document.getElementById("mirror-hud");
    if (hud) hud.hidden = Boolean(prefs.hidden);
    document.body.classList.toggle("reduce-motion", Boolean(prefs.paused));
    var hb = document.getElementById("toggle-hud");
    if (hb) hb.textContent = prefs.hidden ? "Show Mirror HUD" : "Hide Mirror HUD";
    var pb = document.getElementById("toggle-motion");
    if (pb) pb.textContent = prefs.paused ? "Resume motion" : "Pause motion";
  }

  function updateHud() {
    var count = Object.keys(done).filter(function (k) { return done[k]; }).length;
    var xp = Math.max(150, count * 150);
    var fill = document.getElementById("xp-fill");
    if (fill) fill.style.width = Math.round((xp / 750) * 100) + "%";
    var badge = document.getElementById("xp-badge");
    if (badge) badge.textContent = xp + " / 750 XP";
    var bar = document.getElementById("xp-bar");
    if (bar) bar.setAttribute("aria-valuenow", String(xp));
    Object.keys(done).forEach(function (k) {
      var li = document.querySelector('[data-quest="' + k + '"]');
      if (li) li.classList.toggle("done", Boolean(done[k]));
      var star = document.getElementById("star-" + k);
      if (star) star.setAttribute("fill", done[k] ? "#FFD100" : "#F2F4F8");
    });
  }

  function invokeTauri(cmd, args) {
    var core = window.__TAURI__ && window.__TAURI__.core;
    if (core && typeof core.invoke === "function") return core.invoke(cmd, args || {});
    return Promise.reject(new Error("tauri_unavailable"));
  }

  var pb = document.getElementById("toggle-motion");
  if (pb) pb.addEventListener("click", function () { prefs.paused = !prefs.paused; savePrefs(); applyPrefs(); });
  var hb = document.getElementById("toggle-hud");
  if (hb) hb.addEventListener("click", function () { prefs.hidden = !prefs.hidden; savePrefs(); applyPrefs(); });

  var btnBp = document.getElementById("btn-preview-bp");
  if (btnBp) btnBp.addEventListener("click", function () {
    var community = document.getElementById("in-community").value;
    var topic = document.getElementById("in-topic").value;
    var regions = document.getElementById("in-regions").value.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    invokeTauri("preview_blueprint_command", {
      draft: { community: community, topic: topic, time_zone: "America/Denver", regions: regions, feeds: [] }
    }).then(function (yaml) {
      document.getElementById("bp-preview").textContent = yaml;
      done.q3 = true;
      updateHud();
    }).catch(function () {
      document.getElementById("bp-preview").textContent = "schema: colorado-startups.calendriel/v1\nname: \"" + community + "\"";
    });
  });

  var btnBoss = document.getElementById("btn-boss");
  if (btnBoss) btnBoss.addEventListener("click", function () {
    done.q2 = true;
    document.getElementById("boss-result").textContent = "Noise Shield Card Boss defeated: blocked off-topic webinar spam (+150 XP).";
    updateHud();
  });

  var btnSeal = document.getElementById("btn-open-seal");
  if (btnSeal) btnSeal.addEventListener("click", function () {
    invokeTauri("open_mirror_seal_dialog").catch(function () {});
  });

  var btnBundle = document.getElementById("btn-gen-bundle");
  if (btnBundle) btnBundle.addEventListener("click", function () {
    var url = document.getElementById("in-mcp-url").value;
    invokeTauri("generate_ai_bundle_command", { mcpUrl: url, slug: "calendriel" }).then(function (items) {
      var ul = document.getElementById("client-list");
      ul.replaceChildren();
      items.forEach(function (c) {
        var li = document.createElement("li");
        li.appendChild(document.createTextNode(c.name + ": "));
        var code = document.createElement("code");
        code.textContent = c.filename;
        li.appendChild(code);
        ul.appendChild(li);
      });
      done.q5 = true;
      updateHud();
    }).catch(function () {});
  });

  if (window.__TAURI__ && window.__TAURI__.event && typeof window.__TAURI__.event.listen === "function") {
    window.__TAURI__.event.listen("mirror-seal-approved", function () {
      done.q4 = true;
      updateHud();
    });
  }

  applyPrefs();
  updateHud();

  var LS_CAL = "calendriel_system_v1";
  var calMode = "holocene";
  try { if (localStorage.getItem(LS_CAL) === "roman") calMode = "roman"; } catch (e) {}
  var HEC_MONTHS = [["Dawn",31],["Rise",31],["Bright",31],["Zenith",31],["Blaze",31],["Amber",31],["Balance",30],["Ember",30],["Twilight",30],["Core",30],["Crystal",30],["Spark",29]];
  var EQ_TERMS = [[485,324.96,1934.136],[203,337.23,32964.467],[199,342.08,20.186],[182,27.85,445267.112],[156,73.14,45036.886],[136,171.52,22518.443],[77,222.54,65928.934],[74,296.72,3034.906],[70,243.58,9037.513],[58,119.81,33718.147],[52,297.17,150.678],[50,21.02,2281.226],[45,247.54,29929.562],[44,325.15,31555.956],[29,60.93,4443.417],[18,155.12,67555.328],[17,288.79,4562.452],[16,198.04,62894.029],[14,199.76,31436.921],[12,95.39,14577.848],[12,287.11,31931.756],[12,320.81,34777.259],[9,227.73,1222.114],[8,15.45,16859.074]];
  function eqMst(yr) {
    var y = (yr - 2000) / 1000, j0 = 2451623.80984 + 365242.37404 * y + 0.05169 * y * y - 0.00411 * y * y * y - 0.00057 * y * y * y * y;
    var T = (j0 - 2451545.0) / 36525.0, W = 35999.373 * T - 2.47, r = Math.PI / 180;
    var dL = 1 + 0.0334 * Math.cos(W * r) + 0.0007 * Math.cos(2 * W * r), S = 0;
    for (var i = 0; i < EQ_TERMS.length; i++) S += EQ_TERMS[i][0] * Math.cos((EQ_TERMS[i][1] + EQ_TERMS[i][2] * T) * r);
    return Math.floor((((j0 + 0.00001 * S / dL - 69 / 86400 - 2440587.5) * 86400000) - 25200000) / 86400000) * 86400000;
  }
  function hecToday() {
    var now = new Date(), ms = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), yr = now.getUTCFullYear(), s = eqMst(yr);
    if (ms < s) { yr -= 1; s = eqMst(yr); }
    var yLen = Math.round((eqMst(yr + 1) - s) / 86400000), doy = Math.round((ms - s) / 86400000) + 1, rem = doy;
    for (var i = 0; i < HEC_MONTHS.length; i++) {
      var l = i === 11 ? (yLen >= 366 ? 30 : 29) : HEC_MONTHS[i][1];
      if (rem <= l) return HEC_MONTHS[i][0] + " " + rem + ", " + (yr + 9700) + " (" + msIso(ms) + ")";
      rem -= l;
    }
    return "Dawn 1, " + (yr + 9700);
  }
  function msIso(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function applyCal() {
    var isHec = calMode === "holocene";
    document.body.setAttribute("data-cal-system", calMode);
    var hb2 = document.getElementById("cal-hec"), rb2 = document.getElementById("cal-rec"), lbl = document.getElementById("cal-today");
    if (hb2) hb2.setAttribute("aria-pressed", isHec ? "true" : "false");
    if (rb2) rb2.setAttribute("aria-pressed", isHec ? "false" : "true");
    if (lbl) lbl.textContent = isHec ? hecToday() : ("Roman Empire " + new Date().toISOString().slice(0, 10));
  }
  var cH = document.getElementById("cal-hec"), cR = document.getElementById("cal-rec");
  if (cH) cH.addEventListener("click", function () { calMode = "holocene"; try { localStorage.setItem(LS_CAL, calMode); } catch (e) {} applyCal(); });
  if (cR) cR.addEventListener("click", function () { calMode = "roman"; try { localStorage.setItem(LS_CAL, calMode); } catch (e) {} applyCal(); });
  applyCal();
})();
