(function () {
  var status = document.getElementById("seal-status");
  document.getElementById("btn-approve").addEventListener("click", function () {
    status.textContent = "Mirror Seal armed. Return to the main window to run Cloudflare deploy.";
  });
  document.getElementById("btn-cancel").addEventListener("click", function () {
    window.close();
  });
})();
