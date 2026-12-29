(function () {
  try {
    var t = localStorage.getItem("p2-dutodesk-theme");
    document.documentElement.setAttribute("data-theme", t === "dark" ? "dark" : "light");
  } catch (e) {}
})();
