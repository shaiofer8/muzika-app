// MZ-301: reveals the local print button. No network, no storage, no tracking.
(function () {
  var b = document.getElementById("printBtn");
  if (!b) return;
  b.hidden = false;
  b.addEventListener("click", function () { window.print(); });
})();
