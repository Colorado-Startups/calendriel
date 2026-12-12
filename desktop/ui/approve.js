(function () {
  var status = document.getElementById("seal-status");
  document.getElementById("btn-approve").addEventListener("click", function () {
    status.textContent = "Mirror Seal armed. Returning to Calendriel...";
    var core = window.__TAURI__ && window.__TAURI__.core;
    if (core && typeof core.invoke === "function") {
      core.invoke("confirm_mirror_seal").catch(function (err) {
        status.textContent = "Approval failed: " + String(err);
      });
    }
  });
  document.getElementById("btn-cancel").addEventListener("click", function () {
    window.close();
  });
})();
