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
})();
