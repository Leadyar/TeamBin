// Applies the saved theme and language direction before the first paint, so a
// Persian or dark-mode window never flashes the default light, left-to-right
// layout. Kept as a file (not inline) because the app's Content-Security-Policy
// allows scripts from 'self' only. Keys match src/lib/i18n and src/app.
(function () {
  try {
    var root = document.documentElement;
    var saved = localStorage.getItem("teambin.theme");
    var theme =
      saved === "dark" || saved === "light"
        ? saved
        : window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    root.dataset.theme = theme;
    if (theme === "dark") root.classList.add("dark");
    var lang = localStorage.getItem("teambin.locale") === "fa" ? "fa" : "en";
    root.lang = lang;
    root.dir = lang === "fa" ? "rtl" : "ltr";
  } catch (e) {
    // Storage unavailable: keep the defaults.
  }
})();
