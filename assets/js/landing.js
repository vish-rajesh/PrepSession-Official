/**
 * Landing pages (home, about, study, guestbook): the motion layer, drawn over
 * the photo backgrounds.
 *
 *   Hero waves     : Vanta WAVES (three.js r134), self-hosted and loaded after
 *                    the page is idle; paused off screen and in hidden tabs,
 *                    30 fps unless you're moving the mouse. Without WebGL or
 *                    with reduced motion a still gradient stands in.
 *   Idea network   : the "connecting points" background on the other photo
 *                    sections: a calm, fixed mesh on a 2D canvas; the cursor
 *                    parts it and lights nearby threads brass.
 *   anime.js       : boot line, headline letters, desktop icons, scroll
 *                    reveals and the guestbook hit counter.
 * Everything respects prefers-reduced-motion (and the Accessibility tool).
 */
(function () {
  "use strict";
  const root = document.documentElement;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches || root.classList.contains("a11y-reduce-motion");
  const A = window.anime || null;
  const motion = !!(!reduce && A && A.animate);
  if (motion) root.classList.add("anim-ready");
  else root.classList.remove("js-anim");

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  // ---------------------------------------------------------------------------
  // Idea network (home hero)
  //
  // A calm, fixed mesh: nodes sit on a jittered triangular grid and drift
  // gently around their home spots, and the links are worked out once, so
  // nothing pops in or out or jumps across the screen. The cursor parts the
  // mesh softly and lights the nearby threads brass, like a reading lamp.
  // Per frame it only walks a fixed list of edges (no all-pairs search).
  // ---------------------------------------------------------------------------
  function ideaNet(canvas) {
    const zone = canvas.parentElement;
    const ctx = canvas.getContext("2d");
    const R = 170;                           // cursor reach (CSS px)
    let w = 0, h = 0, dpr = 1, nodes = [], edges = [];
    let target = null, mx = -1e4, my = -1e4, lit = 0, lastMove = 0;
    let running = false, raf = 0, last = 0;

    function build() {
      dpr = Math.min(1.75, window.devicePixelRatio || 1);
      w = zone.clientWidth; h = zone.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cell = Math.max(96, Math.min(150, Math.sqrt((w * h) / 64)));
      const rowH = cell * 0.866;
      nodes = [];
      for (let r = -1; r * rowH < h + rowH; r++) {
        for (let c = -1; c * cell < w + cell; c++) {
          const hx = c * cell + (r & 1 ? cell / 2 : 0) + (Math.random() - 0.5) * cell * 0.5;
          const hy = r * rowH + (Math.random() - 0.5) * rowH * 0.5;
          nodes.push({ hx, hy, x: hx, y: hy, a: 5 + Math.random() * 9, s1: 0.00018 + Math.random() * 0.00022, s2: 0.00015 + Math.random() * 0.0002, p1: Math.random() * 6.28, p2: Math.random() * 6.28, z: 0.55 + Math.random() * 0.45, glow: 0 });
        }
      }
      // Link each node to its near neighbours (by home position) once.
      edges = [];
      const max2 = (cell * 1.22) ** 2;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const dx = nodes[i].hx - nodes[j].hx, dy = nodes[i].hy - nodes[j].hy;
          if (dx * dx + dy * dy < max2) edges.push(i, j);
        }
      }
      draw(performance.now(), true);
    }
    // Optionally quieter behind a headline on the left (data-fade="left").
    const fadeLeft = canvas.dataset.fade === "left";
    const fade = (x) => (fadeLeft ? 0.3 + 0.7 * Math.min(1, Math.max(0, (x / w - 0.1) / 0.5)) : 0.85);

    function step(t) {
      if (target) { mx += (target.x - mx) * 0.16; my += (target.y - my) * 0.16; lit = Math.min(1, lit + 0.08); }
      else lit = Math.max(0, lit - 0.04);
      for (const n of nodes) {
        let x = n.hx + Math.sin(t * n.s1 + n.p1) * n.a;
        let y = n.hy + Math.cos(t * n.s2 + n.p2) * n.a;
        let g = 0;
        if (lit > 0) {
          const dx = x - mx, dy = y - my, d = Math.hypot(dx, dy);
          if (d < R && d > 0.01) {
            const k = 1 - d / R;
            const push = k * k * 28 * lit;
            x += (dx / d) * push; y += (dy / d) * push;
            g = k * lit;
          }
        }
        n.x = x; n.y = y;
        n.glow += (g - n.glow) * 0.2;
      }
    }
    function draw(t, still) {
      if (!still) step(t);
      ctx.clearRect(0, 0, w, h);
      ctx.lineWidth = 1;
      // Four alpha levels for the plain threads + one brass level for lit ones: five stroke() calls in total.
      const plain = [[], [], [], []], warm = [];
      for (let i = 0; i < edges.length; i += 2) {
        const a = nodes[edges[i]], b = nodes[edges[i + 1]];
        const g = Math.max(a.glow, b.glow);
        if (g > 0.18) { warm.push(a, b); continue; }
        const k = Math.min(3, Math.floor(((a.z + b.z) / 2) * fade((a.x + b.x) / 2) * 4));
        plain[k].push(a, b);
      }
      const line = (list) => { ctx.beginPath(); for (let i = 0; i < list.length; i += 2) { ctx.moveTo(list[i].x, list[i].y); ctx.lineTo(list[i + 1].x, list[i + 1].y); } ctx.stroke(); };
      plain.forEach((list, k) => { if (list.length) { ctx.strokeStyle = `rgba(214, 204, 166, ${0.05 + k * 0.045})`; line(list); } });
      if (warm.length) { ctx.strokeStyle = "rgba(233, 196, 106, 0.5)"; line(warm); }
      for (const n of nodes) {
        const f = fade(n.x);
        ctx.fillStyle = n.glow > 0.18 ? `rgba(246, 226, 160, ${0.55 + n.glow * 0.45})` : `rgba(239, 232, 208, ${(0.25 + 0.45 * n.z) * f})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, 1.3 * n.z + n.glow * 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    function loop(t) {
      raf = requestAnimationFrame(loop);
      const active = t - lastMove < 1200 || lit > 0;
      if (t - last < (active ? 15 : 33)) return; // 60 fps while you interact, 30 fps otherwise
      last = t;
      draw(t);
    }
    const start = () => { if (!running && !reduce) { running = true; raf = requestAnimationFrame(loop); } };
    const stop = () => { running = false; cancelAnimationFrame(raf); };

    build();
    let rt;
    window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(build, 200); });
    zone.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = canvas.getBoundingClientRect();
      if (!target) { mx = e.clientX - r.left; my = e.clientY - r.top; }
      target = { x: e.clientX - r.left, y: e.clientY - r.top };
      lastMove = performance.now();
    });
    zone.addEventListener("pointerleave", () => (target = null));
    let visible = true;
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(([e]) => { visible = e.isIntersecting; visible && !document.hidden ? start() : stop(); }).observe(zone);
    } else start();
    document.addEventListener("visibilitychange", () => (document.hidden ? stop() : visible && start()));
  }

  // ---------------------------------------------------------------------------
  // Hero waves (Vanta WAVES)
  // ---------------------------------------------------------------------------
  function heroWaves(host) {
    const gl = (() => { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch (_) { return false; } })();
    if (reduce || !gl) return; // the photo alone stays
    const VENDOR = "assets/vendor/vanta-0.5.24/";
    const load = (src) => new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = VENDOR + src;
      el.onload = resolve;
      el.onerror = reject;
      document.head.appendChild(el);
    });
    let fx = null, running = false, visible = true, lastMove = 0;
    const start = async () => {
      if (fx) return;
      try {
        if (!window.THREE) await load("three.r134.min.js");
        if (!window.VANTA || !window.VANTA.WAVES) await load("vanta.waves.min.js");
      } catch (_) { return; }
      const dpr = window.devicePixelRatio || 1;
      fx = window.VANTA.WAVES({
        el: host, THREE: window.THREE,
        mouseControls: true, touchControls: true, gyroControls: false,
        minHeight: 200, minWidth: 200,
        // Vanta renders at devicePixelRatio / scale: cap the render resolution at 1.25x for speed.
        scale: Math.max(1, dpr / 1.25), scaleMobile: Math.max(1, dpr / 1.25),
        color: 0x1d4a40, shininess: 34, waveHeight: 14, waveSpeed: 0.55, zoom: 0.92,
      });
      requestAnimationFrame(() => host.classList.add("is-on")); // fade in over the photo
      // 30 fps while idle, full rate while the mouse is moving over the hero.
      const loop = fx.animationLoop;
      let last = 0;
      fx.animationLoop = function () {
        const now = performance.now();
        if (now - lastMove > 1500 && now - last < 32) { fx.req = requestAnimationFrame(fx.animationLoop); return; }
        last = now;
        return loop.call(fx);
      };
      cancelAnimationFrame(fx.req);
      running = false;
      sync();
    };
    const pause = () => { if (fx && running) { cancelAnimationFrame(fx.req); running = false; } };
    const resume = () => { if (fx && !running) { running = true; fx.prevNow = 0; fx.animationLoop(); } };
    const sync = () => (visible && !document.hidden ? resume() : pause());
    host.closest("section").addEventListener("pointermove", () => (lastMove = performance.now()), { passive: true });
    if ("IntersectionObserver" in window) new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); }).observe(host);
    document.addEventListener("visibilitychange", sync);
    // After the page is up, so the hero text paints first.
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 300));
    if (document.readyState === "complete") idle(start, { timeout: 2000 });
    else window.addEventListener("load", () => idle(start, { timeout: 2000 }), { once: true });
  }

  // ---------------------------------------------------------------------------
  // anime.js: boot line, headline, desktop icons, reveals, hit counter
  // ---------------------------------------------------------------------------
  function bootLines() {
    $$(".boot-text").forEach((el) => {
      if (!motion) return;
      const full = el.textContent;
      el.textContent = "";
      el.classList.add("typing");
      const o = { n: 0 };
      A.animate(o, { n: full.length, duration: full.length * 38, ease: "linear", delay: 200, onUpdate: () => (el.textContent = full.slice(0, Math.round(o.n))) });
    });
  }

  function heroTitle() {
    const h = $(".hero-title");
    if (!h || !motion) return;
    const text = h.textContent;
    h.setAttribute("aria-label", text);
    h.textContent = "";
    h.classList.add("split");
    // Letters animate individually but stay grouped by word, so lines never break mid-word.
    const chars = [];
    text.split(/(\s+)/).forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) { h.appendChild(document.createTextNode(" ")); return; }
      const word = document.createElement("span");
      word.className = "word";
      word.setAttribute("aria-hidden", "true");
      Array.from(part).forEach((c) => {
        const s = document.createElement("span");
        s.className = "ch";
        s.textContent = c;
        word.appendChild(s);
        chars.push(s);
      });
      h.appendChild(word);
    });
    A.animate(chars, { opacity: [0, 1], translateY: [10, 0], delay: A.stagger(24, { start: 650 }), duration: 380, ease: "outQuad" });
  }

  function deskIcons() {
    const icons = $$(".desk-icon");
    if (icons.length && motion) A.animate(icons, { opacity: [0, 1], translateY: [8, 0], delay: A.stagger(110, { start: 300 }), duration: 450, ease: "outQuad" });
  }

  function reveals() {
    const items = $$("[data-reveal]");
    if (!items.length) return;
    if (!motion || !("IntersectionObserver" in window)) { items.forEach((el) => (el.style.opacity = 1)); return; }
    const io = new IntersectionObserver((entries) => {
      const shown = entries.filter((e) => e.isIntersecting).map((e) => e.target);
      if (!shown.length) return;
      shown.forEach((el) => io.unobserve(el));
      A.animate(shown, { opacity: [0, 1], translateY: [18, 0], delay: A.stagger(80), duration: 550, ease: "outCubic" });
    }, { threshold: 0.12 });
    items.forEach((el) => io.observe(el));
  }

  function hitCounter() {
    const el = $(".hits[data-count]");
    if (!el) return;
    const target = Math.min(999999, parseInt(el.dataset.count, 10) || 0);
    const pad = (n) => String(n).padStart(6, "0");
    if (!motion || !("IntersectionObserver" in window)) { el.textContent = pad(target); return; }
    el.textContent = pad(0);
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const o = { v: 0 };
      A.animate(o, { v: target, duration: 1400, ease: "outExpo", onUpdate: () => (el.textContent = pad(Math.round(o.v))) });
    });
    io.observe(el);
  }

  $$(".idea-net").forEach(ideaNet);
  $$(".waves-bg").forEach(heroWaves);
  bootLines();
  heroTitle();
  deskIcons();
  reveals();
  hitCounter();
})();
