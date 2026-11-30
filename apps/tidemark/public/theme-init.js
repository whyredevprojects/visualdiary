// Sets the colour scheme class before first paint (no flash). Loaded
// synchronously from <head>; a file rather than inline so the CSP can stay
// script-src 'self'. Settings calls window.tidemarkSetScheme(pref).
(() => {
  var root = document.documentElement;
  var mq = window.matchMedia("(prefers-color-scheme: dark)");
  var pref = null; // 'light' | 'dark' | null (= follow the system)
  try {
    pref = localStorage.getItem("tm-scheme");
  } catch (_e) {}
  function apply() {
    var dark = pref === "dark" || (pref !== "light" && mq.matches);
    root.classList.toggle("wa-dark", dark);
    root.classList.toggle("wa-light", !dark);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0d2729" : "#eef3ef");
  }
  apply();
  mq.addEventListener("change", apply);
  window.tidemarkSetScheme = (p) => {
    pref = p === "light" || p === "dark" ? p : null;
    try {
      if (pref) localStorage.setItem("tm-scheme", pref);
      else localStorage.removeItem("tm-scheme");
    } catch (_e) {}
    apply();
  };
  window.tidemarkGetScheme = () => pref;
})();
