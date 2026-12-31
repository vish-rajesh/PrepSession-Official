/**
 * draw.js: the paint program behind the Scratchpad tool and Sketch It.
 *
 *   PSDraw.create(host, { width, height, paper, storageKey, compact, onChange })
 *     → { el, isEmpty, toDataURL, getData, load, clear, undo, redo, setTool, destroy }
 *
 * Fourteen Paint-style tools (pen with pressure, pencil, marker, highlighter,
 * calligraphy nib, spray, eraser, line, arrow, rectangle, ellipse, text, fill
 * bucket, eyedropper), size + opacity, a 16-colour palette with custom and
 * recent colours, and blank / ruled / graph / dot paper.
 *
 * Speed: a drawing is a list of ops in a fixed logical space. Finished ops are
 * painted once onto the ink canvas; only the stroke in progress is drawn, once
 * per animation frame, on a live layer. History is replayed only on undo, redo
 * and resize (never per frame), so long sketches stay smooth.
 */
(function () {
  "use strict";
  const { el, icon } = window.PS;

  const TOOLS = [
    ["pen", "Pen", "b"], ["pencil", "Pencil", "p"], ["marker", "Marker", "m"], ["highlighter", "Highlighter", "h"],
    ["calligraphy", "Calligraphy nib", "c"], ["spray", "Spray can", "s"], ["eraser", "Eraser", "e"], ["line", "Line", "l"],
    ["arrow", "Arrow", "a"], ["rect", "Rectangle", "r"], ["ellipse", "Ellipse", "o"], ["text", "Text", "t"],
    ["fill", "Fill bucket", "g"], ["eyedropper", "Pick a colour", "i"],
  ];
  const SHAPES = new Set(["line", "arrow", "rect", "ellipse"]);
  const VARIABLE = new Set(["pen", "calligraphy"]);      // drawn segment by segment
  const CONSTANT = new Set(["pencil", "marker", "highlighter"]); // whole path per frame
  const PALETTE = [
    ["#1b2a25", "Ink"], ["#5c5a52", "Graphite"], ["#9a958a", "Grey"], ["#fdf9ec", "Paper"],
    ["#7d2a22", "Oxblood"], ["#c2413b", "Red pen"], ["#e08a3c", "Orange"], ["#f2df6b", "Highlighter"],
    ["#12302b", "Library green"], ["#5f9c58", "Green"], ["#1d4a80", "Navy"], ["#2f6db5", "Blue pen"],
    ["#6a4c93", "Violet"], ["#c76b98", "Pink"], ["#7a5a30", "Brown"], ["#c9a227", "Brass"],
  ];
  const DEFAULTS = {
    pen: [4, 1], pencil: [3, 0.9], marker: [10, 0.9], highlighter: [22, 0.35], calligraphy: [10, 1], spray: [18, 1],
    eraser: [24, 1], line: [4, 1], arrow: [4, 1], rect: [3, 1], ellipse: [3, 1], text: [22, 1], fill: [1, 1], eyedropper: [1, 1],
  };
  const FONTS = { sans: '600 {s}px Poppins, system-ui, sans-serif', hand: '{s}px "Comic Sans MS", "Chalkboard SE", "Comic Neue", cursive', pixel: '{s}px "Xanh Mono", "Courier New", monospace', serif: '{s}px Georgia, "Times New Roman", serif' };
  const PAPER_BG = "#fffdf6";
  const R1 = (n) => Math.round(n * 10) / 10;

  function create(host, opts = {}) {
    const W = opts.width || 1000, H = opts.height || 625;
    const storageKey = opts.storageKey || null;
    const prefs = load(storageKey && storageKey + "_prefs") || {};
    const st = {
      tool: "pen", color: prefs.color || "#1b2a25", hl: prefs.hl || "#f2df6b",
      sizes: { ...Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, v[0]])), ...(prefs.sizes || {}) },
      alphas: { ...Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, v[1]])), ...(prefs.alphas || {}) },
      recent: prefs.recent || [], paper: opts.paper || prefs.paper || "blank", shapeFill: prefs.shapeFill || 0, font: prefs.font || "sans",
    };
    let ops = [], redo = [], scale = 1, active = null, raf = 0, penSeen = false, sprayTimer = 0, textBox = null;
    let lastTool = "pen";

    // ---- DOM -------------------------------------------------------------
    const ink = el("canvas", { class: "draw-ink", "aria-hidden": "true" });
    const live = el("canvas", { class: "draw-live", "aria-hidden": "true" });
    const cursor = el("div", { class: "draw-cursor", "aria-hidden": "true" });
    const stage = el("div", { class: "draw-stage", tabindex: "0", role: "img", "aria-label": "Drawing area. Use the tool palette to draw; Ctrl+Z undoes." }, ink, live, cursor);
    const gi = ink.getContext("2d");
    const gl = live.getContext("2d");
    stage.style.aspectRatio = `${W} / ${H}`;

    const toolBtns = {};
    const tools = el("div", { class: "draw-tools", role: "toolbar", "aria-label": "Drawing tools" },
      TOOLS.map(([id, label, key], i) => (toolBtns[id] = el("button", {
        type: "button", class: "draw-tool", title: `${label} (${key.toUpperCase()})`, "aria-label": label, "aria-pressed": "false",
        style: { "--i": i }, onclick: () => setTool(id),
      }, el("span", { class: "draw-sprite" })))));

    const sizeIn = el("input", { type: "range", min: "1", max: "60", step: "1", "aria-label": "Brush size" });
    const sizeVal = el("span", { class: "draw-val" });
    const alphaIn = el("input", { type: "range", min: "10", max: "100", step: "5", "aria-label": "Opacity" });
    const alphaVal = el("span", { class: "draw-val" });
    const paperSel = el("select", { class: "draw-select", "aria-label": "Paper" },
      [["blank", "Blank paper"], ["ruled", "Ruled"], ["graph", "Graph"], ["dots", "Dot grid"]].map(([v, t]) => el("option", { value: v }, t)));
    const fillSel = el("select", { class: "draw-select ctx-shape", "aria-label": "Shape fill" },
      [["0", "Outline"], ["1", "Tinted"], ["2", "Solid"]].map(([v, t]) => el("option", { value: v }, t)));
    const fontSel = el("select", { class: "draw-select ctx-text", "aria-label": "Font" },
      [["sans", "Sans"], ["hand", "Handwriting"], ["pixel", "Typewriter"], ["serif", "Serif"]].map(([v, t]) => el("option", { value: v }, t)));
    const undoBtn = el("button", { type: "button", class: "draw-btn", title: "Undo (Ctrl+Z)", "aria-label": "Undo", onclick: () => undo() }, icon("arrow-undo-outline"));
    const redoBtn = el("button", { type: "button", class: "draw-btn", title: "Redo (Ctrl+Shift+Z)", "aria-label": "Redo", onclick: () => redoOp() }, icon("arrow-redo-outline"));
    const clearBtn = el("button", { type: "button", class: "draw-btn", title: "Clear page", "aria-label": "Clear page", onclick: () => clear() }, icon("trash-outline"));
    const saveBtn = el("button", { type: "button", class: "draw-btn", title: "Save as PNG", "aria-label": "Save as PNG", onclick: () => download() }, icon("download-outline"));
    const bar = el("div", { class: "draw-bar" },
      undoBtn, redoBtn, el("span", { class: "draw-sep" }),
      el("label", { class: "draw-range" }, el("span", null, "Size"), sizeIn, sizeVal),
      el("label", { class: "draw-range" }, el("span", null, "Opacity"), alphaIn, alphaVal),
      el("span", { class: "draw-ctx" }, fillSel, fontSel), el("span", { class: "grow" }), paperSel, clearBtn, saveBtn);

    const current = el("span", { class: "draw-current", title: "Current colour" });
    const custom = el("input", { type: "color", class: "draw-custom", title: "Custom colour", "aria-label": "Custom colour" });
    const recentBox = el("span", { class: "draw-recent" });
    const swatch = (c, name) => el("button", { type: "button", class: "draw-swatch", title: name || c, "aria-label": `${name || c} colour`, style: { "--c": c }, onclick: () => setColor(c) });
    const colors = el("div", { class: "draw-colors" }, current, el("span", { class: "draw-palette" }, PALETTE.map(([c, n]) => swatch(c, n))), custom, recentBox);

    const root = el("div", { class: "draw-app" + (opts.compact ? " compact" : "") }, bar, el("div", { class: "draw-main" }, tools, stage), colors);
    host.appendChild(root);

    // ---- State + UI sync ---------------------------------------------------
    const colorFor = (t) => (t === "highlighter" ? st.hl : st.color);
    function savePrefs() {
      if (!storageKey) return;
      save(storageKey + "_prefs", { color: st.color, hl: st.hl, sizes: st.sizes, alphas: st.alphas, recent: st.recent, paper: st.paper, shapeFill: st.shapeFill, font: st.font });
    }
    function syncUi() {
      Object.entries(toolBtns).forEach(([id, b]) => { b.classList.toggle("on", id === st.tool); b.setAttribute("aria-pressed", String(id === st.tool)); });
      const sized = !["fill", "eyedropper"].includes(st.tool);
      sizeIn.value = st.sizes[st.tool];
      sizeVal.textContent = st.sizes[st.tool];
      alphaIn.value = Math.round(st.alphas[st.tool] * 100);
      alphaVal.textContent = alphaIn.value + "%";
      sizeIn.disabled = !sized;
      alphaIn.disabled = st.tool === "eraser" || st.tool === "eyedropper";
      root.dataset.tool = st.tool;
      fillSel.value = String(st.shapeFill);
      fontSel.value = st.font;
      paperSel.value = st.paper;
      current.style.setProperty("--c", colorFor(st.tool));
      custom.value = /^#[0-9a-f]{6}$/i.test(colorFor(st.tool)) ? colorFor(st.tool) : "#1b2a25";
      root.querySelectorAll(".draw-swatch").forEach((s) => s.classList.toggle("on", s.style.getPropertyValue("--c") === colorFor(st.tool)));
      PS.fill(recentBox, st.recent.map((c) => swatch(c)));
      undoBtn.disabled = !ops.length;
      redoBtn.disabled = !redo.length;
      stage.dataset.paper = st.paper;
      updateCursorSize();
    }
    function setTool(id) {
      if (textBox) commitText();
      if (id !== "eyedropper") lastTool = id;
      st.tool = id;
      syncUi();
    }
    function setColor(c) {
      if (st.tool === "highlighter") st.hl = c; else st.color = c;
      if (!PALETTE.some(([p]) => p === c)) st.recent = [c, ...st.recent.filter((x) => x !== c)].slice(0, 6);
      if (st.tool === "eraser" || st.tool === "eyedropper") st.tool = lastTool === "eraser" ? "pen" : lastTool;
      savePrefs();
      syncUi();
    }
    sizeIn.addEventListener("input", () => { st.sizes[st.tool] = +sizeIn.value; sizeVal.textContent = sizeIn.value; updateCursorSize(); });
    sizeIn.addEventListener("change", savePrefs);
    alphaIn.addEventListener("input", () => { st.alphas[st.tool] = +alphaIn.value / 100; alphaVal.textContent = alphaIn.value + "%"; });
    alphaIn.addEventListener("change", savePrefs);
    paperSel.addEventListener("change", () => { st.paper = paperSel.value; stage.dataset.paper = st.paper; savePrefs(); changed(); });
    fillSel.addEventListener("change", () => { st.shapeFill = +fillSel.value; savePrefs(); });
    fontSel.addEventListener("change", () => { st.font = fontSel.value; savePrefs(); if (textBox) styleTextBox(); });
    custom.addEventListener("change", () => setColor(custom.value));

    // ---- Canvas sizing ------------------------------------------------------
    function resize(force) {
      const cssW = stage.clientWidth;
      if (!cssW) return;
      const next = Math.min(2.5, Math.max(1, (window.devicePixelRatio || 1) * cssW / W));
      stage.style.setProperty("--u", (cssW / W).toFixed(4) + "px");
      if (!force && Math.abs(next - scale) / scale < 0.12 && ink.width) return;
      scale = next;
      [ink, live].forEach((c) => { c.width = Math.round(W * scale); c.height = Math.round(H * scale); });
      redraw();
    }
    let rt = 0;
    const ro = window.ResizeObserver ? new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => resize(false), 120); }) : null;
    ro && ro.observe(stage);

    // ---- Rendering ----------------------------------------------------------
    const prep = (g) => { g.setTransform(scale, 0, 0, scale, 0, 0); g.lineCap = "round"; g.lineJoin = "round"; };
    function redraw() {
      gi.setTransform(1, 0, 0, 1, 0, 0);
      gi.clearRect(0, 0, ink.width, ink.height);
      let from = 0;
      for (let i = ops.length - 1; i >= 0; i--) if (ops[i].t === "clear") { from = i + 1; break; }
      for (let i = from; i < ops.length; i++) commit(ops[i]);
      clearLive();
      syncUi();
    }
    function clearLive() {
      gl.setTransform(1, 0, 0, 1, 0, 0);
      gl.clearRect(0, 0, live.width, live.height);
      live.style.opacity = "";
    }
    /** Paint a finished op onto the ink canvas. Translucent ops go through the live layer so overlaps don't darken. */
    function commit(op) {
      if (op.t === "fill") { floodFill(op); return; }
      if (op.t === "clear") { gi.setTransform(1, 0, 0, 1, 0, 0); gi.clearRect(0, 0, ink.width, ink.height); return; }
      const layered = op.o < 1 || op.t === "highlighter";
      if (!layered) { prep(gi); gi.globalAlpha = 1; gi.globalCompositeOperation = op.t === "eraser" ? "destination-out" : "source-over"; paint(gi, op); gi.globalCompositeOperation = "source-over"; return; }
      clearLive();
      prep(gl);
      paint(gl, op);
      gi.setTransform(1, 0, 0, 1, 0, 0);
      gi.globalAlpha = op.o;
      gi.globalCompositeOperation = op.t === "highlighter" ? "multiply" : "source-over";
      gi.drawImage(live, 0, 0);
      gi.globalAlpha = 1;
      gi.globalCompositeOperation = "source-over";
      clearLive();
    }
    function paint(g, op) {
      g.strokeStyle = g.fillStyle = op.c || "#000";
      switch (op.t) {
        case "pen": case "eraser": for (let i = 0; i < op.p.length; i++) segment(g, op.p, i); segment(g, op.p, -1); break;
        case "calligraphy": for (let i = 1; i < op.p.length; i++) nib(g, op.p, i, op.s); break;
        case "pencil": pencil(g, op); break;
        case "marker": g.lineWidth = op.s; path(g, op.p); g.stroke(); break;
        case "highlighter": g.lineWidth = op.s; g.lineCap = "butt"; path(g, op.p); g.stroke(); g.lineCap = "round"; break;
        case "spray": { const d = Math.max(1, op.s / 9); for (let i = 0; i < op.d.length; i += 2) g.fillRect(op.d[i], op.d[i + 1], d, d); break; }
        case "line": case "arrow": case "rect": case "ellipse": shape(g, op); break;
        case "text": text(g, op); break;
      }
    }
    /** Smoothed variable-width stroke: one quadratic segment per point (i = -1 closes the tail). */
    function segment(g, p, i) {
      const n = p.length;
      if (!n) return;
      if (i === -1) {
        if (n < 2) return;
        const a = p[n - 2], b = p[n - 1];
        g.lineWidth = b[2];
        g.beginPath(); g.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); g.lineTo(b[0], b[1]); g.stroke();
        return;
      }
      const c = p[i];
      if (i === 0) { g.beginPath(); g.arc(c[0], c[1], c[2] / 2, 0, Math.PI * 2); g.fill(); return; }
      const b = p[i - 1];
      g.lineWidth = (b[2] + c[2]) / 2;
      g.beginPath();
      if (i === 1) { g.moveTo(b[0], b[1]); g.lineTo((b[0] + c[0]) / 2, (b[1] + c[1]) / 2); }
      else { const a = p[i - 2]; g.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); g.quadraticCurveTo(b[0], b[1], (b[0] + c[0]) / 2, (b[1] + c[1]) / 2); }
      g.stroke();
    }
    function path(g, p) {
      g.beginPath();
      if (!p.length) return;
      g.moveTo(p[0][0], p[0][1]);
      if (p.length === 1) { g.lineTo(p[0][0] + 0.01, p[0][1]); return; }
      for (let i = 1; i < p.length - 1; i++) g.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
      g.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
    }
    /** A flat 45° nib: thick on down-strokes, hairline across. */
    function nib(g, p, i, s) {
      const a = p[i - 1], b = p[i], nx = s * 0.36, ny = -s * 0.36;
      g.beginPath();
      g.moveTo(a[0] + nx, a[1] + ny); g.lineTo(b[0] + nx, b[1] + ny); g.lineTo(b[0] - nx, b[1] - ny); g.lineTo(a[0] - nx, a[1] - ny);
      g.closePath(); g.fill();
    }
    /** Graphite: two light, slightly offset passes give a grainy edge. Offsets are seeded so replays match. */
    function pencil(g, op) {
      const p = op.p;
      g.lineWidth = Math.max(1, op.s * 0.7);
      const base = g.globalAlpha;
      [[0.55, 0.35], [0.45, -0.3]].forEach(([alpha, off], k) => {
        g.globalAlpha = base * alpha;
        const q = p.map((pt, i) => [pt[0] + off * op.s * jitter(op.seed + k * 977 + i), pt[1] + off * op.s * jitter(op.seed + k * 131 + i * 7)]);
        path(g, q);
        g.stroke();
      });
      g.globalAlpha = base;
    }
    function jitter(n) { const x = Math.sin(n * 12.9898) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; }
    function shape(g, op) {
      const [x1, y1, x2, y2] = op.r;
      g.lineWidth = op.s;
      if (op.t === "line" || op.t === "arrow") {
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
        if (op.t === "arrow") {
          const ang = Math.atan2(y2 - y1, x2 - x1), len = op.s * 3 + 10;
          g.beginPath();
          g.moveTo(x2 + Math.cos(ang) * op.s * 0.5, y2 + Math.sin(ang) * op.s * 0.5);
          g.lineTo(x2 - len * Math.cos(ang - 0.45), y2 - len * Math.sin(ang - 0.45));
          g.lineTo(x2 - len * Math.cos(ang + 0.45), y2 - len * Math.sin(ang + 0.45));
          g.closePath(); g.fill();
        }
        return;
      }
      g.beginPath();
      if (op.t === "rect") g.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      else g.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
      if (op.f) { const a = g.globalAlpha; g.globalAlpha = a * (op.f === 1 ? 0.22 : 1); g.fill(); g.globalAlpha = a; }
      if (op.f !== 2) g.stroke();
    }
    function text(g, op) {
      g.font = (FONTS[op.f] || FONTS.sans).replace("{s}", op.s);
      g.textBaseline = "top";
      String(op.text).split("\n").forEach((line, i) => g.fillText(line, op.x, op.y + i * op.s * 1.25));
    }

    // ---- Fill bucket (scanline flood fill on the ink bitmap) ------------------
    function floodFill(op) {
      const w = ink.width, h = ink.height;
      const sx = Math.floor(op.x * scale), sy = Math.floor(op.y * scale);
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) return;
      gi.setTransform(1, 0, 0, 1, 0, 0);
      const img = gi.getImageData(0, 0, w, h), d = img.data;
      const at = (sy * w + sx) * 4, tr = d[at], tg = d[at + 1], tb = d[at + 2], ta = d[at + 3];
      const tol = 48;
      const match = (i) => Math.abs(d[i + 3] - ta) <= tol && (ta < 16 || (Math.abs(d[i] - tr) <= tol && Math.abs(d[i + 1] - tg) <= tol && Math.abs(d[i + 2] - tb) <= tol));
      const mask = new Uint8Array(w * h);
      const stack = [sx, sy];
      while (stack.length) {
        const y = stack.pop(), x0 = stack.pop();
        let x = x0;
        while (x >= 0 && !mask[y * w + x] && match((y * w + x) * 4)) x--;
        x++;
        let up = false, down = false;
        while (x < w && !mask[y * w + x] && match((y * w + x) * 4)) {
          mask[y * w + x] = 1;
          if (y > 0) { const m = !mask[(y - 1) * w + x] && match(((y - 1) * w + x) * 4); if (m && !up) { stack.push(x, y - 1); up = true; } else if (!m) up = false; }
          if (y < h - 1) { const m = !mask[(y + 1) * w + x] && match(((y + 1) * w + x) * 4); if (m && !down) { stack.push(x, y + 1); down = true; } else if (!m) down = false; }
          x++;
        }
      }
      // Clear the region, then paint the colour *behind* the ink, one pixel wider, so anti-aliased edges don't leave a halo.
      const [r, g, b] = hexRgb(op.c), a = Math.round(255 * (op.o ?? 1));
      const fill = gi.createImageData(w, h), f = fill.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const k = y * w + x;
          const inside = mask[k];
          if (inside) d[k * 4 + 3] = 0;
          if (inside || (x > 0 && mask[k - 1]) || (x < w - 1 && mask[k + 1]) || (y > 0 && mask[k - w]) || (y < h - 1 && mask[k + w])) {
            f[k * 4] = r; f[k * 4 + 1] = g; f[k * 4 + 2] = b; f[k * 4 + 3] = a;
          }
        }
      }
      gi.putImageData(img, 0, 0);
      const tmp = document.createElement("canvas");
      tmp.width = w; tmp.height = h;
      tmp.getContext("2d").putImageData(fill, 0, 0);
      gi.globalCompositeOperation = "destination-over";
      gi.drawImage(tmp, 0, 0);
      gi.globalCompositeOperation = "source-over";
    }
    function hexRgb(hex) {
      const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
      const n = m ? parseInt(m[1], 16) : 0;
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function pick(x, y) {
      gi.setTransform(1, 0, 0, 1, 0, 0);
      const d = gi.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data;
      if (d[3] < 24) return PAPER_BG;
      return "#" + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, "0")).join("");
    }

    // ---- Input ----------------------------------------------------------------
    const pos = (e) => {
      const r = stage.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
    };
    function width(tool, e, prev, p) {
      const s = st.sizes[tool];
      if (tool !== "pen") return s;
      // Pen: pressure on a stylus, speed elsewhere (fast = thinner, like a real nib).
      if (e.pointerType === "pen" && e.pressure > 0) return Math.max(0.6, s * (0.35 + e.pressure * 1.1));
      if (!prev) return s;
      const v = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      const target = s * Math.max(0.55, Math.min(1.15, 1.2 - v * 0.03));
      return prev[2] + (target - prev[2]) * 0.35;
    }
    stage.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      if (e.pointerType === "pen") penSeen = true;
      else if (e.pointerType === "touch" && penSeen) return; // palm rejection once a stylus has been used
      const p = pos(e);
      if (textBox) { commitText(); return; }
      const t = st.tool;
      if (t === "text") { e.preventDefault(); openText(p); return; }
      if (t === "eyedropper") { setColor(pick(p[0], p[1])); return; }
      if (t === "fill") { push({ t: "fill", x: R1(p[0]), y: R1(p[1]), c: st.color, o: st.alphas.fill }); return; }
      e.preventDefault();
      stage.focus({ preventScroll: true });
      stage.setPointerCapture(e.pointerId);
      const base = { t, c: colorFor(t), s: st.sizes[t], o: t === "eraser" ? 1 : st.alphas[t] };
      if (SHAPES.has(t)) active = { ...base, r: [p[0], p[1], p[0], p[1]], f: t === "rect" || t === "ellipse" ? st.shapeFill : 0 };
      else if (t === "spray") { active = { ...base, d: [] }; sprayAt(p); sprayTimer = setInterval(() => active && sprayAt(active.at), 30); }
      else active = { ...base, p: [[R1(p[0]), R1(p[1]), width(t, e, null, p)]], seed: (Math.random() * 1e5) | 0, drawn: 0 };
      active.at = p;
      live.style.opacity = active.t === "eraser" ? "" : String(active.o);
      frame();
    });
    stage.addEventListener("pointermove", (e) => {
      moveCursor(e);
      if (!active) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of evs.length ? evs : [e]) {
        let p = pos(ev);
        if (SHAPES.has(active.t)) {
          const r = active.r;
          if (e.shiftKey) p = constrain(active.t, r[0], r[1], p);
          r[2] = p[0]; r[3] = p[1];
        } else if (active.t === "spray") {
          active.at = p;
        } else {
          const prev = active.p[active.p.length - 1];
          const sm = ev.pointerType === "pen" ? 1 : 0.7; // light smoothing for mouse + touch
          const q = [prev[0] + (p[0] - prev[0]) * sm, prev[1] + (p[1] - prev[1]) * sm];
          if (Math.hypot(q[0] - prev[0], q[1] - prev[1]) < 0.8) continue;
          active.p.push([R1(q[0]), R1(q[1]), R1(width(active.t, ev, prev, q))]);
        }
      }
      if (!raf) raf = requestAnimationFrame(frame);
    });
    const end = () => {
      if (!active) return;
      clearInterval(sprayTimer);
      cancelAnimationFrame(raf); raf = 0;
      const op = active;
      active = null;
      delete op.at; delete op.drawn;
      if (SHAPES.has(op.t)) { op.r = op.r.map(R1); if (Math.hypot(op.r[2] - op.r[0], op.r[3] - op.r[1]) < 3) { clearLive(); return; } }
      if (op.t === "spray" && !op.d.length) { clearLive(); return; }
      if (op.t === "eraser") { ops.push(op); redo = []; changed(); syncUi(); return; } // already applied to the ink
      push(op);
    };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);
    stage.addEventListener("pointerleave", () => cursor.classList.remove("show"));

    function constrain(t, x0, y0, p) {
      const dx = p[0] - x0, dy = p[1] - y0;
      if (t === "rect" || t === "ellipse") { const m = Math.max(Math.abs(dx), Math.abs(dy)); return [x0 + Math.sign(dx || 1) * m, y0 + Math.sign(dy || 1) * m]; }
      const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(dx, dy);
      return [x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len];
    }
    function sprayAt(p) {
      const r = st.sizes.spray * 1.6, n = Math.max(4, Math.round(st.sizes.spray * 0.7));
      for (let i = 0; i < n && active.d.length < 12000; i++) {
        const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r;
        active.d.push(R1(p[0] + Math.cos(a) * d), R1(p[1] + Math.sin(a) * d));
      }
      if (!raf) raf = requestAnimationFrame(frame);
    }
    /** Draw the stroke in progress (once per frame). */
    function frame() {
      raf = 0;
      const op = active;
      if (!op) return;
      if (op.t === "eraser") {
        prep(gi);
        gi.globalCompositeOperation = "destination-out";
        gi.fillStyle = gi.strokeStyle = "#000";
        for (let i = op.drawn; i < op.p.length; i++) segment(gi, op.p, i);
        op.drawn = op.p.length;
        gi.globalCompositeOperation = "source-over";
        return;
      }
      prep(gl);
      gl.strokeStyle = gl.fillStyle = op.c;
      if (VARIABLE.has(op.t)) {
        for (let i = op.drawn; i < op.p.length; i++) op.t === "pen" ? segment(gl, op.p, i) : i && nib(gl, op.p, i, op.s);
        op.drawn = op.p.length;
      } else if (op.t === "spray") {
        const d = Math.max(1, op.s / 9);
        for (let i = op.drawn || 0; i < op.d.length; i += 2) gl.fillRect(op.d[i], op.d[i + 1], d, d);
        op.drawn = op.d.length;
      } else {
        gl.setTransform(1, 0, 0, 1, 0, 0);
        gl.clearRect(0, 0, live.width, live.height);
        prep(gl);
        gl.strokeStyle = gl.fillStyle = op.c;
        if (CONSTANT.has(op.t)) paint(gl, op);
        else shape(gl, op);
      }
    }
    function push(op) {
      ops.push(op);
      redo = [];
      commit(op);
      clearLive();
      changed();
      syncUi();
    }

    // ---- Text ------------------------------------------------------------------
    function openText(p) {
      const box = el("textarea", { class: "draw-textbox", rows: "1", placeholder: "Type, then Enter", "aria-label": "Text to add" });
      textBox = { box, x: p[0], y: p[1] };
      styleTextBox();
      box.addEventListener("keydown", (e) => {
        e.stopPropagation(); // typing must not trigger page shortcuts
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commitText(); }
        if (e.key === "Escape") { e.preventDefault(); textBox = null; box.remove(); }
      });
      box.addEventListener("input", () => { box.style.height = "auto"; box.style.height = box.scrollHeight + "px"; });
      box.addEventListener("blur", () => setTimeout(() => textBox && textBox.box === box && commitText(), 0));
      stage.appendChild(box);
      box.focus({ preventScroll: true }); // synchronously, so fast typing never reaches the tool shortcuts
    }
    function styleTextBox() {
      const { box, x, y } = textBox;
      const u = stage.clientWidth / W;
      box.style.left = (x / W) * 100 + "%";
      box.style.top = (y / H) * 100 + "%";
      box.style.font = (FONTS[st.font] || FONTS.sans).replace("{s}", (st.sizes.text * u).toFixed(1));
      box.style.color = st.color;
    }
    function commitText() {
      if (!textBox) return;
      const { box, x, y } = textBox;
      textBox = null;
      const v = box.value.replace(/\s+$/, "").slice(0, 500);
      box.remove();
      if (v.trim()) push({ t: "text", x: R1(x), y: R1(y), c: st.color, s: st.sizes.text, o: st.alphas.text, f: st.font, text: v });
    }

    // ---- Cursor ring (shows the brush size) --------------------------------------
    let cx = 0, cy = 0, cpending = false;
    function updateCursorSize() {
      const sizeTools = ["pen", "pencil", "marker", "highlighter", "calligraphy", "spray", "eraser"];
      const show = sizeTools.includes(st.tool);
      cursor.hidden = !show;
      const s = st.tool === "spray" ? st.sizes.spray * 3.2 : st.sizes[st.tool];
      const px = Math.max(4, s * (stage.clientWidth / W));
      cursor.style.width = cursor.style.height = px + "px";
      cursor.style.marginLeft = cursor.style.marginTop = -px / 2 + "px";
    }
    function moveCursor(e) {
      if (e.pointerType !== "mouse" || cursor.hidden) return;
      const r = stage.getBoundingClientRect();
      cx = e.clientX - r.left; cy = e.clientY - r.top;
      cursor.classList.add("show");
      if (!cpending) { cpending = true; requestAnimationFrame(() => { cpending = false; cursor.style.transform = `translate(${cx}px, ${cy}px)`; }); }
    }

    // ---- Keyboard -------------------------------------------------------------
    root.addEventListener("keydown", (e) => {
      if (e.target.closest("textarea, input, select")) return;
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      let handled = true;
      if (mod && k === "z") e.shiftKey ? redoOp() : undo();
      else if (mod && k === "y") redoOp();
      else if (!mod && !e.altKey && k === "[") { st.sizes[st.tool] = Math.max(1, st.sizes[st.tool] - 2); syncUi(); }
      else if (!mod && !e.altKey && k === "]") { st.sizes[st.tool] = Math.min(60, st.sizes[st.tool] + 2); syncUi(); }
      else if (!mod && !e.altKey && TOOLS.some(([, , key]) => key === k)) setTool(TOOLS.find(([, , key]) => key === k)[0]);
      else handled = false;
      if (handled) { e.preventDefault(); e.stopPropagation(); }
    });

    // ---- History + persistence ----------------------------------------------------
    function undo() { if (!ops.length) return; redo.push(ops.pop()); redraw(); changed(); }
    function redoOp() { if (!redo.length) return; const op = redo.pop(); ops.push(op); commit(op); clearLive(); changed(); syncUi(); }
    function clear() { if (!isEmpty()) push({ t: "clear" }); }
    function isEmpty() {
      for (let i = ops.length - 1; i >= 0; i--) { if (ops[i].t === "clear") return true; if (ops[i].t !== "eraser") return false; }
      return true;
    }
    let st_t = 0;
    function changed() {
      if (opts.onChange) opts.onChange();
      if (!storageKey) return;
      clearTimeout(st_t);
      st_t = setTimeout(() => {
        const data = JSON.stringify(getData());
        if (data.length > 1800000) { PS.toast("The scratchpad is too full to keep between pages. Save it as a PNG, then clear it.", "warn"); return; }
        save(storageKey, data, true);
      }, 600);
    }
    function getData() {
      let from = 0;
      for (let i = ops.length - 1; i >= 0; i--) if (ops[i].t === "clear") { from = i + 1; break; }
      return { v: 1, w: W, h: H, paper: st.paper, ops: ops.slice(from) };
    }
    function loadData(data) {
      if (!data || !Array.isArray(data.ops)) return;
      ops = data.ops.filter((o) => o && typeof o.t === "string");
      redo = [];
      if (data.paper) st.paper = data.paper;
      redraw();
    }

    /** Flatten paper + ink into one image (for downloads and AI feedback). */
    function toDataURL(type = "image/png", quality = 0.9) {
      const c = document.createElement("canvas");
      c.width = ink.width; c.height = ink.height;
      const g = c.getContext("2d");
      g.fillStyle = PAPER_BG;
      g.fillRect(0, 0, c.width, c.height);
      g.setTransform(scale, 0, 0, scale, 0, 0);
      drawPaper(g);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(ink, 0, 0);
      return c.toDataURL(type, quality);
    }
    function drawPaper(g) {
      g.lineWidth = 1;
      if (st.paper === "ruled") {
        g.strokeStyle = "rgba(47, 109, 181, 0.22)";
        for (let y = 40; y < H; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
        g.strokeStyle = "rgba(194, 65, 59, 0.35)";
        g.beginPath(); g.moveTo(64, 0); g.lineTo(64, H); g.stroke();
      } else if (st.paper === "graph") {
        g.strokeStyle = "rgba(47, 101, 89, 0.16)";
        for (let x = 0; x <= W; x += 25) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
        for (let y = 0; y <= H; y += 25) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      } else if (st.paper === "dots") {
        g.fillStyle = "rgba(92, 90, 82, 0.35)";
        for (let x = 25; x < W; x += 25) for (let y = 25; y < H; y += 25) g.fillRect(x - 1, y - 1, 2, 2);
      }
    }
    function download(name = "scratchpad") {
      const a = el("a", { href: toDataURL("image/png"), download: name.replace(/[^\w-]+/g, "-").slice(0, 40) + ".png" });
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    if (storageKey) {
      const saved = load(storageKey);
      if (saved) { ops = Array.isArray(saved.ops) ? saved.ops : []; if (saved.paper) st.paper = saved.paper; }
    }
    syncUi();
    requestAnimationFrame(() => resize(true));

    return {
      el: root,
      isEmpty, toDataURL, getData, load: loadData, clear, undo, redo: redoOp, setTool, download,
      refresh: () => resize(true),
      destroy() { ro && ro.disconnect(); clearInterval(sprayTimer); cancelAnimationFrame(raf); root.remove(); },
    };
  }

  function load(key) {
    if (!key) return null;
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch (_) { return null; }
  }
  function save(key, value, raw) {
    try { localStorage.setItem(key, raw ? value : JSON.stringify(value)); } catch (_) { /* storage full or blocked */ }
  }

  window.PSDraw = { create, TOOLS };
})();
