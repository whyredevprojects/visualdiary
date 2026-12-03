// Runs synchronously from <head>, before first paint; a file rather than
// inline so the CSP can stay script-src 'self'.
//
// 1. Colour scheme: sets wa-light / wa-dark from the saved choice
//    (localStorage "dd-scheme": "light" | "dark", absent = follow the
//    system). The Appearance controls call window.ddSetScheme(pref).
// 2. The drawer opens once per browser session (design.md §4.5): on the
//    first home-page view of the session, <html> gets dd-drawer-opening and
//    the CSS slides the tray out. Never on later views or back-navigation,
//    never with reduced motion.
(() => {
  var root = document.documentElement;
  var mq = window.matchMedia("(prefers-color-scheme: dark)");
  var pref = null;
  try {
    pref = localStorage.getItem("dd-scheme");
  } catch (_e) {}
  if (pref !== "light" && pref !== "dark") pref = null;
  var listeners = [];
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
    listeners.forEach((fn) => {
      fn(pref || "system");
    });
  };
  window.ddGetScheme = () => pref || "system";
  window.ddOnScheme = (fn) => {
    listeners.push(fn);
    return () => {
      listeners = listeners.filter((f) => f !== fn);
    };
  };

  if (location.pathname === "/" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    try {
      if (!sessionStorage.getItem("dd-drawer-opened")) {
        sessionStorage.setItem("dd-drawer-opened", "1");
        root.classList.add("dd-drawer-opening");
      }
    } catch (_e) {}
  }
})();
