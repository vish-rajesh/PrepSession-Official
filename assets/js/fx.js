/**
 * Small motion touches for app pages (anime.js): numbers marked [data-countup]
 * count up once, like a 2004 desktop booting. Whole numbers only; skipped for
 * reduced motion or if anime.js isn't loaded.
 */
(function () {
  "use strict";
  const A = window.anime;
  if (!A || !A.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelectorAll("[data-countup]").forEach((el, i) => {
    const target = parseInt(el.textContent, 10);
    if (!Number.isFinite(target) || String(target) !== el.textContent.trim() || target < 2) return;
    const o = { v: 0 };
    el.textContent = "0";
    A.animate(o, {
      v: target, duration: Math.min(1400, 500 + target * 6), delay: 150 + i * 90, ease: "outExpo",
      onUpdate: () => (el.textContent = String(Math.round(o.v))),
    });
  });
})();
