/**
 * room.php: a group study room. The shared timer, the live group quiz, who's
 * here, and the chat. Talks to api/rooms.php through PS.Room (social.js).
 */
(function () {
  "use strict";
  const { el, icon, toast, $, modal } = PS;
  const CTX = window.ROOM_CTX;
  const app = $("#roomApp");
  const LETTERS = ["A", "B", "C", "D", "E", "F"];
  const ui = {};
  let quizKey = "";
  let lastReveal = "";

  const room = new PS.Room(CTX.code, {
    fast: () => true,
    activity: () => "room",
    onUpdate: (r, fresh) => update(r, fresh),
    onGone: (msg) => {
      PS.fill(app, el("div", { class: "panel empty", style: { maxWidth: "560px", margin: "48px auto" } }, icon("people-outline"),
        el("h3", null, msg), el("p", null, "You can start a new room any time from the Friends page."),
        el("a", { class: "ui-btn primary", href: "friends.php" }, "Go to Friends")));
    },
  });

  // ---- layout ----------------------------------------------------------------
  function build() {
    ui.name = el("h1", null, CTX.name);
    ui.hostBadge = el("span", { class: "badge brand", hidden: true }, icon("ribbon-outline"), "You're the host");
    ui.endBtn = el("button", { type: "button", class: "ui-btn sm ghost", hidden: true, onclick: endRoom }, icon("stop-circle-outline"), "End room");
    const head = el("div", { class: "page-head room-head" },
      el("div", null, el("span", { class: "eyebrow" }, "Study room"), ui.name, el("p", { class: "row" }, ui.hostBadge,
        el("span", { class: "small soft" }, "Everyone here shares this timer. Chat on breaks, quiz each other with the host's deck."))),
      el("div", { class: "row" },
        el("button", { type: "button", class: "ui-btn primary", onclick: invite }, icon("person-add-outline"), "Invite"),
        el("button", { type: "button", class: "ui-btn ghost", onclick: leave }, icon("exit"), "Leave"), ui.endBtn));

    // Timer
    ui.phase = el("span", { class: "eyebrow" }, "Shared timer");
    ui.clock = el("div", { class: "room-clock", role: "timer", "aria-live": "off" }, "25:00");
    ui.cycle = el("span", { class: "small soft" }, "");
    ui.bar = el("div", { class: "bar room-bar" }, el("span"));
    ui.controls = el("div", { class: "row room-timer-controls" });
    ui.timerPanel = el("section", { class: "panel pad room-timer" }, ui.phase, ui.clock, ui.bar, el("div", { class: "row between" }, ui.cycle, ui.controls));

    // Quiz
    ui.quiz = el("section", { class: "panel pad room-quiz" });

    // On your own
    const solo = el("section", { class: "panel pad stack room-solo" },
      el("h2", { class: "section-title", style: { margin: 0 } }, icon("albums-outline"), "Study on your own between quizzes"),
      el("p", { class: "small soft" }, "Start your own session. The room comes with you as a small window, so you keep the timer, the chat and quiz alerts, and others see you're studying."),
      el("div", { class: "row" },
        el("a", { class: "ui-btn", href: "prepSession.php", onclick: () => PS.store.set("ps_room_dock_open", CTX.code) }, icon("play"), "Start my session"),
        el("a", { class: "ui-btn ghost", href: "prepSession.php?review=1", onclick: () => PS.store.set("ps_room_dock_open", CTX.code) }, icon("repeat-outline"), "Review due cards")));

    // People + chat
    ui.people = el("ul", { class: "room-people" });
    ui.peopleCount = el("span", { class: "tiny muted" });
    ui.log = el("div", { class: "room-chat-log", role: "log", "aria-live": "polite", "aria-label": "Room chat" });
    ui.input = el("input", { class: "input", maxlength: "300", placeholder: "Say hi, share a tip, ask a question…", "aria-label": "Message the room" });
    ui.input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); send(); } });
    const side = el("aside", { class: "stack lg room-side" },
      el("section", { class: "panel" }, el("div", { class: "panel-head" }, el("h3", null, icon("people-outline"), "Here now"), ui.peopleCount), ui.people),
      el("section", { class: "panel room-chat" }, el("div", { class: "panel-head" }, el("h3", null, icon("chatbubbles-outline"), "Chat")), ui.log,
        el("div", { class: "row room-chat-input" }, el("div", { class: "grow" }, ui.input),
          el("button", { type: "button", class: "ui-btn primary", onclick: send, "aria-label": "Send" }, icon("send")))));

    PS.fill(app, head, el("div", { class: "room-grid" }, el("div", { class: "stack lg" }, ui.timerPanel, ui.quiz, solo), side));
  }

  // ---- updates from the server ----------------------------------------------
  function update(r, fresh) {
    if (!ui.clock) build();
    const host = room.isHost();
    ui.name.textContent = r.room.name;
    ui.hostBadge.hidden = !host;
    ui.endBtn.hidden = !host;

    ui.peopleCount.textContent = `${r.members.length} of 8`;
    PS.fill(ui.people, r.members.map((m) => el("li", { class: "room-person-row" + (m.activity === "away" ? " away" : "") },
      el("span", { class: "avatar" }, m.username.slice(0, 1).toUpperCase()),
      el("div", { class: "grow" }, el("strong", null, m.username, m.id === r.me ? " (you)" : ""),
        el("span", { class: "tiny muted" }, (m.host ? "Host · " : "") + PS.roomActivityLabel(m.activity))),
      host && m.id !== r.me ? el("button", { type: "button", class: "ui-btn icon ghost sm", title: `Remove ${m.username} from the room`, "aria-label": `Remove ${m.username}`, onclick: () => kick(m) }, icon("close-outline")) : null)));

    fresh.forEach((m) => ui.log.appendChild(PS.roomChatLine(m, r.me)));
    if (fresh.length) ui.log.scrollTop = ui.log.scrollHeight;

    drawControls(host);
    drawQuiz(r, host);
  }

  // ---- shared timer ----------------------------------------------------------
  const watch = PS.roomPhaseWatcher();
  function tickTimer() {
    const v = room.timerView();
    if (!v || !ui.clock) return;
    ui.clock.textContent = PS.fmtClock(Math.ceil(v.left));
    ui.phase.textContent = v.phase === "ready" ? "Shared timer · ready" : v.paused ? "Paused" : v.phase === "focus" ? "Focus" : "Break";
    ui.cycle.textContent = v.phase === "ready" ? (room.isHost() ? "Start the timer when everyone's ready." : "Waiting for the host to start the timer.") : `Round ${v.cycle}`;
    ui.bar.firstChild.style.width = v.total ? `${Math.min(100, 100 * (1 - v.left / v.total))}%` : "0%";
    ui.timerPanel.classList.toggle("on-break", v.phase === "break" && v.running);
    document.title = (v.phase === "ready" ? "" : `${PS.fmtClock(Math.ceil(v.left))} ${v.phase === "break" ? "break" : "focus"} · `) + CTX.name;
    watch(v);
    drawControls(room.isHost(), v);
    tickQuiz();
  }

  let controlsKey = "";
  function drawControls(host, v = room.timerView()) {
    if (!v) return;
    const t = room.data.timer;
    const key = [host, v.phase === "ready", v.paused, t.focus, t.brk].join("|");
    if (key === controlsKey) return;
    controlsKey = key;
    if (!host) { PS.fill(ui.controls, el("span", { class: "tiny muted" }, `${t.focus / 60} min focus${t.brk ? ` + ${t.brk / 60} min break` : ""}`)); return; }
    const timer = (what, extra = {}) => room.act("timer", { do: what, ...extra }).catch((err) => toast(err.message, "error"));
    const rhythm = el("select", { class: "select sm", "aria-label": "Timer rhythm", disabled: v.phase !== "ready" ? true : null, onchange: (e) => {
      const [focus, brk] = e.target.value.split("+").map(Number);
      timer("set", { focus, brk });
    } }, CTX.rhythms.map(([f, b]) => el("option", { value: `${f}+${b}`, selected: f * 60 === t.focus && b * 60 === t.brk ? true : null }, b ? `${f} + ${b} min` : `${f} min, no breaks`)));
    PS.fill(ui.controls,
      rhythm,
      v.phase === "ready" ? el("button", { type: "button", class: "ui-btn primary", onclick: () => timer("start") }, icon("play"), "Start")
        : v.paused ? el("button", { type: "button", class: "ui-btn primary", onclick: () => timer("resume") }, icon("play"), "Resume")
        : el("button", { type: "button", class: "ui-btn", onclick: () => timer("pause") }, icon("pause"), "Pause"),
      v.phase !== "ready" ? el("button", { type: "button", class: "ui-btn ghost", title: "Stop and reset the timer", onclick: () => timer("reset") }, icon("refresh-outline"), "Reset") : null);
  }

  // ---- group quiz ------------------------------------------------------------
  function drawQuiz(r, host) {
    const q = r.quiz;
    const key = q ? [q.round, q.phase, q.idx, q.mine, q.answered, host].join("|") : "none|" + host;
    if (key === quizKey) return;
    quizKey = key;
    if (!q) return PS.fill(ui.quiz, quizIdle(host));
    if (q.phase === "done") return PS.fill(ui.quiz, quizDone(q, host));

    const head = el("div", { class: "row between" },
      el("span", { class: "eyebrow" }, `Question ${q.idx + 1} of ${q.total} · ${q.title}`),
      host ? el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => room.act("quiz_stop").catch((e) => toast(e.message, "error")) }, "Stop quiz") : null);
    ui.qbar = el("div", { class: "bar room-qbar" }, el("span"));
    ui.qtime = el("span", { class: "small soft" });
    const reveal = q.phase === "reveal";
    const options = el("div", { class: "room-options" }, q.c.map((text, i) => {
      const cls = ["room-option"];
      if (reveal && i === q.a) cls.push("right");
      else if (reveal && i === q.mine) cls.push("wrong");
      else if (!reveal && i === q.mine) cls.push("picked");
      return el("button", { type: "button", class: cls.join(" "), disabled: reveal || q.mine != null ? true : null, onclick: () => answer(q, i) },
        el("span", { class: "room-letter" }, LETTERS[i]), el("span", { class: "grow" }, text),
        reveal ? el("span", { class: "room-tally", title: "How many people picked this" }, String(q.tally[i] || 0)) : null);
    }));
    let foot;
    if (reveal) {
      const right = q.mine === q.a;
      foot = el("div", { class: "stack" },
        el("p", { class: right ? "ok-text" : "" }, el("strong", null, q.mine == null ? "No answer this time." : right ? `Right: +${q.gained} points.` : "Not this one."),
          " ", q.mine == null || right ? "" : `The answer is ${LETTERS[q.a]}.`),
        q.why ? el("p", { class: "small soft" }, q.why) : null,
        board(q.board.slice(0, 5), r.me));
      if (lastReveal !== `${q.round}:${q.idx}`) { lastReveal = `${q.round}:${q.idx}`; PS.chime(q.mine === q.a ? "next" : "warn"); }
    } else {
      foot = el("p", { class: "small soft" }, q.mine != null ? `Answer locked in. ${q.answered} of ${q.players || 1} answered…` : "Pick an answer (or press 1 to 4). Faster right answers score more.");
    }
    PS.fill(ui.quiz, head, el("h2", { class: "room-question" }, q.q), ui.qbar, el("div", { class: "row between" }, ui.qtime, el("span")), options, foot);
    tickQuiz();
  }

  function tickQuiz() {
    const q = room.data && room.data.quiz;
    if (!q || !ui.qbar || q.phase === "done") return;
    const span = (q.phase === "question" ? q.qsec : q.rsec) * 1000;
    const left = Math.max(0, q.at + span - room.serverNow());
    ui.qbar.firstChild.style.width = `${100 * (left / span)}%`;
    ui.qtime.textContent = q.phase === "question" ? `${Math.ceil(left / 1000)} s left` : q.idx + 1 < q.total ? `Next question in ${Math.ceil(left / 1000)} s` : "Final scores coming up…";
  }

  async function answer(q, i) {
    if (q.mine != null || q.phase !== "question") return;
    q.mine = i;
    quizKey = "";
    drawQuiz(room.data, room.isHost());
    try { await room.act("answer", { idx: q.idx, choice: i }); }
    catch (err) { toast(err.message, "warn"); }
  }
  document.addEventListener("keydown", (e) => {
    const q = room.data && room.data.quiz;
    if (!q || q.phase !== "question" || e.target.closest("input, textarea, select")) return;
    const n = Number(e.key);
    if (n >= 1 && n <= q.c.length) { e.preventDefault(); answer(q, n - 1); }
  });

  function board(rows, me) {
    if (!rows.length) return null;
    return el("ol", { class: "room-board" }, rows.map((b, i) => el("li", { class: b.id === me ? "me" : "" },
      el("span", { class: "room-rank" }, ["🥇", "🥈", "🥉"][i] || String(i + 1)), el("span", { class: "grow" }, b.username),
      el("span", { class: "tiny muted" }, `${b.right} right`), el("strong", null, String(b.points)))));
  }

  function quizIdle(host) {
    if (!host) {
      return el("div", { class: "stack" }, el("h2", { class: "section-title", style: { margin: 0 } }, icon("trophy"), "Group quiz"),
        el("p", { class: "small soft" }, "When the host starts a quiz, everyone gets the same question at once. Answer within 20 seconds, then see the answer and who got it. A good way to end a focus round."));
    }
    const usable = CTX.decks.filter((d) => d.quiz + d.cards >= 4);
    if (!usable.length) {
      return el("div", { class: "stack" }, el("h2", { class: "section-title", style: { margin: 0 } }, icon("trophy"), "Group quiz"),
        el("p", { class: "small soft" }, "Quiz the room on one of your decks. You need a deck with at least 4 flashcards first."),
        el("a", { class: "ui-btn", href: "create.php" }, icon("add"), "Make a deck"));
    }
    const deck = el("select", { class: "select", "aria-label": "Deck" }, usable.map((d) => el("option", { value: String(d.id) }, `${d.title} (${d.cards + d.quiz} items)`)));
    const count = el("select", { class: "select", "aria-label": "Number of questions" }, [5, 10, 15].map((n) => el("option", { value: String(n), selected: n === 10 ? true : null }, `${n} questions`)));
    const go = el("button", { type: "button", class: "ui-btn primary", onclick: async () => {
      go.classList.add("is-loading");
      try { await room.act("quiz_start", { deck_id: Number(deck.value), count: Number(count.value) }); }
      catch (err) { toast(err.message, "error"); }
      go.classList.remove("is-loading");
    } }, icon("trophy"), "Start group quiz");
    return el("div", { class: "stack" }, el("h2", { class: "section-title", style: { margin: 0 } }, icon("trophy"), "Group quiz"),
      el("p", { class: "small soft" }, "Quiz everyone on one of your decks. Each question has 20 seconds; right answers score more the faster they come. Answers don't change anyone's review schedule."),
      el("div", { class: "row" }, el("div", { class: "grow" }, deck), count, go));
  }

  function quizDone(q, host) {
    return el("div", { class: "stack" },
      el("span", { class: "eyebrow" }, `Final scores · ${q.title}`),
      board(q.board, room.data.me) || el("p", { class: "soft" }, "Nobody answered this round."),
      el("p", { class: "small soft" }, "Missed some? Those are the cards to review next: open the deck in your own session."),
      host ? el("div", { class: "row" },
        el("button", { type: "button", class: "ui-btn", onclick: () => room.act("quiz_stop").catch((e) => toast(e.message, "error")) }, "Close quiz")) : null);
  }

  // ---- actions ---------------------------------------------------------------
  async function send() {
    const text = ui.input.value.trim();
    if (!text) return;
    ui.input.value = "";
    try { await room.act("chat", { body: text }); }
    catch (err) { toast(err.message, "error"); ui.input.value = text; }
  }

  function invite() {
    const link = room.data ? room.data.room.link : location.href;
    const box = el("div", { class: "stack" });
    const copyBtn = el("button", { type: "button", class: "ui-btn primary", onclick: async () => {
      try { await navigator.clipboard.writeText(link); } catch (_) { input.select(); document.execCommand("copy"); }
      toast("Room link copied. Anyone with it can join (up to 8 people).", "success");
    } }, icon("copy-outline"), "Copy link");
    const input = el("input", { class: "input", readonly: true, value: link });
    PS.add(box, el("p", { class: "small soft" }, "Send this link to anyone you want to study with. People without an account can sign up from it."),
      el("div", { class: "row" }, el("div", { class: "grow" }, input), copyBtn));
    const friendsBox = el("div", { class: "stack" }, el("div", { class: "skeleton", style: { height: "40px" } }));
    PS.add(box, el("h3", { class: "small", style: { marginTop: "8px" } }, "Or invite friends"), friendsBox);
    PS.api.post("api/social.php", { action: "overview" }).then((o) => {
      const here = new Set(room.data.members.map((m) => m.id));
      const list = o.friends.filter((f) => !here.has(f.id));
      PS.fill(friendsBox, list.length ? el("ul", { class: "friend-list" }, list.map((f) => el("li", { class: "friend-row" },
        el("span", { class: "avatar" }, f.username.slice(0, 1).toUpperCase()),
        el("div", { class: "grow" }, el("strong", null, f.username), el("span", { class: "tiny muted" }, f.room ? "In another room" : f.online ? "Online" : "Offline")),
        el("button", { type: "button", class: "ui-btn sm", onclick: async (e) => {
          const b = e.currentTarget;
          try { await room.act("invite", { ids: [f.id] }); PS.fill(b, icon("checkmark"), "Invited"); b.disabled = true; }
          catch (err) { toast(err.message, "error"); }
        } }, "Invite"))))
        : el("p", { class: "small soft" }, o.friends.length ? "All your friends are already here." : "No friends yet. Add some on the Friends page, or just send the link."));
    }).catch(() => friendsBox.remove());
    modal({ title: "Invite people", body: box, actions: [{ label: "Done", variant: "primary" }] });
  }

  async function leave() {
    try { await room.act("leave"); } catch (_) { /* leaving anyway */ }
    room.stop();
    location.href = "friends.php";
  }

  async function endRoom() {
    if (!(await PS.confirm({ title: "End the room for everyone?", body: "The timer, chat and quiz close for everyone in it. You can start a new room any time.", confirmText: "End room", danger: true, pic: null }))) return;
    try { await room.act("end"); } catch (err) { toast(err.message, "error"); }
  }

  async function kick(m) {
    if (!(await PS.confirm({ title: `Remove ${m.username}?`, body: "They'll leave the room and can't rejoin it. They stay your friend.", confirmText: "Remove", danger: true, pic: null }))) return;
    try { await room.act("kick", { user_id: m.id }); } catch (err) { toast(err.message, "error"); }
  }

  // ---- start -----------------------------------------------------------------
  (async () => {
    try {
      await PS.api.post("api/rooms.php", { action: "join", code: CTX.code });
    } catch (err) {
      PS.fill(app, el("div", { class: "panel empty", style: { maxWidth: "560px", margin: "48px auto" } }, icon("people-outline"),
        el("h3", null, "You can't join this room"), el("p", null, err.message), el("a", { class: "ui-btn primary", href: "friends.php" }, "Go to Friends")));
      return;
    }
    await room.start();
    setInterval(tickTimer, 250);
  })();
})();
