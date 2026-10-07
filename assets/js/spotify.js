/**
 * Spotify remote for the Music tool (optional; needs SPOTIFY_CLIENT_ID).
 *
 * Authorization Code + PKCE in the browser: no client secret, and the tokens
 * stay in this browser's localStorage. It shows what's playing on the
 * student's own Spotify (phone, laptop, speaker), lets them switch device and
 * pick one of their playlists. Spotify only allows playback control on Premium
 * accounts; everyone can still open their playlists in the embedded player.
 * Loaded on demand by dock.js, and by spotify_callback.php to finish sign-in.
 */
(function () {
  "use strict";
  const { el, icon, store, toast } = PS;
  const cfg = PS.state.spotify;
  const KEY = "ps_spotify";
  const SCOPES = "user-read-playback-state user-modify-playback-state user-read-currently-playing playlist-read-private";
  const AUTH = "https://accounts.spotify.com/authorize";
  const TOKEN = "https://accounts.spotify.com/api/token";
  const API = "https://api.spotify.com/v1";

  class SpotifyError extends Error {
    constructor(message, status = 0, reason = "") { super(message); this.status = status; this.reason = reason; }
  }
  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const randomString = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a).slice(0, n); };
  const form = (o) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o) });

  // ---- Sign-in -----------------------------------------------------------------
  async function login() {
    if (!cfg) return;
    if (location.hostname === "localhost") {
      toast(`Spotify only accepts 127.0.0.1 for local sign-in. Open http://127.0.0.1${location.port ? ":" + location.port : ""} and connect from there.`, "warn", { duration: 10000 });
      return;
    }
    if (!window.crypto || !crypto.subtle) { toast("Spotify sign-in needs a secure connection (https, or 127.0.0.1 locally).", "warn"); return; }
    const verifier = randomString(64);
    const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    const state = randomString(16);
    const back = (location.pathname.split("/").pop() || "home.php") + location.search;
    store.set("ps_spotify_pkce", { verifier, state, back, t: Date.now() });
    location.href = AUTH + "?" + new URLSearchParams({
      response_type: "code", client_id: cfg.clientId, scope: SCOPES,
      code_challenge_method: "S256", code_challenge: challenge, redirect_uri: cfg.redirect, state,
    });
  }

  async function finishLogin(box) {
    const q = new URLSearchParams(location.search);
    const saved = store.get("ps_spotify_pkce", null);
    store.remove("ps_spotify_pkce");
    const back = saved && /^[\w.-]+\.php(\?[^#]*)?$/.test(saved.back) ? saved.back : "home.php";
    const say = (msg, retry) => PS.fill(box, el("p", null, el("strong", null, msg)),
      el("p", { class: "row" }, el("a", { class: "ui-btn sm", href: back }, "Go back"), retry ? el("button", { type: "button", class: "ui-btn sm ghost", onclick: login }, "Try again") : null));
    if (!cfg) { say("Spotify isn't set up on this server."); return; }
    if (q.get("error")) { say(q.get("error") === "access_denied" ? "Spotify sign-in was cancelled." : "Spotify sign-in failed.", true); return; }
    if (!saved || !q.get("code") || q.get("state") !== saved.state || Date.now() - saved.t > 15 * 60 * 1000) { say("That sign-in link has expired.", true); return; }
    try {
      const res = await fetch(TOKEN, form({ grant_type: "authorization_code", code: q.get("code"), redirect_uri: cfg.redirect, client_id: cfg.clientId, code_verifier: saved.verifier }));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new SpotifyError(data.error_description || "Spotify didn't accept the sign-in.", res.status);
      saveTokens(data);
      const dock = store.get("ps_dock", {}) || {};
      dock.open = { ...(dock.open || {}), music: "open" };
      store.set("ps_dock", dock);
      location.replace(back);
    } catch (e) {
      say(/registered/i.test(e.message)
        ? "This Spotify account isn't on the app's user list yet. Spotify limits developer apps to a few approved users; ask the site owner to add you."
        : e.message, true);
    }
  }

  // ---- Tokens + API -------------------------------------------------------------
  const tokens = () => store.get(KEY, null);
  function saveTokens(d) {
    const old = tokens() || {};
    store.set(KEY, { access: d.access_token, refresh: d.refresh_token || old.refresh, exp: Date.now() + ((d.expires_in || 3600) - 60) * 1000 });
  }
  let refreshing = null;
  async function accessToken() {
    const t = tokens();
    if (!t) throw new SpotifyError("Not connected.", 401, "signed-out");
    if (Date.now() < t.exp) return t.access;
    refreshing = refreshing || (async () => {
      const res = await fetch(TOKEN, form({ grant_type: "refresh_token", refresh_token: t.refresh, client_id: cfg.clientId }));
      if (!res.ok) { store.remove(KEY); throw new SpotifyError("Spotify signed you out. Connect again.", 401, "signed-out"); }
      saveTokens(await res.json());
      return tokens().access;
    })().finally(() => (refreshing = null));
    return refreshing;
  }
  async function api(method, path, body) {
    const res = await fetch(API + path, {
      method,
      headers: { Authorization: "Bearer " + (await accessToken()), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204 || res.status === 202) return null;
    const data = await res.json().catch(() => null);
    if (res.ok) return data;
    const reason = (data && data.error && (data.error.reason || "")) || "";
    const msg = (data && data.error && data.error.message) || `Spotify had a problem (error ${res.status}). Try again.`;
    if (res.status === 401) store.remove(KEY);
    throw new SpotifyError(msg, res.status, reason);
  }
  function explain(e) {
    if (e.reason === "PREMIUM_REQUIRED" || (e.status === 403 && /premium/i.test(e.message))) return "Spotify only lets Premium accounts control playback from other apps. You can still open your playlists in the player above.";
    if (e.reason === "NO_ACTIVE_DEVICE" || e.status === 404) return "Nothing's playing yet. Open Spotify on your phone or computer, start any song, then try again.";
    if (e.status === 403 && /registered/i.test(e.message)) return "This Spotify account isn't on the app's user list yet. Ask the site owner to add you in the Spotify dashboard.";
    if (e.status === 429) return "Spotify is getting too many requests. Wait a minute, then try again.";
    if (e.status === 401) return "Spotify signed you out. Connect again.";
    return e.message || "Spotify didn't respond.";
  }
  const safeImg = (url) => (typeof url === "string" && /^https:\/\/[a-z0-9.-]+\.(scdn\.co|spotifycdn\.com)\/[\w/.-]+$/i.test(url) ? url : "");

  // ---- Remote UI ------------------------------------------------------------------
  function mount(root, { onPlay } = {}) {
    const art = el("div", { class: "sp-art", "aria-hidden": "true" });
    const title = el("div", { class: "sp-title" }, "Nothing playing");
    const artist = el("div", { class: "sp-artist" }, "Start Spotify on any device");
    const playBtn = el("button", { type: "button", class: "ui-btn sm icon", "aria-label": "Play or pause", onclick: () => control(state && state.is_playing ? ["PUT", "/me/player/pause"] : ["PUT", "/me/player/play"]) }, icon("play"));
    const prevBtn = el("button", { type: "button", class: "ui-btn sm icon", "aria-label": "Previous track", onclick: () => control(["POST", "/me/player/previous"]) }, icon("play-skip-back"));
    const nextBtn = el("button", { type: "button", class: "ui-btn sm icon", "aria-label": "Next track", onclick: () => control(["POST", "/me/player/next"]) }, icon("play-skip-forward"));
    const vol = el("input", { type: "range", min: "0", max: "100", step: "5", "aria-label": "Volume", style: { flex: "1", minWidth: "60px" } });
    const devices = el("select", { class: "select", "aria-label": "Play on device" });
    const status = el("p", { class: "dock-hint", role: "status" });
    const lists = el("div", { class: "sp-list" });
    const listsBox = el("details", null, el("summary", { class: "dock-label" }, "Your playlists"), lists);
    const disconnect = el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => { store.remove(KEY); stopPolling(); PS.fill(root); mountSignedOut(root, onPlay); } }, "Disconnect");
    PS.fill(root,
      el("div", { class: "dock-row between" }, el("span", { class: "dock-label" }, "Your Spotify"), disconnect),
      el("div", { class: "sp-now" }, art, el("div", { style: { minWidth: "0" } }, title, artist)),
      el("div", { class: "sp-controls" }, prevBtn, playBtn, nextBtn, icon("volume-low-outline"), vol),
      devices, listsBox, status);

    let state = null, timer = 0, volT = 0;
    const visible = () => root.isConnected && !document.hidden && !root.closest(".dock-win.min");
    async function refresh() {
      if (!root.isConnected) { stopPolling(); return; }
      if (!visible()) return;
      try {
        state = await api("GET", "/me/player?additional_types=episode");
        render();
      } catch (e) {
        if (e.status === 401) { stopPolling(); PS.fill(root); mountSignedOut(root, onPlay); return; }
        status.textContent = explain(e);
      }
    }
    function render() {
      const item = state && state.item;
      if (!item) {
        title.textContent = "Nothing playing";
        artist.textContent = "Start Spotify on any device";
        art.style.backgroundImage = "";
      } else {
        title.textContent = item.name || "Unknown";
        const who = item.artists ? item.artists.map((a) => a.name).join(", ") : item.show ? item.show.name : "";
        artist.textContent = who + (state.device ? ` · on ${state.device.name}` : "");
        const imgs = (item.album && item.album.images) || item.images || [];
        const src = safeImg(imgs.length ? imgs[imgs.length > 1 ? 1 : 0].url : "");
        art.style.backgroundImage = src ? `url("${src}")` : "";
      }
      PS.fill(playBtn, icon(state && state.is_playing ? "pause" : "play"));
      if (state && state.device && document.activeElement !== vol && state.device.volume_percent != null) vol.value = state.device.volume_percent;
      status.textContent = "";
    }
    async function control([method, path, body]) {
      try {
        await api(method, path, body);
        setTimeout(refresh, 450);
      } catch (e) { status.textContent = explain(e); }
    }
    vol.addEventListener("input", () => { clearTimeout(volT); volT = setTimeout(() => control(["PUT", `/me/player/volume?volume_percent=${vol.value}`]), 250); });
    async function loadDevices() {
      try {
        const d = await api("GET", "/me/player/devices");
        const list = (d && d.devices) || [];
        PS.fill(devices, el("option", { value: "" }, list.length ? "Play on…" : "No devices: open Spotify somewhere"),
          list.map((x) => el("option", { value: x.id || "", selected: !!x.is_active, disabled: !!x.is_restricted }, `${x.name} (${(x.type || "").toLowerCase()})`)));
      } catch (e) { status.textContent = explain(e); }
    }
    devices.addEventListener("focus", loadDevices);
    devices.addEventListener("change", () => devices.value && control(["PUT", "/me/player", { device_ids: [devices.value], play: true }]));
    async function loadPlaylists() {
      try {
        const d = await api("GET", "/me/playlists?limit=30");
        const items = ((d && d.items) || []).filter((p) => p && p.id);
        PS.fill(lists, items.length ? items.map((p) => {
          const img = safeImg(p.images && p.images.length ? p.images[p.images.length - 1].url : "");
          return el("div", { class: "dock-row", style: { gap: "4px", flexWrap: "nowrap" } },
            el("button", { type: "button", style: { flex: "1", minWidth: "0" }, title: "Open in the player", onclick: () => onPlay && onPlay("playlist/" + p.id) },
              img ? el("img", { src: img, alt: "", loading: "lazy" }) : el("span", { class: "sp-art", style: { width: "28px", height: "28px" } }),
              el("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, p.name || "Playlist")),
            el("button", { type: "button", title: "Play on your Spotify device (Premium)", "aria-label": `Play ${p.name} on your device`, onclick: () => control(["PUT", "/me/player/play", { context_uri: p.uri }]) }, icon("phone-portrait-outline")));
        }) : el("p", { class: "dock-hint" }, "No playlists found on this account."));
      } catch (e) { PS.fill(lists, el("p", { class: "dock-hint" }, explain(e))); }
    }
    listsBox.addEventListener("toggle", () => listsBox.open && !lists.childElementCount && loadPlaylists());

    function startPolling() { stopPolling(); refresh(); timer = setInterval(refresh, 5000); }
    function stopPolling() { clearInterval(timer); timer = 0; }
    document.addEventListener("visibilitychange", () => !document.hidden && root.isConnected && timer && refresh());
    startPolling();
  }

  function mountSignedOut(root, onPlay) {
    PS.add(root, el("span", { class: "dock-label" }, "Your Spotify"),
      el("p", { class: "dock-hint" }, "Connect to see what's playing on your phone or laptop and control it from here (controls need Spotify Premium)."),
      el("div", null, el("button", { type: "button", class: "ui-btn sm", onclick: login }, icon("link-outline"), "Connect Spotify")));
  }

  window.PSSpotify = {
    mount(root, opts = {}) {
      if (!cfg) return;
      if (tokens()) mount(root, opts);
      else { PS.fill(root); mountSignedOut(root, opts.onPlay); login(); }
    },
    connected: () => !!tokens(),
    login,
  };

  const cb = document.querySelector("[data-spotify-callback]");
  if (cb) finishLogin(cb);
})();
