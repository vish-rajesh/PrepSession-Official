/**
 * Study tools dock: index-card tabs on the right edge of every page that open
 * Win98-style windows: Music (Spotify), Sticky notes, Read aloud, Scratchpad
 * and Accessibility.
 *
 * Windows remember whether they were open and where they sat, so they follow
 * the student from page to page (and into study sessions). Nothing heavy runs
 * until a tool is opened: the Spotify player, the paint program and the Spotify
 * remote are loaded on demand, and a restored music window waits for a click
 * instead of reloading the player on every page.
 */
(function () {
  "use strict";
  if (!window.PS) return;
  const { el, icon, store, toast } = PS;
  const ME = document.currentScript;
  const V = (ME && new URL(ME.src, location.href).searchParams.get("v")) || "1";
  const UID = PS.state.user ? PS.state.user.id : "guest";
  const POPOUT = document.body.classList.contains("popout-player");
  const mobile = window.matchMedia("(max-width: 640px)");
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const px = (name) => el("img", { class: "px", src: `assets/img/icons/${name}.png`, alt: "" });

  const scripts = {};
  function loadScript(src) {
    if (!scripts[src]) {
      scripts[src] = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = `${src}?v=${V}`;
        s.onload = resolve;
        s.onerror = () => { delete scripts[src]; reject(new Error("Could not load " + src)); };
        document.head.appendChild(s);
      });
    }
    return scripts[src];
  }

  // ===========================================================================
  // Window manager
  // ===========================================================================
  const TOOLS = [
    { id: "music", label: "Music", title: "study_radio.exe", icon: "cd", width: 340, build: buildMusic },
    { id: "notes", label: "Sticky notes", title: "stickies.exe", icon: "sticky", width: 340, build: buildNotes },
    { id: "read", label: "Read aloud", title: "narrator.exe", icon: "sound-on", width: 340, build: buildRead },
    { id: "pad", label: "Scratchpad", title: "scratch.bmp · Paint", icon: "pencil", width: 620, build: buildPad, resizable: true },
    { id: "a11y", label: "Accessibility", title: "access.cpl", icon: "magnifier", width: 320, build: buildA11y },
  ];
  // On phones the tabs start tucked away (one small handle) so they don't cover the page.
  const dock = Object.assign({ open: {}, pos: {}, tucked: mobile.matches }, store.get("ps_dock", {}) || {});
  const saveDock = () => store.set("ps_dock", dock);
  const wins = {};
  const tabs = {};
  let frontId = null;

  const headerBottom = () => {
    const h = document.querySelector("header");
    return (h && h.getBoundingClientRect().bottom > 0 ? h.getBoundingClientRect().bottom : 0) + 8;
  };

  function openTool(id, { focus = true, restore = false } = {}) {
    const tool = TOOLS.find((t) => t.id === id);
    if (!tool) return;
    let w = wins[id];
    if (!w) {
      const body = el("div", { class: "dock-body" });
      const minBtn = el("button", { type: "button", class: "win-x", "aria-label": `Minimise ${tool.label}`, title: "Minimise" }, "_");
      const closeBtn = el("button", { type: "button", class: "win-x", "aria-label": `Close ${tool.label}`, title: "Close" }, "×");
      const bar = el("div", { class: "win-bar" }, px(tool.icon), el("span", { class: "win-title" }, tool.title), el("span", { class: "win-btns" }, minBtn, closeBtn));
      const root = el("section", { class: "win dock-win" + (tool.resizable ? " resizable" : ""), role: "dialog", "aria-label": tool.label, tabindex: "-1", "data-tool": id, style: { "--w": tool.width + "px" } }, bar, body);
      document.body.appendChild(root);
      w = wins[id] = { root, body, tool, api: {}, x: 0, y: 0 };
      minBtn.addEventListener("click", () => minimise(id));
      closeBtn.addEventListener("click", () => closeTool(id));
      root.addEventListener("pointerdown", () => toFront(id), true);
      root.addEventListener("focusin", () => toFront(id));
      root.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !e.target.closest("select, .draw-textbox")) { e.stopPropagation(); minimise(id); tabs[id] && tabs[id].focus(); }
      });
      dragWindow(root, bar, id);
      Promise.resolve(tool.build(body, { restore, win: w })).then((api) => { w.api = api || {}; if (!w.root.classList.contains("min") && w.api.shown) w.api.shown(); });
      place(id);
    }
    // Phones show tools as bottom sheets: one at a time.
    if (mobile.matches) Object.keys(wins).forEach((k) => k !== id && !wins[k].root.classList.contains("min") && minimise(k));
    w.root.classList.remove("min");
    dock.open[id] = "open";
    saveDock();
    toFront(id);
    syncTabs();
    if (w.api.shown) w.api.shown();
    if (focus) w.root.focus({ preventScroll: true });
  }
  function minimise(id) {
    const w = wins[id];
    if (!w) return;
    w.root.classList.add("min");
    dock.open[id] = "min";
    saveDock();
    syncTabs();
    if (w.api.hidden) w.api.hidden();
  }
  function closeTool(id) {
    const w = wins[id];
    if (!w) return;
    if (w.api.destroy) w.api.destroy();
    w.root.remove();
    delete wins[id];
    delete dock.open[id];
    saveDock();
    syncTabs();
  }
  function toggle(id) {
    const w = wins[id];
    if (!w || w.root.classList.contains("min")) openTool(id);
    else if (frontId !== id) toFront(id);
    else minimise(id);
  }
  function toFront(id) {
    if (frontId === id) return;
    frontId = id;
    Object.entries(wins).forEach(([k, w]) => w.root.classList.toggle("front", k === id));
  }
  function defaultPos(id, width) {
    const i = TOOLS.findIndex((t) => t.id === id);
    return [window.innerWidth - width - 64 - i * 18, headerBottom() + 16 + i * 26];
  }
  function place(id) {
    const w = wins[id];
    if (!w || mobile.matches) return;
    const width = w.root.offsetWidth, height = w.root.offsetHeight;
    let [x, y] = dock.pos[id] || defaultPos(id, width);
    x = clamp(x, 8, Math.max(8, window.innerWidth - width - 8));
    y = clamp(y, headerBottom(), Math.max(headerBottom(), window.innerHeight - Math.min(height, 120)));
    w.x = x; w.y = y;
    w.root.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  function dragWindow(root, handle, id) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.button > 0 || e.target.closest("button") || mobile.matches) return;
      e.preventDefault();
      const w = wins[id];
      const ox = e.clientX - w.x, oy = e.clientY - w.y;
      let nx = w.x, ny = w.y, pending = false;
      handle.setPointerCapture(e.pointerId);
      root.classList.add("dragging");
      const move = (ev) => {
        nx = clamp(ev.clientX - ox, 80 - root.offsetWidth, window.innerWidth - 80);
        ny = clamp(ev.clientY - oy, headerBottom(), window.innerHeight - 32);
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; w.x = nx; w.y = ny; root.style.transform = `translate(${Math.round(nx)}px, ${Math.round(ny)}px)`; });
      };
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        root.classList.remove("dragging");
        dock.pos[id] = [Math.round(nx), Math.round(ny)];
        saveDock();
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }
  let rz = 0;
  window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => Object.keys(wins).forEach(place), 150); });

  function syncTabs() {
    TOOLS.forEach(({ id, label }) => {
      const t = tabs[id];
      if (!t) return;
      const st = wins[id] ? (wins[id].root.classList.contains("min") ? "min" : "open") : "";
      t.classList.toggle("open", st === "open");
      t.classList.toggle("min", st === "min");
      t.setAttribute("aria-expanded", st === "open" ? "true" : "false");
      t.title = st === "min" ? `${label} (minimised)` : label;
    });
  }

  function buildTabs() {
    const tuck = el("button", { type: "button", class: "dock-tuck" });
    const nav = el("nav", { class: "dock", "aria-label": "Study tools" },
      TOOLS.map((t) => (tabs[t.id] = el("button", { type: "button", class: "dock-tab", "aria-expanded": "false", onclick: () => toggle(t.id) },
        px(t.icon), el("span", { class: "dock-label" }, t.label)))),
      tuck);
    const setTucked = (on) => {
      dock.tucked = on;
      nav.classList.toggle("tucked", on);
      tuck.textContent = on ? "TOOLS" : "›";
      tuck.setAttribute("aria-label", on ? "Show study tools" : "Hide study tool tabs");
      tuck.title = on ? "Show study tools" : "Hide these tabs";
      saveDock();
    };
    tuck.addEventListener("click", () => setTucked(!dock.tucked));
    setTucked(!!dock.tucked);
    document.body.appendChild(nav);
    syncTabs();
  }

  // ===========================================================================
  // Music: Spotify embeds (no account needed), pop-out window, optional remote
  // ===========================================================================
  const STATIONS = [
    { id: "37i9dQZF1DWWQRwui0ExPn", name: "lofi beats", note: "Chill beats, barely any lyrics" },
    { id: "37i9dQZF1DWZeKCadgRdKQ", name: "Deep Focus", note: "Ambient and post-rock" },
    { id: "37i9dQZF1DX4sWSpwq3LiO", name: "Peaceful Piano", note: "Soft solo piano" },
    { id: "37i9dQZF1DX8NTLI2TtZa6", name: "Intense Studying", note: "Classical for heavy reading" },
    { id: "37i9dQZF1DX0SM0LYsmbMT", name: "Jazz Vibes", note: "Mellow instrumental jazz" },
    { id: "37i9dQZF1DX9sIqqvKsjG8", name: "Instrumental Study", note: "Focus-friendly instrumentals" },
    { id: "37i9dQZF1DX3PFzdbtx1Us", name: "Music for Concentration", note: "Calm electronic textures" },
  ];
  function parseSpotify(v) {
    const m = String(v || "").trim().match(/^(?:https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?|spotify:)(playlist|album|track|episode|show|artist)[/:]([A-Za-z0-9]{10,40})/);
    return m ? `${m[1]}/${m[2]}` : null;
  }
  const embedUrl = (src) => `https://open.spotify.com/embed/${src}?utm_source=generator&theme=0`;

  function buildMusic(body, { restore }) {
    const prefs = Object.assign({ src: "playlist/" + STATIONS[0].id, tall: false }, store.get("ps_music", {}) || {});
    if (!parseSpotify("spotify:" + prefs.src.replace("/", ":"))) prefs.src = "playlist/" + STATIONS[0].id;
    const channel = "BroadcastChannel" in window ? new BroadcastChannel("ps_music") : null;
    let popped = false, iframe = null;

    const player = el("div", { class: "music-player" });
    const nameOf = (src) => { const s = STATIONS.find((x) => "playlist/" + x.id === src); return s ? s.name : "Your link"; };
    const stations = STATIONS.map((s) => el("button", { type: "button", class: "music-station", "data-src": "playlist/" + s.id, onclick: () => play("playlist/" + s.id) },
      px("cd"), el("span", { class: "music-name" }, s.name), el("span", { class: "music-note" }, s.note)));
    const rack = el("div", { class: "music-rack", role: "group", "aria-label": "Study stations" }, stations);
    const link = el("input", { class: "input", type: "url", inputmode: "url", placeholder: "Paste a Spotify playlist, album or track link", "aria-label": "Spotify link" });
    const linkGo = () => {
      const src = parseSpotify(link.value);
      if (!src) { toast("That doesn't look like a Spotify link.", "warn"); return; }
      link.value = "";
      play(src);
    };
    link.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); linkGo(); } });
    const tallBtn = el("button", { type: "button", class: "ui-btn sm ghost", "aria-pressed": String(!!prefs.tall), onclick: () => {
      prefs.tall = !prefs.tall;
      store.set("ps_music", prefs);
      tallBtn.setAttribute("aria-pressed", String(prefs.tall));
      if (iframe) iframe.style.height = (prefs.tall ? 352 : 152) + "px";
    } }, icon("list-outline"), "Tracklist");
    const popBtn = el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => popOut() }, icon("open-outline"), "Pop out");
    const hint = el("p", { class: "dock-hint" }, "Changing pages stops the music here. Pop it out into its own little window to keep it playing while you move around. Without a Spotify login you'll hear 30-second previews.");

    function mark() { stations.forEach((b) => b.classList.toggle("on", b.dataset.src === prefs.src)); }
    function play(src) {
      prefs.src = src;
      store.set("ps_music", prefs);
      mark();
      if (popped && !POPOUT) { channel.postMessage({ t: "play", src }); return; }
      iframe = el("iframe", {
        class: "music-embed", src: embedUrl(src), title: "Spotify player: " + nameOf(src), loading: "lazy",
        allow: "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture",
        style: { height: (prefs.tall ? 352 : 152) + "px" },
      });
      PS.fill(player, iframe);
    }
    function idle() {
      iframe = null;
      PS.fill(player, el("button", { type: "button", class: "music-load", onclick: () => play(prefs.src) }, px("cd"),
        el("span", null, el("strong", null, "Load the player"), el("small", null, nameOf(prefs.src)))));
    }
    function away() {
      iframe = null;
      PS.fill(player, el("button", { type: "button", class: "music-away", onclick: () => focusPopout() }, px("cd"),
        el("span", null, el("strong", null, "Playing in the pop-out window"), el("small", null, "Pick a station here to switch · click to show it"))));
    }
    function setPopped(on) {
      if (POPOUT || popped === on) return;
      popped = on;
      popBtn.hidden = tallBtn.hidden = hint.hidden = on;
      on ? away() : idle();
    }
    function popOut() {
      const w = window.open(`player.php?src=${encodeURIComponent(prefs.src)}`, "ps_player", "popup,width=420,height=640");
      if (!w) { toast("Your browser blocked the pop-out. Allow pop-ups for this site and try again.", "warn"); return; }
      setPopped(true);
    }
    function focusPopout() {
      const w = window.open("", "ps_player");
      if (w && (!w.location || w.location.href === "about:blank")) w.location = `player.php?src=${encodeURIComponent(prefs.src)}`;
      if (w) w.focus();
    }
    if (channel) {
      channel.onmessage = ({ data }) => {
        if (!data) return;
        if (POPOUT) {
          if (data.t === "ping") channel.postMessage({ t: "here", src: prefs.src });
          else if (data.t === "play" && data.src) { play(data.src); window.focus(); }
        } else {
          if (data.t === "here") { setPopped(true); if (data.src) { prefs.src = data.src; mark(); } }
          else if (data.t === "bye") setPopped(false);
          else if (data.t === "now" && data.src) { prefs.src = data.src; mark(); }
        }
      };
      if (POPOUT) {
        channel.postMessage({ t: "here", src: prefs.src });
        window.addEventListener("pagehide", () => channel.postMessage({ t: "bye" }));
      } else channel.postMessage({ t: "ping" });
    }

    const remote = PS.state.spotify ? el("div", { class: "music-remote" }) : null;
    PS.add(body,
      player,
      el("span", { class: "dock-label" }, "Study stations"), rack,
      el("div", { class: "dock-row" }, el("div", { style: { flex: "1", minWidth: "0" } }, link), el("button", { type: "button", class: "ui-btn sm", onclick: linkGo }, "Play")),
      POPOUT ? null : el("div", { class: "dock-row" }, popBtn, tallBtn),
      POPOUT ? null : hint,
      remote);
    mark();
    // A restored window waits for a click: autoplay is blocked after navigation anyway, and the embed is the heaviest thing on the page.
    if (POPOUT) {
      const q = parseSpotify("spotify:" + String(new URLSearchParams(location.search).get("src") || "").replace("/", ":"));
      play(q || prefs.src);
      if (channel) channel.postMessage({ t: "now", src: prefs.src });
    } else if (restore) idle();
    else play(prefs.src);

    if (remote) {
      const start = () => loadScript("assets/js/spotify.js").then(() => window.PSSpotify.mount(remote, { onPlay: (src) => play(src) })).catch((e) => toast(e.message, "warn"));
      if (store.get("ps_spotify", null)) start();
      else PS.add(remote, el("span", { class: "dock-label" }, "Your Spotify"),
        el("p", { class: "dock-hint" }, "Connect to see what's playing on your phone or laptop and control it from here (controls need Spotify Premium)."),
        el("div", null, el("button", { type: "button", class: "ui-btn sm", onclick: start }, icon("link-outline"), "Connect Spotify")));
    }
    return { destroy: () => { if (channel) channel.close(); } };
  }

  // ===========================================================================
  // Sticky notes: a board in the window, plus notes pinned on top of any page
  // ===========================================================================
  const NOTE_COLORS = [["#f7e48b", "Yellow"], ["#f4c7c3", "Pink"], ["#cfe8c9", "Mint"], ["#c9dcf0", "Blue"], ["#eadbb5", "Manila"]];
  const notes = {
    key: "ps_sticky_" + UID,
    data: { t: 0, list: [] },
    views: new Map(), // id → {card, pin}
    board: null,
    load() {
      const d = store.get(this.key, null);
      if (d && Array.isArray(d.list)) this.data = { t: d.t || 0, list: d.list.filter((n) => n && n.id && typeof n.text === "string").slice(0, 40) };
    },
    save() {
      this.data.t = Date.now();
      store.set(this.key, this.data);
      if (!PS.state.loggedIn) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => PS.api.post("api/store.php", { name: "sticky", value: JSON.stringify(this.data) }).catch(() => {}), 1200);
    },
    async sync() {
      if (!PS.state.loggedIn) return;
      try {
        const res = await PS.api.get("api/store.php?name=sticky");
        const remote = res.value ? JSON.parse(res.value) : null;
        if (remote && Array.isArray(remote.list) && (remote.t || 0) > (this.data.t || 0)) {
          this.data = { t: remote.t, list: remote.list.slice(0, 40) };
          store.set(this.key, this.data);
          this.renderAll();
        } else if (this.data.list.length && (!remote || (remote.t || 0) < this.data.t)) {
          PS.api.post("api/store.php", { name: "sticky", value: JSON.stringify(this.data) }).catch(() => {});
        }
        try { sessionStorage.setItem("ps_sticky_synced", "1"); } catch (_) { /* ignore */ }
      } catch (_) { /* offline: keep local copy */ }
    },
    find(id) { return this.data.list.find((n) => n.id === id); },
    add() {
      if (this.data.list.length >= 40) { toast("That's a lot of stickies. Delete a few first.", "warn"); return null; }
      const n = { id: Math.random().toString(36).slice(2, 10), text: "", color: NOTE_COLORS[this.data.list.length % NOTE_COLORS.length][0], pinned: false, x: null, y: null, r: +(Math.random() * 3 - 1.5).toFixed(1) };
      this.data.list.unshift(n);
      this.save();
      this.renderAll();
      return n;
    },
    remove(id) {
      this.data.list = this.data.list.filter((n) => n.id !== id);
      this.save();
      this.renderAll();
    },
    update(id, patch, from) {
      const n = this.find(id);
      if (!n) return;
      Object.assign(n, patch);
      this.save();
      const v = this.views.get(id) || {};
      if ("text" in patch) [v.card, v.pin].forEach((x) => { if (x && x !== from) { const ta = x.querySelector("textarea"); if (ta && document.activeElement !== ta) ta.value = n.text; } });
      if ("color" in patch) [v.card, v.pin].forEach((x) => x && x.style.setProperty("--c", n.color));
      if ("pinned" in patch) this.renderAll();
    },
    renderAll() {
      this.views.forEach((v) => v.pin && v.pin.remove());
      this.views = new Map();
      if (this.board) {
        PS.fill(this.board, el("button", { type: "button", class: "note-add", onclick: () => { const n = this.add(); n && requestAnimationFrame(() => this.views.get(n.id)?.card?.querySelector("textarea")?.focus()); } }, px("sticky"), "New note"),
          this.data.list.map((n) => this.card(n)));
      }
      this.data.list.filter((n) => n.pinned).forEach((n) => this.pin(n));
    },
    tools(n, root) {
      const colorBtn = el("button", { type: "button", class: "note-btn", title: "Change colour", "aria-label": "Change colour", onclick: () => {
        const i = NOTE_COLORS.findIndex(([c]) => c === n.color);
        this.update(n.id, { color: NOTE_COLORS[(i + 1) % NOTE_COLORS.length][0] });
      } }, el("span", { class: "note-dot" }));
      const pinBtn = el("button", { type: "button", class: "note-btn", title: n.pinned ? "Unpin from the screen" : "Pin on top of every page", "aria-label": n.pinned ? "Unpin" : "Pin to screen", "aria-pressed": String(!!n.pinned), onclick: () => this.update(n.id, { pinned: !n.pinned }) }, icon(n.pinned ? "pin" : "pin-outline"));
      const readBtn = PS.readButton(() => n.text, { label: "Read this note" });
      readBtn.className = "note-btn";
      const delBtn = el("button", { type: "button", class: "note-btn", title: "Delete note", "aria-label": "Delete note", onclick: () => {
        if (n.text.trim() && !window.confirm("Delete this note?")) return;
        this.remove(n.id);
      } }, icon("trash-outline"));
      return el("div", { class: "note-tools" }, colorBtn, pinBtn, readBtn, el("span", { class: "grow" }), delBtn);
    },
    textarea(n, root) {
      const ta = el("textarea", { maxlength: "1200", placeholder: "Jot it down…", "aria-label": "Note text", spellcheck: "true" });
      ta.value = n.text;
      ta.addEventListener("input", () => this.update(n.id, { text: ta.value }, root));
      ta.addEventListener("keydown", (e) => e.stopPropagation()); // don't trigger page shortcuts
      return ta;
    },
    card(n) {
      const card = el("div", { class: "note-card", style: { "--c": n.color } });
      PS.add(card, this.textarea(n, card), this.tools(n, card));
      this.views.set(n.id, { ...(this.views.get(n.id) || {}), card });
      return card;
    },
    pin(n) {
      const pin = el("div", { class: "sticky-pin", role: "note", style: { "--c": n.color, "--r": (n.r || -1) + "deg" } });
      const unpin = el("button", { type: "button", class: "note-btn", title: "Unpin", "aria-label": "Unpin note", onclick: () => this.update(n.id, { pinned: false }) }, "×");
      const tape = el("div", { class: "sticky-tape" }, unpin);
      PS.add(pin, tape, this.textarea(n, pin));
      document.body.appendChild(pin);
      const w = pin.offsetWidth || 210;
      let x = n.x == null ? window.innerWidth - w - 80 - (this.views.size % 4) * 24 : n.x;
      let y = n.y == null ? headerBottom() + 30 + (this.views.size % 4) * 30 : n.y;
      const set = () => { x = clamp(x, 0, window.innerWidth - 60); y = clamp(y, headerBottom() - 8, window.innerHeight - 40); pin.style.setProperty("--x", Math.round(x) + "px"); pin.style.setProperty("--y", Math.round(y) + "px"); };
      set();
      tape.addEventListener("pointerdown", (e) => {
        if (e.button > 0 || e.target.closest("button")) return;
        e.preventDefault();
        const ox = e.clientX - x, oy = e.clientY - y;
        let pending = false;
        tape.setPointerCapture(e.pointerId);
        pin.classList.add("dragging");
        const move = (ev) => { x = ev.clientX - ox; y = ev.clientY - oy; if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; set(); }); } };
        const up = () => { tape.removeEventListener("pointermove", move); tape.removeEventListener("pointerup", up); pin.classList.remove("dragging"); this.update(n.id, { x: Math.round(x), y: Math.round(y) }); };
        tape.addEventListener("pointermove", move);
        tape.addEventListener("pointerup", up);
        tape.addEventListener("pointercancel", up);
      });
      this.views.set(n.id, { ...(this.views.get(n.id) || {}), pin });
    },
  };

  function buildNotes(body) {
    notes.board = el("div", { class: "notes-grid" });
    PS.add(body, notes.board, el("p", { class: "dock-hint" }, PS.state.loggedIn ? "Notes save to your account. Pin one to keep it on screen on every page." : "Notes save in this browser. Log in to keep them across devices. Pin one to keep it on screen on every page."));
    notes.renderAll();
    if (PS.state.loggedIn) notes.sync();
    return { destroy: () => { notes.board = null; } };
  }

  // ===========================================================================
  // Read aloud: selection, pasted text or the whole page; voice + speed
  // ===========================================================================
  function selectionText() {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || !sel.rangeCount) return "";
    // Typeset math is read from its source (e.g. "x squared"), not its rendered glyphs.
    const box = document.createElement("div");
    for (let i = 0; i < sel.rangeCount; i++) box.appendChild(sel.getRangeAt(i).cloneContents());
    if (!box.querySelector(".math, .katex, sup.math-sup")) return String(sel).trim();
    box.querySelectorAll(".katex").forEach((k) => { if (!k.closest(".math")) k.remove(); }); // part of a formula: skip the glyphs
    const spoken = PS.math.speakNode(box);
    return (spoken.textContent || "").replace(/\s+/g, " ").trim();
  }
  function pageText() {
    const main = document.querySelector("main") || document.body;
    const clone = PS.math.speakNode(main);
    clone.querySelectorAll("script, style, nav, button, select, textarea, input, [aria-hidden='true'], .dock, .dock-win, .sticky-pin, .sr-only").forEach((n) => n.remove());
    return (clone.innerText || clone.textContent || "").replace(/\n{2,}/g, "\n").trim();
  }
  function buildRead(body) {
    const v = PS.voice;
    const box = el("textarea", { class: "textarea", rows: "4", placeholder: "Paste text here, or select text anywhere on the page and press Read selection (Alt+R).", "aria-label": "Text to read aloud" });
    box.addEventListener("keydown", (e) => e.stopPropagation());
    const playBtn = el("button", { type: "button", class: "ui-btn sm primary", onclick: () => {
      const t = selectionText() || box.value.trim();
      if (!t) { toast("Select some text on the page or paste it in the box.", "info"); return; }
      v.speak(t);
    } }, icon("play"), "Read selection");
    const boxBtn = el("button", { type: "button", class: "ui-btn sm", onclick: () => box.value.trim() ? v.speak(box.value) : box.focus() }, icon("document-text-outline"), "Read box");
    const pageBtn = el("button", { type: "button", class: "ui-btn sm", onclick: () => v.speak(pageText()) }, icon("reader-outline"), "Read page");
    const stopBtn = el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => v.stop(), disabled: true }, icon("stop"), "Stop");
    const onVoice = (e) => { stopBtn.disabled = !e.detail.speaking; };
    document.addEventListener("ps:voice", onVoice);

    const p = v.prefs();
    const engineSeg = el("div", { class: "dock-seg", role: "group", "aria-label": "Voice engine" });
    const voiceSel = el("select", { class: "select", "aria-label": "Voice" });
    const rate = el("input", { type: "range", min: "0.7", max: "1.2", step: "0.05", value: String(p.rate), "aria-label": "Speed", style: { flex: "1" } });
    const rateOut = el("output", { class: "draw-val" }, p.rate.toFixed(2) + "×");
    const auto = el("input", { type: "checkbox" });
    auto.checked = !!p.autoRead;
    const quota = el("p", { class: "dock-hint" });

    function engines() {
      const cur = v.prefs().engine === "browser" || !PS.state.voice ? "browser" : "ai";
      const opts = PS.state.voice ? [["ai", "AI voice"], ["browser", "Browser voice"]] : [["browser", "Browser voice"]];
      PS.fill(engineSeg, opts.map(([k, label]) => el("button", { type: "button", "aria-pressed": String(cur === k), onclick: () => { v.setPrefs({ engine: k === "ai" ? "auto" : "browser" }); engines(); voices(); } }, label)));
    }
    let aiVoices = null;
    async function voices() {
      const ai = v.usesAi();
      if (ai) {
        if (!aiVoices) {
          PS.fill(voiceSel, el("option", null, "Loading voices…"));
          try {
            const res = await PS.api.get("api/voice.php?action=voices");
            aiVoices = res.voices || [];
            if (!v.prefs().voice && res.default) v.setPrefs({ voice: res.default });
          } catch (e) { aiVoices = []; }
        }
        const cur = v.prefs().voice;
        PS.fill(voiceSel, aiVoices.length ? aiVoices.map((x) => el("option", { value: x.id, selected: x.id === cur }, x.name + (x.accent ? ` · ${x.accent}` : ""))) : el("option", { value: "" }, "Default voice"));
        PS.api.get("api/voice.php?action=status").then((s) => {
          if (s.remaining) quota.textContent = `AI voice today: ${s.remaining.chars.toLocaleString()} characters left. Cards you've already heard replay for free.`;
        }).catch(() => {});
      } else {
        const list = v.browserVoices();
        const lang = (navigator.language || "en").slice(0, 2);
        const sorted = [...list].sort((a, b) => (b.lang.startsWith(lang) - a.lang.startsWith(lang)) || a.name.localeCompare(b.name));
        const cur = v.prefs().browserVoice;
        PS.fill(voiceSel, el("option", { value: "" }, "System default"), sorted.slice(0, 60).map((x) => el("option", { value: x.voiceURI, selected: x.voiceURI === cur }, `${x.name} (${x.lang})`)));
        quota.textContent = list.length ? "Uses the voices built into your device. Free and offline." : "Your browser has no built-in voices.";
      }
    }
    voiceSel.addEventListener("change", () => v.setPrefs(v.usesAi() ? { voice: voiceSel.value } : { browserVoice: voiceSel.value }));
    rate.addEventListener("input", () => { rateOut.textContent = (+rate.value).toFixed(2) + "×"; });
    rate.addEventListener("change", () => v.setPrefs({ rate: +rate.value }));
    auto.addEventListener("change", () => v.setPrefs({ autoRead: auto.checked }));
    const onVoices = () => !v.usesAi() && voices();
    document.addEventListener("ps:voice", onVoices);

    PS.add(body,
      box,
      el("div", { class: "dock-row" }, playBtn, boxBtn, pageBtn, stopBtn),
      el("div", { class: "dock-row between" }, el("span", { class: "dock-label" }, "Voice"), engineSeg),
      voiceSel,
      el("label", { class: "dock-row" }, el("span", { class: "dock-label" }, "Speed"), rate, rateOut),
      el("label", { class: "switch" }, auto, el("span", { class: "track", "aria-hidden": "true" }), el("span", null, "Read flashcards aloud in study sessions")),
      quota,
      el("p", { class: "dock-hint" }, "Shortcut: select text and press ", el("span", { class: "kbd" }, "Alt"), " + ", el("span", { class: "kbd" }, "R"), ". Press it again to stop."));
    engines();
    voices();
    return { destroy: () => { document.removeEventListener("ps:voice", onVoice); document.removeEventListener("ps:voice", onVoices); } };
  }

  // ===========================================================================
  // Scratchpad: the paint program, kept between pages
  // ===========================================================================
  async function buildPad(body) {
    PS.add(body, el("p", { class: "dock-hint" }, "Loading Paint…"));
    try {
      if (!window.PSDraw) await loadScript("assets/js/draw.js");
    } catch (e) {
      PS.fill(body, el("p", { class: "dock-hint" }, "Couldn't load the scratchpad. Check your connection and try again."));
      return {};
    }
    PS.fill(body);
    const pad = window.PSDraw.create(body, { width: 1000, height: 640, storageKey: "ps_pad_" + UID, compact: true });
    return { shown: () => pad.refresh(), destroy: () => pad.destroy() };
  }

  // ===========================================================================
  // Accessibility: text size, legible font, contrast, motion, spacing, ruler
  // ===========================================================================
  const A11Y_KEY = "ps_a11y";
  const FONT_HREF = "https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&display=swap";
  let ruler = null;
  function a11yPrefs() { return Object.assign({ scale: 1, font: false, contrast: false, motion: false, spacing: false, links: false, ruler: false }, store.get(A11Y_KEY, {}) || {}); }
  function applyA11y(a) {
    const r = document.documentElement;
    r.style.setProperty("--a11y-scale", String(a.scale || 1));
    r.classList.toggle("a11y-font", !!a.font);
    r.classList.toggle("a11y-contrast", !!a.contrast);
    r.classList.toggle("a11y-reduce-motion", !!a.motion);
    r.classList.toggle("a11y-spacing", !!a.spacing);
    r.classList.toggle("a11y-links", !!a.links);
    if (a.font && !document.querySelector("link[data-a11y-font]")) document.head.appendChild(el("link", { rel: "stylesheet", href: FONT_HREF, "data-a11y-font": "1" }));
    setRuler(!!a.ruler);
  }
  function setRuler(on) {
    if (on === !!ruler) return;
    if (!on) { ruler.remove(); window.removeEventListener("pointermove", ruler._move); ruler = null; return; }
    ruler = el("div", { class: "a11y-ruler", "aria-hidden": "true" });
    document.body.appendChild(ruler);
    let y = window.innerHeight / 2, pending = false;
    const draw = () => { pending = false; ruler.style.transform = `translateY(${Math.round(y - ruler.offsetHeight / 2)}px)`; };
    ruler._move = (e) => { y = e.clientY; if (!pending) { pending = true; requestAnimationFrame(draw); } };
    window.addEventListener("pointermove", ruler._move, { passive: true });
    draw();
  }
  function buildA11y(body) {
    let a = a11yPrefs();
    const set = (patch) => { a = { ...a, ...patch }; store.set(A11Y_KEY, a); applyA11y(a); };
    const SIZES = [0.9, 1, 1.12, 1.25, 1.4];
    const out = el("output", null);
    const showSize = () => (out.textContent = Math.round(a.scale * 100) + "%");
    const step = (d) => { const i = clamp(SIZES.indexOf(SIZES.reduce((p, c) => (Math.abs(c - a.scale) < Math.abs(p - a.scale) ? c : p))) + d, 0, SIZES.length - 1); set({ scale: SIZES[i] }); showSize(); };
    showSize();
    const toggleRow = (key, title, desc) => {
      const cb = el("input", { type: "checkbox" });
      cb.checked = !!a[key];
      cb.addEventListener("change", () => set({ [key]: cb.checked }));
      return el("label", { class: "a11y-row" }, el("span", null, title, el("small", null, desc)), el("span", { class: "switch" }, cb, el("span", { class: "track", "aria-hidden": "true" })));
    };
    PS.add(body,
      el("div", { class: "a11y-row" }, el("span", null, "Text size", el("small", null, "Scales text across the site")),
        el("span", { class: "a11y-size" },
          el("button", { type: "button", class: "ui-btn sm ghost", "aria-label": "Smaller text", onclick: () => step(-1) }, "A−"), out,
          el("button", { type: "button", class: "ui-btn sm ghost", "aria-label": "Larger text", onclick: () => step(1) }, "A+"))),
      toggleRow("font", "Legible font", "Atkinson Hyperlegible, designed for low vision"),
      toggleRow("spacing", "Roomier text", "More space between letters, words and lines"),
      toggleRow("contrast", "High contrast", "Plain backgrounds, black and white text"),
      toggleRow("links", "Underline links", "Make every link easy to spot"),
      toggleRow("motion", "Reduce motion", "Turn off animations and moving backgrounds"),
      toggleRow("ruler", "Reading ruler", "A band that follows your pointer and dims the rest"),
      el("div", { class: "dock-row between" }, el("span", { class: "dock-hint" }, "Saved in this browser."),
        el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => { store.remove(A11Y_KEY); applyA11y(a11yPrefs()); closeTool("a11y"); openTool("a11y"); } }, icon("refresh-outline"), "Reset")));
    return {};
  }

  // ===========================================================================
  // Boot
  // ===========================================================================
  applyA11y(a11yPrefs());

  // Alt+R reads the selection aloud (again to stop) on every page.
  document.addEventListener("keydown", (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== "KeyR") return;
    e.preventDefault();
    if (PS.voice.speaking()) { PS.voice.stop(); return; }
    const t = selectionText();
    if (t) PS.voice.speak(t);
    else toast("Select some text first, then press Alt+R.", "info");
  });

  if (POPOUT) {
    const host = document.querySelector("[data-popout-player]");
    if (host) buildMusic(host, { restore: false });
    return;
  }

  notes.load();
  notes.renderAll();
  buildTabs();
  const restore = () => {
    const open = Object.entries(dock.open);
    const lastOpen = open.filter(([, st]) => st === "open").map(([id]) => id).pop();
    open.forEach(([id, st]) => {
      if (st === "open" && (!mobile.matches || id === lastOpen)) openTool(id, { focus: false, restore: true });
      else if (st === "open") tabs[id] && tabs[id].classList.add("min");
      else if (st === "min") { /* built on demand; the tab shows it as minimised */ tabs[id] && tabs[id].classList.add("min"); }
    });
    try {
      if (PS.state.loggedIn && !sessionStorage.getItem("ps_sticky_synced")) notes.sync();
    } catch (_) { /* ignore */ }
  };
  ("requestIdleCallback" in window ? (fn) => requestIdleCallback(fn, { timeout: 1500 }) : (fn) => setTimeout(fn, 200))(restore);

  /** Pages can add their own tool (the session page adds the Tutor). */
  function addTool(tool) {
    if (!tool || TOOLS.some((t) => t.id === tool.id)) return;
    TOOLS.push(tool);
    const nav = document.querySelector(".dock");
    if (!nav) return;
    tabs[tool.id] = el("button", { type: "button", class: "dock-tab", "aria-expanded": "false", onclick: () => toggle(tool.id) }, px(tool.icon), el("span", { class: "dock-label" }, tool.label));
    nav.insertBefore(tabs[tool.id], nav.querySelector(".dock-tuck"));
    if (dock.open[tool.id] === "open") openTool(tool.id, { focus: false, restore: true });
    syncTabs();
  }

  window.PSDock = { open: openTool, close: closeTool, minimise, addTool };
})();
