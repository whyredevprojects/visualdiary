// Sets the colour scheme class before first paint (no flash). Loaded
// synchronously from <head>; a file rather than inline so the CSP can stay
// script-src 'self'. The account page calls window.ddSetScheme(pref).
(() => {
  var root = document.documentElement;
  var mq = window.matchMedia("(prefers-color-scheme: dark)");
  var pref = null; // 'light' | 'dark' | null (= follow the system)
  try {
    pref = localStorage.getItem("dd-scheme");
  } catch (_e) {}
  function apply() {
    var dark = pref === "dark" || (pref !== "light" && mq.matches);
    root.classList.toggle("wa-dark", dark);
    root.classList.toggle("wa-light", !dark);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#17140f" : "#f6f1e7");
  }
  apply();
  mq.addEventListener("change", apply);
  window.ddSetScheme = (p) => {
    pref = p === "light" || p === "dark" ? p : null;
    try {
      if (pref) localStorage.setItem("dd-scheme", pref);
      else localStorage.removeItem("dd-scheme");
    } catch (_e) {}
    apply();
  };
  window.ddGetScheme = () => pref;
})();
