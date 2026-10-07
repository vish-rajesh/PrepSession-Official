/**
 * PrepSession mind map: a pan/zoom canvas of draggable nodes joined by lines.
 *
 *   const mm = PS.Mindmap.create(hostEl, { data, editable, onChange, toolbar });
 *   mm.load(data)      data = {nodes, connections, style} (editor state) | {tree} (from the AI) | null
 *   mm.getData()       → {nodes, connections, style}
 *   mm.fit()           zoom/pan so every node is visible
 *   mm.tidy()          auto-layout as a balanced two-sided tree
 *   mm.setRecallMode(on)  hide labels; click a node to reveal (active recall)
 *   mm.exportPng(), mm.undo(), mm.redo(), mm.clear(), mm.destroy()
 *
 * Editing: a formatting bar (fill, text colour, size, bold, shape, study
 * marker, collapse) and map settings (line style, dashes, arrows, paper,
 * tidy, undo/redo). Click a line to label it ("causes", "part of"), which
 * turns the mind map into a concept map.
 *
 * Keyboard (when a node is selected): Tab = add child, Enter = add sibling,
 * F2 / double-click = edit, Delete = remove, arrows = move selection,
 * Ctrl+B = bold, Ctrl+Z / Ctrl+Shift+Z = undo / redo.
 * Built on pointer events, so mouse, pen and touch all work. While dragging,
 * only the lines touching the moving node are redrawn.
 */
