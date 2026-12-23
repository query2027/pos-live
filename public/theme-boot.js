(function () {
  try {
    var root = document.documentElement;
    var pref = "auto";
    try {
      var saved = JSON.parse(localStorage.getItem("pos.display") || "{}");
      if (saved && (saved.theme === "light" || saved.theme === "dark")) pref = saved.theme;
    } catch (e) {}

    var dark = pref === "dark" || (pref === "auto" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);

    if (pref !== "auto") root.setAttribute("data-theme", pref);

    var scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute("content", pref === "auto" ? "light dark" : pref);

    var bg = dark ? "#0d0d0d" : "#f2f2f2";
    var tags = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < tags.length; i++) {
      if (i > 0) {
        tags[i].parentNode.removeChild(tags[i]);
        continue;
      }
      tags[i].removeAttribute("media");
      tags[i].setAttribute("content", bg);
    }
  } catch (e) {}
})();
