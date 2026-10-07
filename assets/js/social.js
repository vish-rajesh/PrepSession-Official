/**
 * Friends and study rooms, on every page while logged in.
 *
 *  - Checks for new friend requests and room invites in the background (once a
 *    minute while the tab is visible), keeps the Friends badge current and
 *    shows an invite as a toast with a Join button.
 *  - PS.Room: the client for one study room (polling, the shared timer worked
 *    out from the server's clock, and actions). Used by the room page and by
 *    the room window below.
 *  - The "Study room" window in the tools dock while you're in a room, so the
 *    shared timer, the people and the chat follow you into your own session.
 */
(function () {
  "use strict";
  if (!window.PS || !PS.state.loggedIn) return;
  const { el, icon, toast, api, store } = PS;
  const SOCIAL = PS.state.social || { requests: 0, invites: [], room: null };
  const ON_ROOM_PAGE = /\/room\.php$/.test(location.pathname);

  // ===========================================================================
  // Background check: friend requests and room invites
  // ===========================================================================
  const seen = new Set(store.get("ps_seen_invites", []) || []);
  function setBadge(n) {
    const b = document.querySelector("[data-friends-badge]");
    if (!b) return;
    b.textContent = String(n);
    b.hidden = !n;
  }
  function announce(invites) {
    (invites || []).forEach((inv) => {
      if (seen.has(inv.code) || (SOCIAL.room && SOCIAL.room.code === inv.code)) return;
      seen.add(inv.code);
      store.set("ps_seen_invites", [...seen].slice(-30));
      toast(`${inv.from} invited you to study together in "${inv.name}".`, "info", {
        duration: 15000, action: { label: "Join", fn: () => { location.href = "room.php?c=" + encodeURIComponent(inv.code); } },
      });
      PS.chime("next");
    });
  }
  async function pulse() {
    if (document.hidden) return;
    try {
      const r = await api.post("api/social.php", { action: "pulse" });
      setBadge(r.requests + r.invites.length);
      announce(r.invites);
    } catch (_) { /* offline or logged out: try again next time */ }
  }
  if (!ON_ROOM_PAGE) announce(SOCIAL.invites);
  setInterval(pulse, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) pulse(); });

  // ===========================================================================
  // PS.Room: one study room
  // ===========================================================================
  /** Where the shared timer is right now. Times are server milliseconds. */
  function timerView(t, now) {
    const focus = t.focus, brk = t.brk;
    if (t.start == null) return { phase: "ready", left: focus, total: focus, cycle: 0, running: false, paused: false };
    const elapsed = (t.paused != null ? t.paused : now - t.start) / 1000;
    const cycle = focus + brk;
    const n = Math.floor(elapsed / cycle);
    const within = elapsed - n * cycle;
    const inFocus = within < focus;
    return {
      phase: inFocus ? "focus" : "break",
      left: Math.max(0, inFocus ? focus - within : cycle - within),
      total: inFocus ? focus : brk,
      cycle: n + 1, running: t.paused == null, paused: t.paused != null,
    };
  }

  function activityLabel(a) {
    if (!a || a === "room") return "Here";
    if (a === "away") return "Away";
    if (a === "browsing") return "Looking around";
    if (a.startsWith("session")) return a.includes(":") ? "Studying: " + a.split(":").slice(1).join(":") : "In a study session";
    return "Here";
  }

  class Room {
    /**
     * @param {string} code
     * @param {{onUpdate?: Function, onGone?: Function, activity?: () => string, fast?: () => boolean}} opts
     */
    constructor(code, opts = {}) {
      this.code = code;
      this.opts = opts;
      this.data = null;
      this.messages = [];
      this.since = 0;
      this.offset = 0;
      this.timer = null;
      this.stopped = false;
      this.inFlight = false;
      this.onVis = () => { if (!document.hidden) this.poll(); };
    }
    serverNow() { return Date.now() + this.offset; }
    start() {
      document.addEventListener("visibilitychange", this.onVis);
      return this.poll();
    }
    stop() {
      this.stopped = true;
      clearTimeout(this.timer);
      document.removeEventListener("visibilitychange", this.onVis);
    }
    /** Poll often while a quiz is live, a little less otherwise, rarely in a background tab. */
    nextDelay() {
      if (document.hidden) return 20000;
      const quiz = this.data && this.data.quiz;
      if (quiz && quiz.phase !== "done") return 2000;
      return this.opts.fast && this.opts.fast() ? 3500 : 6000;
    }
    async poll() {
      if (this.stopped) return;
      clearTimeout(this.timer);
      if (this.inFlight) { this.timer = setTimeout(() => this.poll(), 500); return; }
      this.inFlight = true;
      const sent = Date.now();
      try {
        const activity = document.hidden ? "away" : (this.opts.activity ? this.opts.activity() : "room");
        const r = await api.post("api/rooms.php", { action: "poll", code: this.code, since: this.since, activity });
        const got = Date.now();
        this.offset = r.now - (sent + got) / 2;
        const fresh = r.messages.filter((m) => m.id > this.since);
        if (fresh.length) {
          this.since = fresh[fresh.length - 1].id;
          this.messages = this.messages.concat(fresh).slice(-150);
        }
        this.data = r;
        if (this.opts.onUpdate) this.opts.onUpdate(r, fresh);
        if (r.room.closed && this.opts.onGone) { this.opts.onGone("This room has ended."); return; }
      } catch (err) {
        if (err.data && err.data.gone) { if (this.opts.onGone) this.opts.onGone(err.message); this.stopped = true; return; }
      } finally {
        this.inFlight = false;
      }
      if (!this.stopped) this.timer = setTimeout(() => this.poll(), this.nextDelay());
    }
    async act(action, payload = {}) {
      const r = await api.post("api/rooms.php", { action, code: this.code, ...payload });
      this.poll();
      return r;
    }
    timerView() { return this.data ? timerView(this.data.timer, this.serverNow()) : null; }
    isHost() { return !!(this.data && this.data.room.host_id === this.data.me); }
  }

  /** Chime and announce when the shared timer switches between focus and break. */
  function phaseWatcher() {
    let last = null;
    return (view) => {
      if (!view) return;
      const key = view.phase + ":" + view.cycle;
      if (last && key !== last && view.running) {
        if (view.phase === "break") { PS.chime("break"); toast("Break time. Stand up, stretch, look away from the screen.", "info", { img: "cd" }); }
        else if (view.phase === "focus") { PS.chime("next"); toast("Focus time. Back to it.", "info"); }
      }
      last = key;
    };
  }

  function chatLine(m, me) {
    if (m.kind === "system") return el("div", { class: "room-msg system" }, el("strong", null, m.username), " ", m.body);
    return el("div", { class: "room-msg" + (m.user_id === me ? " mine" : "") }, el("strong", null, m.username + ": "), m.body);
  }

  PS.Room = Room;
  PS.roomChatLine = chatLine;
  PS.roomTimerView = timerView;
  PS.roomActivityLabel = activityLabel;
  PS.roomPhaseWatcher = phaseWatcher;

  // ===========================================================================
  // The room window (tools dock) on pages other than the room itself
  // ===========================================================================
  if (ON_ROOM_PAGE || !SOCIAL.room || !window.PSDock) return;
  const CODE = SOCIAL.room.code;
  const onSessionPage = /prepSession\.php$/.test(location.pathname);

  const tool = {
    id: "room", label: "Study room", title: "study_room.exe", icon: "chat", width: 320,
    build(body) {
      const clock = el("strong", { class: "room-mini-clock" }, "--:--");
      const phase = el("span", { class: "room-mini-phase" }, "");
      const people = el("div", { class: "room-mini-people" });
      const quizBar = el("a", { class: "room-mini-quiz", href: "room.php?c=" + encodeURIComponent(CODE), hidden: true });
      const log = el("div", { class: "room-chat-log mini", role: "log", "aria-live": "polite" });
      const input = el("input", { class: "input", maxlength: "300", placeholder: "Message the room…", "aria-label": "Message the room" });
      const watch = phaseWatcher();
      let lastQuizRound = 0;

      const room = new Room(CODE, {
        activity: () => (window.PSRoomActivity ? window.PSRoomActivity() : onSessionPage ? "session" : "browsing"),
        onUpdate: (r, fresh) => {
          PS.fill(people, r.members.map((m) => el("span", { class: "room-person " + (m.activity === "away" ? "away" : ""), title: activityLabel(m.activity) },
            el("span", { class: "avatar sm" }, m.username.slice(0, 1).toUpperCase()), m.username)));
          fresh.forEach((m) => log.appendChild(chatLine(m, r.me)));
          log.scrollTop = log.scrollHeight;
          const q = r.quiz;
          quizBar.hidden = !(q && q.phase !== "done");
          if (q && q.phase !== "done") {
            PS.fill(quizBar, icon("trophy"), ` Group quiz live: ${q.title}. Join in`);
            if (q.round !== lastQuizRound) { lastQuizRound = q.round; toast(`The group quiz on "${q.title}" has started.`, "info", { duration: 12000, action: { label: "Join", fn: () => { location.href = quizBar.href; } } }); }
          }
        },
        onGone: (msg) => {
          toast(msg, "info");
          SOCIAL.room = null;
          window.PSDock.close("room");
        },
      });
      const tick = setInterval(() => {
        const v = room.timerView();
        if (!v) return;
        clock.textContent = PS.fmtClock(Math.ceil(v.left));
        phase.textContent = v.phase === "ready" ? "Timer not started" : v.paused ? "Paused" : v.phase === "focus" ? `Focus · round ${v.cycle}` : "Break";
        body.closest(".dock-win") && body.closest(".dock-win").classList.toggle("room-on-break", v.phase === "break" && v.running);
        watch(v);
      }, 500);
      async function send() {
        const text = input.value.trim();
        if (!text) return;
        input.value = "";
        try { await room.act("chat", { body: text }); } catch (err) { toast(err.message, "error"); input.value = text; }
      }
      input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); send(); } });
      room.start();

      PS.add(body,
        el("div", { class: "dock-row between" }, el("strong", { class: "truncate" }, SOCIAL.room.name),
          el("a", { class: "ui-btn sm ghost", href: "room.php?c=" + encodeURIComponent(CODE) }, icon("open-outline"), "Open room")),
        el("div", { class: "room-mini-timer" }, clock, phase),
        quizBar, people, log,
        el("div", { class: "dock-row" }, el("div", { class: "grow" }, input), el("button", { type: "button", class: "ui-btn sm primary", onclick: send, "aria-label": "Send" }, icon("send"))));
      return { destroy: () => { room.stop(); clearInterval(tick); } };
    },
  };

  window.PSDock.addTool(tool);
  // Coming from the room ("Study on my own"): open the window right away.
  if (store.get("ps_room_dock_open") === CODE) {
    store.remove("ps_room_dock_open");
    window.PSDock.open("room", { focus: false });
  }

})();