(function () {
  "use strict";
  const { el, icon } = window.PS;
  const SVGNS = "http://www.w3.org/2000/svg";

  const BRANCH_COLORS = ["#2f6559", "#1d4a80", "#a5432f", "#b08a1e", "#6a4c93", "#3d8a7a", "#5b6b7c", "#8a7f55"];
  const NODE_FILLS = [["#fffdf6", "Paper"], ["#e9f1ec", "Sage"], ["#e6edf5", "Sky"], ["#f6e8e2", "Blush"], ["#fbf3d5", "Manila"], ["#efe8f4", "Lilac"], ["#f7e48b", "Highlighter"], ["#12302b", "Library green"]];
  const TEXT_COLORS = [["#1b2a25", "Ink"], ["#fdf9ec", "Cream"], ["#a5432f", "Red pen"], ["#1d4a80", "Blue pen"], ["#2f6559", "Green pen"]];
  const SHAPES = [["rounded", "Rounded"], ["rect", "Box"], ["pill", "Pill"], ["ellipse", "Bubble"], ["note", "Sticky note"]];
  const MARKERS = [["", "No marker"], ["⭐", "Key idea"], ["❓", "Not sure yet"], ["⚠️", "On the exam"], ["✅", "Know it"], ["💡", "Example"], ["🔁", "Review again"]];
  const LINE_STYLES = [["curve", "Curved lines"], ["straight", "Straight lines"], ["elbow", "Elbow lines"]];
  const BACKGROUNDS = [["dots", "Dot grid"], ["grid", "Graph paper"], ["lined", "Lined paper"], ["plain", "Plain"]];
  const DEFAULT_STYLE = { line: "curve", dashed: false, arrows: false, bg: "dots" };

  function tint(hex, amount) {
    const n = parseInt(hex.slice(1), 16);
    const mix = (c) => Math.round(c + (255 - c) * amount);
    const r = mix(n >> 16), g = mix((n >> 8) & 255), b = mix(n & 255);
    return "#" + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
  }

  // Math is typeset in nodes, so size them by its readable length, not the LaTeX source.
  const plainText = (t) => (window.PS && PS.math ? PS.math.plain(t) : String(t));
  function textWidth(text, fontSize) {
    const chars = Math.min(plainText(text).length, 40);
    return Math.max(96, Math.min(240, chars * fontSize * 0.56 + 34));
  }

  let uid = Date.now();
  const nextId = () => ++uid;
  let instances = 0;

  /** Lay out an AI tree as a balanced two-sided mind map centred on (0,0). */
  function layoutTree(tree) {
    const nodes = [];
    const connections = [];
    const ROW = 62;
    const leaves = (n) => (n.children && n.children.length ? n.children.reduce((s, c) => s + leaves(c), 0) : 1);

    const rootW = textWidth(tree.label, 19) + 30;
    const root = { id: nextId(), text: tree.label, x: -rootW / 2, y: -34, width: rootW, height: 68, color: "#12302b", fontColor: "#fdf9ec", fontSize: 19, accent: "#0b1d19", root: true, shape: "rounded" };
    nodes.push(root);

    const branches = tree.children || [];
    const sides = { right: [], left: [] };
    const weight = { right: 0, left: 0 };
    branches.forEach((b, i) => {
      const side = weight.right <= weight.left ? "right" : "left";
      sides[side].push({ b, i });
      weight[side] += leaves(b);
    });

    ["right", "left"].forEach((side) => {
      const dir = side === "right" ? 1 : -1;
      const total = sides[side].reduce((s, { b }) => s + leaves(b), 0);
      let cursor = -(total * ROW) / 2;
      sides[side].forEach(({ b, i }) => {
        const accent = BRANCH_COLORS[i % BRANCH_COLORS.length];
        const h = leaves(b) * ROW;
        place(b, 1, cursor + h / 2, root, accent);
        cursor += h;
      });

      function place(n, depth, centerY, parent, accent) {
        const fontSize = depth === 1 ? 15 : depth === 2 ? 13.5 : 12.5;
        const w = textWidth(n.label, fontSize);
        const hgt = depth === 1 ? 52 : 44;
        const gap = depth === 1 ? 90 : 56;
        const parentEdge = dir === 1 ? parent.x + parent.width : parent.x;
        const x = dir === 1 ? parentEdge + gap : parentEdge - gap - w;
        const node = {
          id: nextId(), text: n.label, x, y: centerY - hgt / 2, width: w, height: hgt,
          color: depth === 1 ? tint(accent, 0.82) : depth === 2 ? tint(accent, 0.92) : "#fffdf6",
          fontColor: "#1b2a25", fontSize, accent, side, shape: depth === 1 ? "rounded" : "pill",
        };
        nodes.push(node);
        connections.push({ from: parent.id, to: node.id });
        const kids = n.children || [];
        if (kids.length) {
          const totalKids = kids.reduce((s, c) => s + leaves(c), 0);
          let c = centerY - (totalKids * ROW) / 2;
          kids.forEach((k) => {
            const kh = leaves(k) * ROW;
            place(k, depth + 1, c + kh / 2, node, accent);
            c += kh;
          });
        }
      }
    });
    return { nodes, connections };
  }

  function create(host, opts = {}) {
    const editable = opts.editable !== false;
    const withBar = editable && opts.toolbar !== false;
    const onChange = opts.onChange || (() => {});
    const inst = ++instances;
    let nodes = [];
    let connections = [];
    let style = { ...DEFAULT_STYLE };
    let scale = 1, panX = 0, panY = 0;
    let selected = null;
    let recall = false;
    let revealed = new Set();
    let hidden = new Set();
    let history = [], future = [], lastSnap = null;
    const nodeEls = new Map();
    let lineEls = [];
    const cleanups = [];

    host.classList.add("mm");
    host.classList.toggle("has-bar", withBar);
    host.innerHTML = "";
    const viewport = el("div", { class: "mm-viewport", tabindex: "0", "aria-label": "Mind map canvas. Drag to pan, scroll to zoom." });
    const world = el("div", { class: "mm-world" });
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("class", "mm-lines");
    const defs = document.createElementNS(SVGNS, "defs");
    svg.appendChild(defs);
    world.appendChild(svg);
    viewport.appendChild(world);
    host.appendChild(viewport);

    const zoomBox = el("div", { class: "mm-zoom" },
      el("button", { type: "button", class: "mm-zbtn", title: "Zoom in", "aria-label": "Zoom in", onclick: () => zoomBy(1.2) }, icon("add")),
      el("span", { class: "mm-zlabel" }, "100%"),
      el("button", { type: "button", class: "mm-zbtn", title: "Zoom out", "aria-label": "Zoom out", onclick: () => zoomBy(1 / 1.2) }, icon("remove")),
      el("button", { type: "button", class: "mm-zbtn", title: "Fit to screen", "aria-label": "Fit to screen", onclick: () => fit() }, icon("scan-outline")),
    );
    host.appendChild(zoomBox);
    const emptyHint = el("div", { class: "mm-empty" },
      icon("git-network-outline"),
      el("strong", null, editable ? "Start your mind map" : "No mind map yet"),
      editable ? el("span", null, "Type a central topic below and press Enter.") : null,
    );
    host.appendChild(emptyHint);

    // ---- formatting bar ----------------------------------------------------
    const bar = {};
    let pop = null;
    function closePop() { if (pop) { pop.remove(); pop = null; } }
    function openPop(anchor, content) {
      closePop();
      const r = anchor.getBoundingClientRect(), hr = host.getBoundingClientRect();
      pop = el("div", { class: "mm-pop", style: { left: Math.max(4, r.left - hr.left) + "px", top: r.bottom - hr.top + 4 + "px" } }, content);
      host.appendChild(pop);
      const close = (ev) => { if (pop && !pop.contains(ev.target) && ev.target !== anchor) { closePop(); document.removeEventListener("pointerdown", close, true); } };
      setTimeout(() => document.addEventListener("pointerdown", close, true), 0);
    }
    function palette(list, current, apply) {
      const custom = el("input", { type: "color", class: "mm-custom", value: /^#[0-9a-f]{6}$/i.test(current || "") ? current : "#2f6559", "aria-label": "Custom colour", title: "Custom colour" });
      custom.addEventListener("change", () => { apply(custom.value); closePop(); });
      return el("div", { class: "mm-swatches" }, list.map(([c, name]) => el("button", { type: "button", class: "mm-swatch" + (c === current ? " on" : ""), title: name, "aria-label": name, style: { "--c": c }, onclick: () => { apply(c); closePop(); } })), custom);
    }
    const barBtn = (label, ic, onclick, extra = {}) => el("button", { type: "button", class: "mm-bbtn", title: label, "aria-label": label, onclick, ...extra }, typeof ic === "string" ? icon(ic) : ic);
    const barSelect = (label, list, onchange) => {
      const s = el("select", { class: "mm-bselect", "aria-label": label, title: label }, list.map(([v, t]) => el("option", { value: v }, t)));
      s.addEventListener("change", () => onchange(s.value));
      return s;
    };
    if (withBar) {
      bar.fill = barBtn("Fill colour", el("span", { class: "mm-chip fill" }), (e) => { const n = sel(); n && openPop(e.currentTarget, palette(NODE_FILLS, n.color, (c) => format({ color: c, fontColor: isDark(c) ? "#fdf9ec" : n.fontColor === "#fdf9ec" ? "#1b2a25" : n.fontColor }))); });
      bar.ink = barBtn("Text colour", el("span", { class: "mm-chip ink" }, "A"), (e) => { const n = sel(); n && openPop(e.currentTarget, palette(TEXT_COLORS, n.fontColor, (c) => format({ fontColor: c }))); });
      bar.accent = barBtn("Border and branch colour", el("span", { class: "mm-chip accent" }), (e) => { const n = sel(); n && openPop(e.currentTarget, palette(BRANCH_COLORS.map((c) => [c, c]), n.accent, (c) => format({ accent: c }))); });
      bar.smaller = barBtn("Smaller text", el("span", { class: "mm-t" }, "A−"), () => resizeText(-1.5));
      bar.bigger = barBtn("Bigger text", el("span", { class: "mm-t" }, "A+"), () => resizeText(1.5));
      bar.bold = barBtn("Bold (Ctrl+B)", el("strong", { class: "mm-t" }, "B"), () => { const n = sel(); n && format({ bold: !n.bold }); }, { "aria-pressed": "false" });
      bar.shape = barSelect("Shape", SHAPES, (v) => format({ shape: v }));
      bar.marker = barSelect("Study marker", MARKERS.map(([m, t]) => [m, m ? `${m} ${t}` : t]), (v) => format({ marker: v }));
      bar.fold = barBtn("Collapse or expand branch", "git-branch-outline", () => { const n = sel(); n && toggleFold(n.id); });
      bar.line = barSelect("Line style", LINE_STYLES, (v) => setStyle({ line: v }));
      bar.dashed = barBtn("Dashed lines", el("span", { class: "mm-t dash" }, "- -"), () => setStyle({ dashed: !style.dashed }), { "aria-pressed": "false" });
      bar.arrows = barBtn("Arrows on lines", "arrow-forward-outline", () => setStyle({ arrows: !style.arrows }), { "aria-pressed": "false" });
      bar.bg = barSelect("Paper", BACKGROUNDS, (v) => setStyle({ bg: v }));
      bar.tidy = barBtn("Tidy up: auto-arrange as a tree", el("span", { class: "mm-t" }, icon("sparkles-outline"), " Tidy"), () => tidy());
      bar.undo = barBtn("Undo (Ctrl+Z)", "arrow-undo-outline", () => undo());
      bar.redo = barBtn("Redo (Ctrl+Shift+Z)", "arrow-redo-outline", () => redo());
      host.insertBefore(el("div", { class: "mm-bar", role: "toolbar", "aria-label": "Mind map formatting" },
        el("span", { class: "mm-group" }, bar.fill, bar.ink, bar.accent, bar.smaller, bar.bigger, bar.bold, bar.shape, bar.marker, bar.fold),
        el("span", { class: "mm-sep" }),
        el("span", { class: "mm-group" }, bar.line, bar.dashed, bar.arrows, bar.bg, bar.tidy, bar.undo, bar.redo)), viewport);
    }
    function isDark(hex) {
      const n = parseInt(String(hex).slice(1), 16);
      return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 120;
    }
    function syncBar() {
      if (!withBar) return;
      const n = sel();
      ["fill", "ink", "accent", "smaller", "bigger", "bold", "shape", "marker", "fold"].forEach((k) => (bar[k].disabled = !n));
      if (n) {
        bar.fill.firstChild.style.background = n.color || "#fffdf6";
        bar.ink.firstChild.style.color = n.fontColor || "#1b2a25";
        bar.accent.firstChild.style.background = n.accent || "#2f6559";
        bar.bold.setAttribute("aria-pressed", String(!!n.bold));
        bar.shape.value = n.shape || "rounded";
        bar.marker.value = n.marker || "";
        bar.fold.disabled = n.root || !kids(n).length;
        bar.fold.setAttribute("aria-pressed", String(!!n.collapsed));
      }
      bar.line.value = style.line;
      bar.bg.value = style.bg;
      bar.dashed.setAttribute("aria-pressed", String(!!style.dashed));
      bar.arrows.setAttribute("aria-pressed", String(!!style.arrows));
      bar.undo.disabled = !history.length;
      bar.redo.disabled = !future.length;
    }
    const sel = () => (selected != null ? nodeById(selected) : null);
    function format(patch) {
      const n = sel();
      if (!n) return;
      Object.assign(n, patch);
      rerenderNode(n);
      changed();
    }
    function resizeText(d) {
      const n = sel();
      if (!n) return;
      n.fontSize = Math.max(9, Math.min(32, (n.fontSize || 14) + d));
      n.width = Math.max(n.width, Math.min(320, textWidth(n.text, n.fontSize)));
      rerenderNode(n);
      updateLinesFor(n.id);
      changed();
    }
    function setStyle(patch) {
      style = { ...style, ...patch };
      applyBg();
      drawLines();
      changed();
    }
    function applyBg() {
      viewport.className = "mm-viewport bg-" + (style.bg || "dots") + (viewport.classList.contains("panning") ? " panning" : "");
      applyTransform();
    }

    // ---- transforms ----------------------------------------------------------
    function applyTransform() {
      world.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
      zoomBox.querySelector(".mm-zlabel").textContent = Math.round(scale * 100) + "%";
      const g = (style.bg === "lined" ? 28 : 24) * scale;
      viewport.style.backgroundSize = `${g}px ${g}px`;
      viewport.style.backgroundPosition = `${panX}px ${panY}px`;
    }
    function zoomAt(factor, cx, cy) {
      const old = scale;
      scale = Math.max(0.25, Math.min(2.5, scale * factor));
      const r = scale / old;
      panX = cx - (cx - panX) * r;
      panY = cy - (cy - panY) * r;
      applyTransform();
    }
    function zoomBy(f) {
      const r = viewport.getBoundingClientRect();
      zoomAt(f, r.width / 2, r.height / 2);
    }
    function toWorld(clientX, clientY) {
      const r = viewport.getBoundingClientRect();
      return { x: (clientX - r.left - panX) / scale, y: (clientY - r.top - panY) / scale };
    }
    function bounds(list) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      list.forEach((n) => {
        minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + n.width); maxY = Math.max(maxY, n.y + n.height);
      });
      return { minX, minY, maxX, maxY };
    }
    function fit() {
      const r = viewport.getBoundingClientRect();
      const vis = nodes.filter((n) => !hidden.has(n.id));
      if (!vis.length || !r.width) {
        scale = 1;
        panX = r.width / 2;
        panY = r.height / 2;
        return applyTransform();
      }
      const { minX, minY, maxX, maxY } = bounds(vis);
      const pad = 40;
      scale = Math.max(0.25, Math.min(1.15, Math.min((r.width - pad * 2) / (maxX - minX), (r.height - pad * 2) / (maxY - minY))));
      panX = r.width / 2 - ((minX + maxX) / 2) * scale;
      panY = r.height / 2 - ((minY + maxY) / 2) * scale;
      applyTransform();
    }

    // ---- tree helpers (a node's first incoming link is its parent) ---------------
    function nodeById(id) {
      return nodes.find((n) => String(n.id) === String(id));
    }
    const parentId = (n) => { const c = connections.find((x) => String(x.to) === String(n.id)); return c ? c.from : null; };
    const kids = (n) => connections.filter((c) => String(c.from) === String(n.id)).map((c) => nodeById(c.to))
      .filter((m) => m && !m.root && String(parentId(m)) === String(n.id));
    function descendants(n) {
      const out = [], stack = kids(n), seen = new Set([String(n.id)]);
      while (stack.length) {
        const m = stack.pop();
        if (seen.has(String(m.id))) continue;
        seen.add(String(m.id));
        out.push(m);
        stack.push(...kids(m));
      }
      return out;
    }
    function computeHidden() {
      hidden = new Set();
      if (recall) return;
      nodes.forEach((n) => { if (n.collapsed) descendants(n).forEach((m) => hidden.add(m.id)); });
    }

    // ---- rendering ----------------------------------------------------------------
    function render() {
      computeHidden();
      world.querySelectorAll(".mm-node").forEach((n) => n.remove());
      nodeEls.clear();
      nodes.forEach((n) => !hidden.has(n.id) && renderNode(n));
      drawLines();
      emptyHint.hidden = nodes.length > 0;
      syncBar();
    }

    function renderNode(n) {
      const isHidden = recall && !n.root && !revealed.has(n.id);
      const shape = n.shape || "rounded";
      const node = el("div", {
        class: `mm-node shape-${shape}` + (n.root ? " root" : "") + (n.bold ? " bold" : "") + (selected === n.id ? " selected" : "") + (isHidden ? " hidden-label" : ""),
        dataset: { id: n.id },
        role: "button",
        tabindex: "-1",
        "aria-label": isHidden ? "Hidden node. Activate to reveal." : (n.marker ? MARKERS.find(([m]) => m === n.marker)?.[1] + ": " : "") + n.text,
        style: {
          left: n.x + "px", top: n.y + "px", width: n.width + "px", minHeight: n.height + "px",
          background: n.color || "#fffdf6", color: n.fontColor || "#1b2a25", fontSize: (n.fontSize || 14) + "px",
          borderColor: n.accent || "#2f6559",
        },
      }, el("span", { class: "mm-text" }, isHidden ? "?" : n.text));
      if (n.marker && !isHidden) node.appendChild(el("span", { class: "mm-marker", "aria-hidden": "true" }, n.marker));
      if (!recall) {
        const k = kids(n);
        if (k.length && !n.root && (editable || n.collapsed)) {
          const count = n.collapsed ? descendants(n).length : 0;
          node.appendChild(el("button", { type: "button", class: "mm-fold" + (n.side === "left" ? " left" : ""), tabindex: "-1", title: n.collapsed ? `Show ${count} hidden` : "Collapse branch", "aria-label": n.collapsed ? `Expand (${count} hidden)` : "Collapse branch" }, n.collapsed ? "+" + count : "−"));
        }
      }
      if (editable && !recall) {
        node.appendChild(el("span", { class: "mm-handle mm-connect", title: "Drag to connect" }));
        node.appendChild(el("span", { class: "mm-handle mm-resize", title: "Drag to resize" }));
        node.appendChild(el("button", { type: "button", class: "mm-del", title: "Delete", "aria-label": "Delete node", tabindex: "-1" }, "×"));
      }
      world.appendChild(node);
      nodeEls.set(n.id, node);
    }
    function rerenderNode(n) {
      const old = nodeEls.get(n.id);
      if (!old) return;
      old.remove();
      nodeEls.delete(n.id);
      renderNode(n);
      syncBar();
    }

    /** Geometry for a link from a to b in the current line style; (mx, my) is the midpoint, ang the end direction. */
    function geom(a, b) {
      const acx = a.x + a.width / 2, acy = a.y + a.height / 2;
      const bcx = b.x + b.width / 2, bcy = b.y + b.height / 2;
      const horizontal = Math.abs(bcx - acx) > Math.abs(bcy - acy) * 0.6;
      let x1, y1, x2, y2;
      if (horizontal) { x1 = bcx > acx ? a.x + a.width : a.x; y1 = acy; x2 = bcx > acx ? b.x : b.x + b.width; y2 = bcy; }
      else { x1 = acx; y1 = bcy > acy ? a.y + a.height : a.y; x2 = bcx; y2 = bcy > acy ? b.y : b.y + b.height; }
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      const endH = x2 > x1 ? 0 : Math.PI, endV = y2 > y1 ? Math.PI / 2 : -Math.PI / 2;
      if (style.line === "straight") return { d: `M ${x1} ${y1} L ${x2} ${y2}`, mx, my, x2, y2, ang: Math.atan2(y2 - y1, x2 - x1) };
      if (style.line === "elbow") {
        return horizontal ? { d: `M ${x1} ${y1} H ${mx} V ${y2} H ${x2}`, mx, my, x2, y2, ang: endH }
          : { d: `M ${x1} ${y1} V ${my} H ${x2} V ${y2}`, mx, my, x2, y2, ang: endV };
      }
      return horizontal ? { d: `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`, mx, my, x2, y2, ang: endH }
        : { d: `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`, mx, my, x2, y2, ang: endV };
    }
    function arrowId(color) {
      const id = `mm${inst}-a-${String(color).replace(/[^0-9a-z]/gi, "")}`;
      if (!defs.querySelector("#" + id)) {
        const m = document.createElementNS(SVGNS, "marker");
        m.setAttribute("id", id);
        m.setAttribute("viewBox", "0 0 10 10");
        m.setAttribute("refX", "9");
        m.setAttribute("refY", "5");
        m.setAttribute("markerWidth", "7");
        m.setAttribute("markerHeight", "7");
        m.setAttribute("orient", "auto-start-reverse");
        const p = document.createElementNS(SVGNS, "path");
        p.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
        p.setAttribute("fill", color);
        m.appendChild(p);
        defs.appendChild(m);
      }
      return id;
    }
    function drawLines() {
      lineEls.forEach((l) => l && l.g.remove());
      lineEls = connections.map((c, idx) => {
        const a = nodeById(c.from), b = nodeById(c.to);
        if (!a || !b || hidden.has(a.id) || hidden.has(b.id)) return null;
        const g = document.createElementNS(SVGNS, "g");
        const color = b.accent || a.accent || "#2f6559";
        const path = document.createElementNS(SVGNS, "path");
        path.setAttribute("class", "mm-line" + (style.dashed ? " dashed" : ""));
        path.setAttribute("stroke", color);
        if (style.arrows) path.setAttribute("marker-end", `url(#${arrowId(color)})`);
        g.appendChild(path);
        let hit = null, text = null;
        if (editable && !recall) {
          hit = document.createElementNS(SVGNS, "path");
          hit.setAttribute("class", "mm-hit");
          hit.dataset.idx = idx;
          g.appendChild(hit);
        }
        if (c.label) {
          text = document.createElementNS(SVGNS, "text");
          text.setAttribute("class", "mm-label");
          text.dataset.idx = idx;
          text.textContent = c.label;
          g.appendChild(text);
        }
        svg.appendChild(g);
        const l = { g, path, hit, text, c };
        placeLine(l, a, b);
        return l;
      });
    }
    function placeLine(l, a, b) {
      const gm = geom(a, b);
      l.path.setAttribute("d", gm.d);
      if (l.hit) l.hit.setAttribute("d", gm.d);
      if (l.text) { l.text.setAttribute("x", gm.mx); l.text.setAttribute("y", gm.my); }
    }
    function updateLinesFor(id) {
      lineEls.forEach((l) => {
        if (!l || (String(l.c.from) !== String(id) && String(l.c.to) !== String(id))) return;
        const a = nodeById(l.c.from), b = nodeById(l.c.to);
        if (a && b) placeLine(l, a, b);
      });
    }

    function updateNodeEl(n) {
      const node = nodeEls.get(n.id);
      if (!node) return;
      node.style.left = n.x + "px";
      node.style.top = n.y + "px";
      node.style.width = n.width + "px";
      node.style.minHeight = n.height + "px";
    }

    // ---- history --------------------------------------------------------------------
    function snapshot() {
      const s = JSON.stringify(getData());
      if (s === lastSnap) return;
      if (lastSnap !== null) {
        history.push(lastSnap);
        if (history.length > 60) history.shift();
        future = [];
      }
      lastSnap = s;
    }
    function changed() {
      snapshot();
      syncBar();
      onChange(getData());
    }
    function restore(json) {
      applyData(JSON.parse(json));
      if (selected != null && !nodeById(selected)) selected = null;
      applyBg();
      render();
      onChange(getData());
    }
    function undo() {
      if (!history.length) return;
      future.push(lastSnap);
      lastSnap = history.pop();
      restore(lastSnap);
    }
    function redo() {
      if (!future.length) return;
      history.push(lastSnap);
      lastSnap = future.pop();
      restore(lastSnap);
    }

    function select(id) {
      selected = id;
      nodeEls.forEach((elx, nid) => elx.classList.toggle("selected", String(nid) === String(id)));
      syncBar();
    }

    // ---- editing ----------------------------------------------------------------------
    function addNode(text, parentId_ = null, at = null) {
      text = String(text || "").trim();
      if (!text) return null;
      const parent = parentId_ != null ? nodeById(parentId_) : null;
      if (parent && parent.collapsed) { parent.collapsed = false; render(); }
      const fontSize = parent ? (parent.root ? 15 : 13.5) : nodes.length ? 14 : 19;
      const w = textWidth(text, fontSize);
      let x, y;
      if (at) {
        x = at.x - w / 2;
        y = at.y - 24;
      } else if (parent) {
        const side = parent.root ? (connections.filter((c) => c.from === parent.id).length % 2 ? -1 : 1) : parent.side === "left" ? -1 : 1;
        const siblings = connections.filter((c) => String(c.from) === String(parent.id)).length;
        x = side === 1 ? parent.x + parent.width + 70 : parent.x - 70 - w;
        y = parent.y + (siblings - 0.5) * 58 * (siblings % 2 ? 1 : -1) * 0.8;
      } else {
        const r = viewport.getBoundingClientRect();
        const c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
        x = c.x - w / 2 + (nodes.length ? (Math.random() - 0.5) * 120 : 0);
        y = c.y - 25 + (nodes.length ? (Math.random() - 0.5) * 80 : 0);
      }
      const isRoot = !nodes.length;
      const accent = parent ? (parent.root ? BRANCH_COLORS[connections.filter((cc) => cc.from === parent.id).length % BRANCH_COLORS.length] : parent.accent) : isRoot ? "#0b1d19" : "#2f6559";
      const n = {
        id: nextId(), text, x, y, width: isRoot ? w + 30 : w, height: isRoot ? 64 : 46,
        color: isRoot ? "#12302b" : parent && parent.root ? tint(accent, 0.82) : "#fffdf6",
        fontColor: isRoot ? "#fdf9ec" : "#1b2a25", fontSize, accent, root: isRoot, shape: "rounded",
        side: parent ? (parent.root ? (x > parent.x ? "right" : "left") : parent.side) : undefined,
      };
      nodes.push(n);
      if (parent) connections.push({ from: parent.id, to: n.id });
      renderNode(n);
      if (parent) rerenderNode(parent); // its collapse toggle may need to appear
      drawLines();
      emptyHint.hidden = true;
      changed();
      return n;
    }

    function removeNode(id) {
      nodes = nodes.filter((n) => String(n.id) !== String(id));
      connections = connections.filter((c) => String(c.from) !== String(id) && String(c.to) !== String(id));
      if (String(selected) === String(id)) selected = null;
      render();
      changed();
    }

    function toggleFold(id) {
      const n = nodeById(id);
      if (!n || !kids(n).length) return;
      if (n.collapsed) {
        // Bring the branch along if its parent moved while folded.
        const dx = n._fx != null ? n.x - n._fx : 0, dy = n._fy != null ? n.y - n._fy : 0;
        n.collapsed = false;
        if (dx || dy) descendants(n).forEach((m) => { m.x += dx; m.y += dy; });
      } else {
        n.collapsed = true;
        n._fx = n.x; n._fy = n.y;
      }
      render();
      changed();
    }

    function editNode(id) {
      const n = nodeById(id);
      const node = nodeEls.get(n && n.id);
      if (!n || !node || !editable || recall) return;
      const textEl = node.querySelector(".mm-text");
      textEl.contentEditable = "true";
      textEl.spellcheck = true;
      node.classList.add("editing");
      textEl.focus();
      document.getSelection().selectAllChildren(textEl);
      const finish = (save) => {
        textEl.contentEditable = "false";
        node.classList.remove("editing");
        textEl.removeEventListener("keydown", onKey);
        textEl.removeEventListener("blur", onBlur);
        const value = textEl.textContent.trim();
        if (save && value && value !== n.text) {
          n.text = value.slice(0, 300);
          changed();
        }
        textEl.textContent = n.text;
        viewport.focus({ preventScroll: true });
      };
      const onKey = (e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(true); }
        if (e.key === "Escape") { e.preventDefault(); finish(false); }
      };
      const onBlur = () => finish(true);
      textEl.addEventListener("keydown", onKey);
      textEl.addEventListener("blur", onBlur);
    }

    /** Label or remove a link (concept-map style: "causes", "part of", "leads to"). */
    function editLink(idx, clientX, clientY) {
      const c = connections[idx];
      if (!c) return;
      const hr = host.getBoundingClientRect();
      const input = el("input", { class: "input sm", maxlength: "60", placeholder: "e.g. causes, part of, leads to", "aria-label": "Link label" });
      input.value = c.label || "";
      const save = () => { const v = input.value.trim(); if (v !== (c.label || "")) { c.label = v || undefined; drawLines(); changed(); } closePop(); };
      input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); save(); } if (e.key === "Escape") closePop(); });
      closePop();
      pop = el("div", { class: "mm-pop link", style: { left: Math.max(4, clientX - hr.left - 120) + "px", top: Math.max(4, clientY - hr.top + 10) + "px" } },
        el("span", { class: "mm-pop-title" }, "Label this link"), input,
        el("div", { class: "mm-pop-row" },
          el("button", { type: "button", class: "ui-btn sm primary", onclick: save }, "Save"),
          el("button", { type: "button", class: "ui-btn sm ghost danger", onclick: () => { connections.splice(idx, 1); closePop(); drawLines(); render(); changed(); } }, icon("trash-outline"), "Remove link")));
      host.appendChild(pop);
      const close = (ev) => { if (pop && !pop.contains(ev.target)) { closePop(); document.removeEventListener("pointerdown", close, true); } };
      setTimeout(() => { document.addEventListener("pointerdown", close, true); input.focus(); }, 0);
    }

    // ---- auto layout ----------------------------------------------------------------------
    function tidy() {
      const root = nodes.find((n) => n.root) || nodes[0];
      if (!root) return;
      const GAP = 14;
      const vis = (n) => (n.collapsed ? [] : kids(n));
      const size = new Map();
      const measure = (n) => {
        const ks = vis(n);
        const h = ks.length ? ks.reduce((s, k) => s + measure(k), 0) + GAP * (ks.length - 1) : n.height;
        const v = Math.max(n.height, h);
        size.set(n.id, v);
        return v;
      };
      const branches = kids(root);
      branches.forEach(measure);
      const sides = { right: [], left: [] }, weight = { right: 0, left: 0 };
      branches.forEach((b) => { const s = weight.right <= weight.left ? "right" : "left"; sides[s].push(b); weight[s] += size.get(b.id); });
      root.x = -root.width / 2;
      root.y = -root.height / 2;
      const placed = new Set([root.id]);
      const place = (n, parent, cy, dir, depth, side) => {
        placed.add(n.id);
        n.side = side;
        const gap = depth === 1 ? 84 : 52;
        n.x = dir === 1 ? parent.x + parent.width + gap : parent.x - gap - n.width;
        n.y = cy - n.height / 2;
        const ks = vis(n);
        const total = ks.reduce((s, k) => s + size.get(k.id), 0) + GAP * Math.max(0, ks.length - 1);
        let c = cy - total / 2;
        ks.forEach((k) => { const h = size.get(k.id); place(k, n, c + h / 2, dir, depth + 1, side); c += h + GAP; });
      };
      ["right", "left"].forEach((side) => {
        const dir = side === "right" ? 1 : -1;
        const list = sides[side];
        const total = list.reduce((s, b) => s + size.get(b.id), 0) + GAP * 2 * Math.max(0, list.length - 1);
        let cur = -total / 2;
        list.forEach((b) => { const h = size.get(b.id); place(b, root, cur + h / 2, dir, 1, side); cur += h + GAP * 2; });
      });
      // Loose ideas (not on the tree) line up underneath.
      // Each loose cluster moves as a unit, keeping its own shape.
      const loose = nodes.filter((n) => !placed.has(n.id) && parentId(n) == null);
      if (loose.length) {
        const b = bounds(nodes.filter((n) => placed.has(n.id)));
        let x = b.minX;
        loose.forEach((n) => {
          const cluster = [n, ...descendants(n)];
          const cb = bounds(cluster);
          const dx = x - cb.minX, dy = b.maxY + 70 - cb.minY;
          cluster.forEach((m) => { m.x += dx; m.y += dy; });
          x += cb.maxX - cb.minX + 40;
        });
      }
      // Folded branches travel with their parent.
      nodes.forEach((n) => { if (n.collapsed) { n._fx = n.x; n._fy = n.y; } });
      world.classList.add("mm-anim");
      render();
      setTimeout(() => world.classList.remove("mm-anim"), 380);
      changed();
      requestAnimationFrame(() => fit());
    }

    // ---- pointer interaction (one listener set for the whole canvas) --------------------
    let drag = null;

    function onPointerDown(e) {
      if (e.button !== undefined && e.button > 0 && e.pointerType === "mouse") return;
      const target = e.target;
      const nodeEl = target.closest(".mm-node");
      if (target.closest(".mm-zoom") || target.closest(".mm-pop")) return;
      if (target.classList.contains("mm-del")) {
        e.preventDefault();
        removeNode(Number(nodeEl.dataset.id) || nodeEl.dataset.id);
        return;
      }
      if (target.classList.contains("mm-fold")) {
        e.preventDefault();
        const n = nodeById(nodeEl.dataset.id);
        select(n.id);
        toggleFold(n.id);
        return;
      }
      if (nodeEl && nodeEl.classList.contains("editing")) return;
      // Track the drag on window (not pointer capture, which would retarget dblclick to the viewport).
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerUp);

      if (nodeEl) {
        const n = nodeById(nodeEl.dataset.id);
        select(n.id);
        if (recall && !n.root && !revealed.has(n.id)) {
          revealed.add(n.id);
          nodeEl.classList.remove("hidden-label");
          nodeEl.classList.add("just-revealed");
          nodeEl.querySelector(".mm-text").textContent = n.text;
          if (n.marker) nodeEl.appendChild(el("span", { class: "mm-marker", "aria-hidden": "true" }, n.marker));
          opts.onReveal && opts.onReveal(revealed.size, nodes.length - 1);
          drag = null;
          return;
        }
        if (!editable) {
          drag = { kind: "pan", sx: e.clientX - panX, sy: e.clientY - panY, moved: false };
          return;
        }
        if (target.classList.contains("mm-connect")) {
          const line = document.createElementNS(SVGNS, "path");
          line.setAttribute("class", "mm-line temp");
          svg.appendChild(line);
          drag = { kind: "connect", from: n, line };
          return;
        }
        if (target.classList.contains("mm-resize")) {
          drag = { kind: "resize", n, sx: e.clientX, sy: e.clientY, w: n.width, h: n.height };
          return;
        }
        const p = toWorld(e.clientX, e.clientY);
        drag = { kind: "node", n, dx: p.x - n.x, dy: p.y - n.y, moved: false };
        nodeEl.classList.add("dragging");
        return;
      }
      select(null);
      drag = { kind: "pan", sx: e.clientX - panX, sy: e.clientY - panY, moved: false };
      viewport.classList.add("panning");
    }

    let frame = 0, lastMove = null;
    function onPointerMove(e) {
      if (!drag) return;
      lastMove = e;
      if (!frame) frame = requestAnimationFrame(applyMove);
    }
    function applyMove() {
      frame = 0;
      const e = lastMove;
      if (!drag || !e) return;
      if (drag.kind === "pan") {
        panX = e.clientX - drag.sx;
        panY = e.clientY - drag.sy;
        drag.moved = true;
        applyTransform();
      } else if (drag.kind === "node") {
        const p = toWorld(e.clientX, e.clientY);
        drag.n.x = p.x - drag.dx;
        drag.n.y = p.y - drag.dy;
        drag.moved = true;
        updateNodeEl(drag.n);
        updateLinesFor(drag.n.id);
      } else if (drag.kind === "resize") {
        drag.n.width = Math.max(70, drag.w + (e.clientX - drag.sx) / scale);
        drag.n.height = Math.max(36, drag.h + (e.clientY - drag.sy) / scale);
        updateNodeEl(drag.n);
        updateLinesFor(drag.n.id);
      } else if (drag.kind === "connect") {
        const p = toWorld(e.clientX, e.clientY);
        const a = drag.from;
        drag.line.setAttribute("d", `M ${a.x + a.width} ${a.y + a.height / 2} L ${p.x} ${p.y}`);
      }
    }

    function onPointerUp(e) {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      if (frame) { cancelAnimationFrame(frame); frame = 0; applyMove(); }
      if (!drag) return;
      const d = drag;
      drag = null;
      viewport.classList.remove("panning");
      if (d.kind === "node") {
        const nodeEl = nodeEls.get(d.n.id);
        nodeEl && nodeEl.classList.remove("dragging");
        if (d.moved) changed();
      } else if (d.kind === "resize") {
        changed();
      } else if (d.kind === "connect") {
        d.line.remove();
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const target = under && under.closest(".mm-node");
        if (target) {
          const to = nodeById(target.dataset.id);
          const exists = connections.some((c) => (String(c.from) === String(d.from.id) && String(c.to) === String(to.id)) || (String(c.to) === String(d.from.id) && String(c.from) === String(to.id)));
          if (to && to.id !== d.from.id && !exists) {
            connections.push({ from: d.from.id, to: to.id });
            render();
            changed();
          }
        }
      }
    }

    function onWheel(e) {
      e.preventDefault();
      const r = viewport.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
      zoomAt(factor, e.clientX - r.left, e.clientY - r.top);
    }

    function onDblClick(e) {
      const nodeEl = e.target.closest(".mm-node");
      if (nodeEl) {
        editNode(nodeById(nodeEl.dataset.id).id);
      } else if (editable && !recall && !e.target.closest(".mm-hit, .mm-label")) {
        const n = addNode(nodes.length ? "New idea" : "Main topic", null, toWorld(e.clientX, e.clientY));
        n && (select(n.id), editNode(n.id));
      }
    }

    function onContextMenu(e) {
      const nodeEl = e.target.closest(".mm-node");
      if (!nodeEl || !editable || recall) return;
      e.preventDefault();
      const n = nodeById(nodeEl.dataset.id);
      select(n.id);
      showMenu(e.clientX, e.clientY, [
        ["Add child", "return-down-forward-outline", () => { const c = addNode("New idea", n.id); c && (select(c.id), editNode(c.id)); }],
        ["Edit text", "pencil-outline", () => editNode(n.id)],
        !n.root && kids(n).length ? [n.collapsed ? "Expand branch" : "Collapse branch", "git-branch-outline", () => toggleFold(n.id)] : null,
        ["Delete", "trash-outline", () => removeNode(n.id), "danger"],
      ].filter(Boolean));
    }

    let menuEl = null;
    function showMenu(x, y, items) {
      menuEl && menuEl.remove();
      menuEl = el("div", { class: "menu mm-menu", role: "menu", style: { position: "fixed", left: x + "px", top: y + "px" } },
        items.map(([label, ic, fn, cls]) => el("button", { type: "button", role: "menuitem", class: cls || "", onclick: () => { menuEl.remove(); menuEl = null; fn(); } }, icon(ic), label)),
      );
      document.body.appendChild(menuEl);
      const close = (ev) => {
        if (menuEl && !menuEl.contains(ev.target)) {
          menuEl.remove();
          menuEl = null;
          document.removeEventListener("pointerdown", close, true);
        }
      };
      setTimeout(() => document.addEventListener("pointerdown", close, true), 0);
    }

    function onKeyDown(e) {
      if (e.target.isContentEditable || e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT") return;
      const mod = e.ctrlKey || e.metaKey;
      if (editable && !recall && mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.stopPropagation(); e.shiftKey ? redo() : undo(); return; }
      if (editable && !recall && mod && e.key.toLowerCase() === "y") { e.preventDefault(); e.stopPropagation(); redo(); return; }
      const n = selected != null ? nodeById(selected) : null;
      if (e.key === "+" || e.key === "=") { zoomBy(1.2); e.preventDefault(); return; }
      if (e.key === "-") { zoomBy(1 / 1.2); e.preventDefault(); return; }
      if (e.key === "0") { fit(); e.preventDefault(); return; }
      if (!n) return;
      if (editable && !recall) {
        if (mod && e.key.toLowerCase() === "b") {
          e.preventDefault();
          format({ bold: !n.bold });
        } else if (e.key === "Tab") {
          e.preventDefault();
          const c = addNode("New idea", n.id);
          c && (select(c.id), editNode(c.id));
        } else if (e.key === "Enter") {
          e.preventDefault();
          const pc = connections.find((c) => String(c.to) === String(n.id));
          const c = addNode("New idea", pc ? pc.from : n.id);
          c && (select(c.id), editNode(c.id));
        } else if (e.key === "F2") {
          e.preventDefault();
          editNode(n.id);
        } else if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          removeNode(n.id);
        }
      }
      if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const cx = n.x + n.width / 2, cy = n.y + n.height / 2;
        const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
        let best = null, bestScore = Infinity;
        nodes.forEach((m) => {
          if (m === n || hidden.has(m.id)) return;
          const dx = m.x + m.width / 2 - cx, dy = m.y + m.height / 2 - cy;
          const along = dx * dir[0] + dy * dir[1];
          if (along <= 0) return;
          const score = along + Math.abs(dx * dir[1] + dy * dir[0]) * 2;
          if (score < bestScore) { bestScore = score; best = m; }
        });
        if (best) select(best.id);
      }
    }

    viewport.addEventListener("pointerdown", onPointerDown);
    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("dblclick", onDblClick);
    viewport.addEventListener("contextmenu", onContextMenu);
    viewport.addEventListener("keydown", onKeyDown);
    svg.addEventListener("click", (e) => {
      const hit = e.target.closest(".mm-hit, .mm-label");
      if (!hit || !editable || recall) return;
      editLink(Number(hit.dataset.idx), e.clientX, e.clientY);
    });
    const ro = new ResizeObserver(() => {
      if (!host._fitted && host.offsetWidth) {
        host._fitted = true;
        fit();
      }
    });
    ro.observe(host);
    cleanups.push(() => ro.disconnect());

    // ---- data ----------------------------------------------------------------------------
    function applyData(data) {
      if (data && data.tree) {
        const laid = layoutTree(data.tree);
        nodes = laid.nodes;
        connections = laid.connections;
        style = { ...DEFAULT_STYLE };
      } else if (data && Array.isArray(data.nodes)) {
        nodes = data.nodes.map((n) => ({ ...n }));
        connections = (data.connections || []).map((c) => ({ ...c }));
        style = { ...DEFAULT_STYLE, ...(data.style || {}) };
        nodes.forEach((n) => { if (!n.accent) n.accent = "#2f6559"; });
      } else {
        nodes = [];
        connections = [];
        style = { ...DEFAULT_STYLE };
      }
      const maxId = nodes.reduce((m, n) => Math.max(m, Number(n.id) || 0), 0);
      if (maxId >= uid) uid = maxId + 1;
    }
    function load(data) {
      revealed = new Set();
      selected = null;
      applyData(data);
      history = []; future = []; lastSnap = JSON.stringify(getData());
      applyBg();
      render();
      requestAnimationFrame(() => fit());
    }

    function getData() {
      return {
        nodes: nodes.map(({ id, text, x, y, width, height, color, fontColor, fontSize, accent, root, side, shape, bold, marker, collapsed }) => {
          const o = { id, text, x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), color, fontColor, fontSize, accent, root: !!root, side };
          if (shape && shape !== "rounded") o.shape = shape;
          if (bold) o.bold = true;
          if (marker) o.marker = marker;
          if (collapsed) o.collapsed = true;
          return o;
        }),
        connections: connections.map((c) => (c.label ? { from: c.from, to: c.to, label: c.label } : { from: c.from, to: c.to })),
        style: { ...style },
      };
    }

    function setRecallMode(on) {
      recall = !!on;
      revealed = new Set();
      host.classList.toggle("recall", recall);
      render();
    }

    function exportPng(filename = "mindmap.png") {
      computeHidden();
      const vis = nodes.filter((n) => !hidden.has(n.id));
      if (!vis.length) return;
      const { minX, minY, maxX, maxY } = bounds(vis);
      const pad = 60, k = 2;
      const canvas = document.createElement("canvas");
      canvas.width = (maxX - minX + pad * 2) * k;
      canvas.height = (maxY - minY + pad * 2) * k;
      const ctx = canvas.getContext("2d");
      ctx.scale(k, k);
      ctx.fillStyle = "#fffdf6";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(pad - minX, pad - minY);
      connections.forEach((c) => {
        const a = nodeById(c.from), b = nodeById(c.to);
        if (!a || !b || hidden.has(a.id) || hidden.has(b.id)) return;
        const gm = geom(a, b);
        const color = b.accent || "#2f6559";
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.setLineDash(style.dashed ? [7, 6] : []);
        ctx.stroke(new Path2D(gm.d));
        ctx.setLineDash([]);
        if (style.arrows) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(gm.x2, gm.y2);
          ctx.lineTo(gm.x2 - 11 * Math.cos(gm.ang - 0.4), gm.y2 - 11 * Math.sin(gm.ang - 0.4));
          ctx.lineTo(gm.x2 - 11 * Math.cos(gm.ang + 0.4), gm.y2 - 11 * Math.sin(gm.ang + 0.4));
          ctx.closePath();
          ctx.fill();
        }
        if (c.label) {
          ctx.font = "600 12px Poppins, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.lineWidth = 5;
          ctx.strokeStyle = "#fffdf6";
          ctx.strokeText(c.label, gm.mx, gm.my);
          ctx.fillStyle = "#3d4a44";
          ctx.fillText(c.label, gm.mx, gm.my);
        }
      });
      vis.forEach((n) => {
        ctx.fillStyle = n.color || "#fffdf6";
        ctx.strokeStyle = n.accent || "#2f6559";
        ctx.lineWidth = 2;
        ctx.beginPath();
        const shape = n.shape || "rounded";
        if (shape === "ellipse") ctx.ellipse(n.x + n.width / 2, n.y + n.height / 2, n.width / 2, n.height / 2, 0, 0, Math.PI * 2);
        else if (ctx.roundRect) ctx.roundRect(n.x, n.y, n.width, n.height, shape === "pill" ? n.height / 2 : shape === "rect" || shape === "note" ? 3 : 12);
        else ctx.rect(n.x, n.y, n.width, n.height);
        ctx.fill();
        ctx.stroke();
        if (shape === "note") {
          ctx.fillStyle = "rgba(0, 0, 0, 0.12)";
          ctx.beginPath();
          ctx.moveTo(n.x + n.width - 14, n.y + n.height);
          ctx.lineTo(n.x + n.width, n.y + n.height - 14);
          ctx.lineTo(n.x + n.width, n.y + n.height);
          ctx.closePath();
          ctx.fill();
        }
        ctx.fillStyle = n.fontColor || "#1b2a25";
        ctx.font = `${n.root || n.bold ? 700 : 600} ${n.fontSize || 14}px Poppins, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const words = plainText(n.text).split(/\s+/);
        const lines = [];
        let line = "";
        words.forEach((w) => {
          const t = line ? line + " " + w : w;
          if (ctx.measureText(t).width > n.width - 20 && line) { lines.push(line); line = w; } else line = t;
        });
        if (line) lines.push(line);
        const lh = (n.fontSize || 14) * 1.25;
        const y0 = n.y + n.height / 2 - ((lines.length - 1) * lh) / 2;
        lines.forEach((l, i) => ctx.fillText(l, n.x + n.width / 2, y0 + i * lh));
        if (n.marker) {
          ctx.font = "16px sans-serif";
          ctx.fillText(n.marker, n.x + 4, n.y + 4);
        }
        if (n.collapsed) {
          const count = descendants(n).length;
          ctx.font = "700 11px Poppins, sans-serif";
          ctx.fillStyle = n.accent || "#2f6559";
          ctx.fillText("+" + count, n.side === "left" ? n.x - 14 : n.x + n.width + 14, n.y + n.height / 2);
        }
      });
      canvas.toBlob((blob) => {
        const url = URL.createObjectURL(blob);
        const a = el("a", { href: url, download: filename });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    }

    function clear() {
      nodes = [];
      connections = [];
      render();
      changed();
    }

    function destroy() {
      drag = null;
      onPointerUp({});
      cleanups.forEach((f) => f());
      menuEl && menuEl.remove();
      closePop();
      host.innerHTML = "";
    }

    load(opts.data || null);

    return {
      load, getData, fit, tidy, undo, redo, addNode, removeNode, clear, exportPng, setRecallMode, destroy,
      get selected() { return selected; },
      get size() { return nodes.length; },
      get revealedCount() { return revealed.size; },
      labels: () => nodes.map((n) => ({ text: n.text, root: !!n.root, depth: n.root ? 0 : connections.some((c) => String(c.to) === String(n.id) && nodeById(c.from) && nodeById(c.from).root) ? 1 : 2 })),
    };
  }

  window.PS.Mindmap = { create, layoutTree };
})();
