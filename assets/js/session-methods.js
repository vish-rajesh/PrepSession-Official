/**
 * Study-method workspaces for the session runner (session.js).
 *
 * Each factory receives ctx and returns { el, onKey?(e, typing) → handled, destroy?(), onTimeUp?() }.
 *   ctx.deck            in-memory deck (cards, quiz, cloze, mindmap, notes, summary)
 *   ctx.review(card, rating)   spaced-repetition review (saved when logged in)
 *   ctx.answerQuiz(card, ok)   quiz result → SRS (missed questions return sooner)
 *   ctx.tally(ok)              count a graded answer without touching SRS
 *   ctx.addCards(kind, items)  create flashcards ('flash') or questions ('quiz')
 *   ctx.saveDeck(fields)       autosave notes / mindmap / cloze
 *   ctx.ai(action, payload)    call api/ai.php (only when ctx.aiOn)
 *   ctx.next()                 advance to the next task
 */
(function () {
  "use strict";
  const PS = window.PS;
  const { el, icon, toast, modal, plural, fuzzyGrade, parseCloze, shuffle, srsPreview, fmtInterval, fmtClock, Mindmap, store } = PS;

  const nowUtc = () => new Date().toISOString().replace("T", " ").slice(0, 19);
  const isDue = (c) => c.due_at && c.due_at <= nowUtc();
  const words = (s) => (String(s).trim().match(/\S+/g) || []).length;

  function autoGrow(t) {
    t.style.height = "auto";
    t.style.height = t.scrollHeight + 2 + "px";
  }
  function growing(value, placeholder, cls = "") {
    const t = el("textarea", { class: "textarea auto " + cls, rows: "1", placeholder });
    t.value = value || "";
    t.addEventListener("input", () => autoGrow(t));
    requestAnimationFrame(() => autoGrow(t));
    return t;
  }
  function sizeClass(text) {
    const n = String(text).length;
    return n < 40 ? "xl" : n < 110 ? "lg" : n < 240 ? "md" : "sm";
  }
  function doneCard(title, text, actions) {
    return el("div", { class: "panel ws-done" }, el("div", { class: "ws-done-icon" }, icon("checkmark-done")), el("h2", null, title), text ? el("p", { class: "soft" }, text) : null,
      el("div", { class: "row", style: { justifyContent: "center" } }, actions));
  }
  function nextBtn(ctx, label = "Next task") {
    return el("button", { type: "button", class: "ui-btn primary", onclick: () => ctx.next() }, label, icon("arrow-forward"));
  }
  function aiError(err) {
    return el("div", { class: "callout bad" }, icon("alert-circle-outline"), el("div", null, err.message));
  }
  function scoreRing(score, label) {
    const r = el("div", { class: "ring score-ring", style: { "--size": "92px", "--stroke": "8px" } });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 120 120");
    ["ring-track", "ring-fill"].forEach((cls) => {
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", "60"); c.setAttribute("cy", "60"); c.setAttribute("r", "52"); c.setAttribute("class", cls);
      if (cls === "ring-fill") {
        c.setAttribute("stroke-dasharray", "326.7");
        c.setAttribute("stroke-dashoffset", String(326.7 * (1 - score / 100)));
        c.style.stroke = score >= 75 ? "var(--ok)" : score >= 45 ? "var(--warn)" : "var(--bad)";
      }
      svg.appendChild(c);
    });
    PS.add(r, svg, el("div", { class: "ring-label" }, el("strong", null, String(score)), el("span", null, label || "/ 100")));
    return r;
  }

  /** Inline "add flashcard" form, shared by several workspaces. */
  function quickAddCard(ctx, onAdded, opts = {}) {
    const front = growing(opts.front || "", "Front: question or term", "front");
    const back = growing(opts.back || "", "Back: answer");
    const btn = el("button", { type: "button", class: "ui-btn primary" }, icon("add"), "Add card");
    const add = async () => {
      if (!front.value.trim() || !back.value.trim()) {
        toast("Fill in both sides.", "warn");
        (front.value.trim() ? back : front).focus();
        return;
      }
      btn.classList.add("is-loading");
      try {
        const cards = await ctx.addCards("flash", [{ front: front.value.trim(), back: back.value.trim() }]);
        front.value = back.value = "";
        autoGrow(front); autoGrow(back);
        front.focus();
        onAdded && onAdded(cards);
      } catch (err) {
        toast(err.message, "error");
      } finally {
        btn.classList.remove("is-loading");
      }
    };
    btn.addEventListener("click", add);
    [front, back].forEach((t) => t.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); }
    }));
    return el("div", { class: "panel pad add-card" }, el("div", { class: "edit-pair" }, front, back),
      el("div", { class: "row between mt-2" }, el("span", { class: "hint" }, el("span", { class: "kbd" }, "Ctrl"), " + ", el("span", { class: "kbd" }, "Enter"), " to add"), btn));
  }

  function notesPeek(deck, open = false) {
    if (!(deck.notes || "").trim()) return null;
    return el("details", { class: "panel notes-peek", open }, el("summary", null, icon("document-text-outline"), "Your notes"), el("div", { class: "prose notes-scroll" }, deck.notes));
  }

  // ---- Key ideas in an answer (for typed answers and coverage checks) ----
  const STOP = new Set("the a an and or but of to in on at by for with from as is are was were be been being it its this that these those which who whom what when where why how than then so such into onto over under about after before during between through not no nor can could would should will shall may might must do does did has have had their there they them he she his her you your our we us i me my also very more most some any each".split(" "));
  const tokens = (s) => PS.normalizeAnswer(s).split(" ").filter(Boolean);
  const isKey = (w) => w.length > 2 && !STOP.has(w) || /\d/.test(w);

  /** Does `word` appear (allowing small typos / word endings) in a set of words? */
  function wordIn(word, set) {
    if (set.has(word)) return true;
    if (/\d/.test(word)) return false;
    for (const v of set) {
      if (v.length > 3 && word.length > 3 && (v.slice(0, 5) === word.slice(0, 5) && Math.min(v.length, word.length) >= 5)) return true;
      if (word.length > 4 && Math.abs(v.length - word.length) <= 1 && PS.levenshtein(v, word) <= 1) return true;
    }
    return false;
  }

  /**
   * Idea units: split the correct answer into words and mark which key words
   * the typed answer contains. Judging recall against an explicit standard
   * reduces overconfidence (Dunlosky et al., 2011).
   */
  function ideaUnits(answer, typed) {
    const have = new Set(tokens(typed));
    const parts = String(answer).split(/(\s+)/);
    let keys = 0, hits = 0;
    const segs = parts.map((p) => {
      const w = tokens(p)[0];
      if (!w || !isKey(w)) return { text: p, kind: "plain" };
      keys++;
      const hit = wordIn(w, have);
      if (hit) hits++;
      return { text: p, kind: hit ? "hit" : "miss" };
    });
    return { segs, keys, hits, ratio: keys ? hits / keys : 0 };
  }

  /** "T__ N_______ A_______": the last rung of the hint ladder, works without AI. */
  function answerSkeleton(answer) {
    const ws = String(answer).trim().split(/\s+/);
    const shown = ws.slice(0, 8).map((w) => w.replace(/[\p{L}\p{N}]+/gu, (x) => x[0] + "_".repeat(Math.max(0, x.length - 1)))).join(" ");
    return shown + (ws.length > 8 ? " …" : "");
  }
  const VERDICT_RATING = { correct: 3, partial: 2, wrong: 1 };

  async function explainCard(ctx, card) {
    const body = el("div", { class: "stack" }, el("div", { class: "explain-q" }, el("strong", null, card.front), el("span", null, card.back)), el("div", { class: "row soft small" }, el("span", { class: "spinner" }), "Thinking…"));
    modal({ title: "Explain this card", body, size: "lg", actions: [{ label: "Close", variant: "primary" }] });
    try {
      const res = await ctx.ai("explain", card.id ? { card_id: card.id } : { front: card.front, back: card.back });
      const r = res.result;
      // Saving a hook puts it on the back of the card, where it helps on every future review.
      const keep = (text) => card.id && PS.state.loggedIn ? el("button", { type: "button", class: "ui-btn sm ghost", onclick: async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try {
          await PS.api.post("api/cards.php", { action: "update", id: card.id, front: card.front, back: card.back, extra: text, choices: card.choices || [] });
          card.extra = text;
          PS.fill(b, icon("checkmark"), "Saved to card");
        } catch (err) { toast(err.message, "error"); b.disabled = false; }
      } }, icon("bookmark-outline"), "Save to card") : null;
      body.lastChild.replaceWith(el("div", { class: "stack" },
        el("div", { class: "row between" }, el("p", { class: "grow" }, r.explanation), PS.readButton(() => [r.explanation, r.example, r.mnemonic].filter(Boolean).join(". "))),
        r.example ? el("div", { class: "callout ok" }, icon("bulb-outline"), el("div", { class: "grow" }, el("strong", null, "Example: "), r.example), keep(r.example)) : null,
        r.mnemonic ? el("div", { class: "callout" }, icon("sparkles-outline"), el("div", { class: "grow" }, el("strong", null, "Memory hook: "), r.mnemonic), keep(r.mnemonic)) : null));
    } catch (err) {
      body.lastChild.replaceWith(aiError(err));
    }
  }

  // ===========================================================================
  // Flashcards: review (spaced repetition)
  // ===========================================================================
  function flashReview(ctx) {
    const { deck, task } = ctx;
    const root = el("div", { class: "fc-wrap" });
    const LEARN_AHEAD_MS = 20 * 60 * 1000;
    let practice = false;
    // Main queue: due cards first, then new ones. Cards in short learning steps
    // (1 min / 10 min after a new card or a lapse) wait in `learning` until due.
    let main;
    if (task.queue) {
      main = deck.cards.slice();
    } else {
      const due = deck.cards.filter(isDue);
      const fresh = deck.cards.filter((c) => c.state === "new" && !due.includes(c));
      main = [...due, ...shuffle(fresh)];
    }
    const learning = []; // [{ card, dueAt }]
    let current = null;
    let early = false;
    let flipped = false;
    let reviewed = 0;
    let cardEl = null;
    let drawActions = () => {};
    let previews = null;
    let typeMode = !!store.get("ps_type_answers", false);
    let typed = null;     // what the learner typed for the current card (type mode)
    let suggested = null; // rating suggested from the typed answer
    let hintLevel = 0, hints = null, hintBox = null, hintBtn = null; // hint ladder for the current card
    const missed = new Map(); // cards rated Again this session → re-test from a new angle at the end
    const voice = PS.voice;
    const startedAt = Date.now();

    function flip() {
      if (!current || flipped || !cardEl) return;
      flipped = true;
      cardEl.classList.add("flipped");
      if (hintBtn) hintBtn.disabled = true;
      if (hintLevel && (suggested == null || suggested > 2)) suggested = 2; // honest rating after a hint
      ctx.setFocus && ctx.setFocus({ front: current.front, back: current.back, revealed: true });
      drawActions();
      if (voice.prefs().autoRead) voice.speak(current.back);
    }

    /** Hint ladder: broad cue → narrower cue (AI) → first letters. Each rung keeps the student retrieving. */
    async function hint() {
      if (!current || flipped || !hintBox) return;
      const card = current;
      if (!hints) {
        hints = [];
        if (ctx.aiOn && (card.id || card.front)) {
          hintBtn.classList.add("is-loading");
          try {
            const res = await ctx.ai("hints", card.id ? { card_id: card.id } : { front: card.front, back: card.back });
            hints = (res.hints || []).slice(0, 2);
          } catch (err) { /* fall back to the letters rung */ }
          hintBtn.classList.remove("is-loading");
          if (current !== card) return;
        }
        hints.push("Starts like: " + answerSkeleton(card.back));
      }
      if (hintLevel >= hints.length) return;
      if (!hintLevel) { ctx.stats.hints = (ctx.stats.hints || 0) + 1; ctx.changed(); }
      hintLevel++;
      hintBox.hidden = false;
      PS.fill(hintBox, hints.slice(0, hintLevel).map((h, i) => el("div", { class: "hint-rung" }, el("span", { class: "hint-n" }, `Hint ${i + 1}`), el("span", null, h))),
        el("div", { class: "hint-note" }, "Used a hint? Rate it Hard at best: that keeps your schedule honest."));
      hintBtn.lastChild.textContent = hintLevel >= hints.length ? "No more hints" : "Another hint";
      hintBtn.disabled = hintLevel >= hints.length;
    }

    /** Type mode: compare the typed answer with the card, then flip. */
    function checkTyped(value) {
      if (!current || flipped) return;
      typed = value.trim();
      const iu = ideaUnits(current.back, typed);
      const g = fuzzyGrade(typed, current.back);
      suggested = !typed ? 1 : g.correct || iu.ratio >= 0.85 ? 3 : g.close || iu.ratio >= 0.4 ? 2 : 1;
      ctx.stats.typed = ctx.stats.typed || { n: 0, keys: 0, hits: 0 };
      ctx.stats.typed.n++;
      ctx.stats.typed.keys += iu.keys;
      ctx.stats.typed.hits += iu.hits;
      const box = cardEl.parentNode.querySelector(".typed-compare");
      if (box) {
        PS.fill(box,
          el("div", { class: "typed-row" }, el("span", { class: "typed-label" }, "You wrote"), el("span", { class: "typed-you" + (typed ? "" : " muted") }, typed || "(nothing)")),
          el("div", { class: "typed-row" }, el("span", { class: "typed-label" }, "Key ideas"),
            el("span", { class: "typed-answer" }, iu.segs.map((s) => s.kind === "plain" ? s.text : el("mark", { class: "iu-" + s.kind, title: s.kind === "hit" ? "In your answer" : "Missing from your answer" }, s.text)))),
          iu.keys ? el("div", { class: "typed-score" }, `${iu.hits} of ${iu.keys} key words`, el("span", { class: "muted" }, " · compare the meaning, then rate honestly")) : null);
        box.hidden = false;
        if (ctx.aiOn && typed && suggested < 3 && typed.length >= 3) aiCheck(current, typed, box);
      }
      flip();
    }

    /** Keyword matching misses paraphrases: let the AI judge the meaning, then update the suggested rating. */
    async function aiCheck(card, given, box) {
      const line = el("div", { class: "typed-row ai-check" }, el("span", { class: "typed-label" }, "Meaning"), el("span", { class: "soft" }, el("span", { class: "spinner" }), " Checking what you meant…"));
      box.appendChild(line);
      try {
        const res = await ctx.ai("check", card.id ? { card_id: card.id, given } : { front: card.front, back: card.back, given });
        if (current !== card) return;
        const r = res.result;
        ctx.stats.aiChecks = (ctx.stats.aiChecks || 0) + 1;
        let rating = VERDICT_RATING[r.verdict] || 1;
        if (hintLevel) rating = Math.min(rating, 2);
        PS.fill(line, el("span", { class: "typed-label" }, "Meaning"),
          el("span", { class: "ai-verdict " + r.verdict }, icon(r.verdict === "correct" ? "checkmark-circle" : r.verdict === "partial" ? "ellipse-outline" : "close-circle"),
            r.verdict === "correct" ? " Same meaning. " : r.verdict === "partial" ? " Partly there. " : " Not quite. ", r.feedback,
            r.missing_points.length ? el("span", { class: "muted" }, " Missing: " + r.missing_points.join("; ") + ".") : null,
            r.misconception ? el("span", { class: "misconception-inline" }, " " + r.misconception) : null));
        if (flipped && rating !== suggested) { suggested = rating; drawActions(); }
      } catch (err) {
        line.remove();
      }
    }

    function pickNext() {
      const now = Date.now();
      learning.sort((a, b) => a.dueAt - b.dueAt);
      if (learning.length && learning[0].dueAt <= now) return [learning.shift().card, false];
      if (main.length) return [main.shift(), false];
      // Nothing else left: bring a learning card forward rather than stopping (Anki's "learn ahead").
      if (learning.length && learning[0].dueAt - now <= LEARN_AHEAD_MS) return [learning.shift().card, true];
      return [null, false];
    }

    function practiceQueue() {
      return deck.cards.slice().sort((a, b) => String(a.due_at || "").localeCompare(String(b.due_at || "")));
    }

    function draw() {
      root.innerHTML = "";
      if (!deck.cards.length) {
        PS.add(root, el("div", { class: "panel empty" }, icon("albums-outline"), el("h3", null, "No flashcards yet"),
          el("p", null, "Add a few now. You'll review them straight away.")), quickAddCard(ctx, () => { main = deck.cards.filter((c) => c.state === "new"); draw(); }));
        return;
      }
      [current, early] = pickNext();
      flipped = false;
      typed = suggested = null;
      hintLevel = 0; hints = null; hintBox = hintBtn = null;
      voice.stop();
      if (!current) {
        const more = practiceQueue();
        const waiting = learning.length;
        PS.add(root, doneCard(task.queue ? "Review complete" : "All caught up for now",
          (reviewed ? `You reviewed ${plural(reviewed, "card")}. Each one is scheduled to come back right before you'd forget it.` : "Nothing is due in this deck right now.")
            + (waiting ? ` ${plural(waiting, "card")} you're still learning will come back in a later session.` : "")
            + (practice ? " Practice answers don't change your schedule." : ""),
          [
            ctx.aiOn && [...missed.values()].some((c) => c.id) ? el("button", { type: "button", class: "ui-btn ai", title: "New questions about the same facts, asked a different way, so you can't lean on the card's wording", onclick: () => retestMisses() }, icon("shuffle-outline"), `Re-test ${plural(missed.size, "miss", "misses")} a new way`) : null,
            !task.queue && more.length && !practice ? el("button", { type: "button", class: "ui-btn", onclick: () => { practice = true; main = more; draw(); } }, icon("barbell-outline"), "Practice ahead") : null,
            nextBtn(ctx, task.queue ? "Finish" : "Next task"),
          ]));
        return;
      }
      previews = practice ? null : PS.srsPreview(current);

      const left = main.length + learning.length + 1;
      const card = el("button", { type: "button", class: "fc-card" + (typeMode ? " typed" : ""), "aria-label": typeMode ? "Flashcard. Type your answer below." : "Flashcard. Answer in your head, then press space to flip.", onclick: () => (typeMode ? root.querySelector(".typed-input")?.focus() : flip()) },
        el("div", { class: "fc-inner" },
          el("div", { class: "fc-face fc-front " + sizeClass(current.front) }, el("span", { class: "fc-label" }, "Question"), el("div", { class: "fc-text" }, current.front)),
          el("div", { class: "fc-face fc-back " + sizeClass(current.back) },
            el("span", { class: "fc-label" }, "Answer"),
            el("div", { class: "fc-q" }, current.front),
            el("div", { class: "fc-text" }, current.back),
            current.extra ? el("div", { class: "fc-extra" }, icon("bulb-outline"), current.extra) : null)));

      cardEl = card;
      const actions = el("div", { class: "fc-actions" });
      drawActions = () => {
        actions.innerHTML = "";
        if (!flipped && typeMode) {
          const inp = el("input", { class: "input lg typed-input", placeholder: "Type your answer, then press Enter", autocomplete: "off", spellcheck: "false", "aria-label": "Your answer" });
          inp.addEventListener("keydown", (e) => {
            if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); checkTyped(inp.value); }
          });
          actions.appendChild(el("div", { class: "typed-form" }, inp,
            el("button", { type: "button", class: "ui-btn primary lg", onclick: () => checkTyped(inp.value) }, "Check"),
            el("button", { type: "button", class: "ui-btn ghost", onclick: () => checkTyped("") }, "Don't know")));
          setTimeout(() => inp.focus({ preventScroll: true }), 30);
          return;
        }
        if (!flipped) {
          actions.appendChild(el("button", { type: "button", class: "ui-btn primary lg fc-show", onclick: () => flip() }, "Show answer", el("span", { class: "kbd" }, "Space")));
          return;
        }
        const labels = [
          [1, "Again", "bad", "I couldn't recall it"],
          [2, "Hard", "warn", "I recalled it, but only with real effort"],
          [3, "Good", "ok", "I recalled it"],
          [4, "Easy", "info", "Instantly, without effort"],
        ];
        labels.forEach(([r, label, tone, tip]) => {
          const next = previews ? fmtInterval(previews[r]) : null;
          const btn = el("button", { type: "button", class: `rate-btn ${tone}` + (suggested === r ? " suggested" : ""), title: tip, onclick: () => rate(r) },
            el("span", { class: "rate-label" }, label), el("span", { class: "rate-sub" }, suggested === r ? "suggested" + (next ? " · " + next : "") : next ? next : " "), el("span", { class: "kbd" }, String(r)));
          actions.appendChild(btn);
          if (suggested === r) setTimeout(() => btn.focus({ preventScroll: true }), 20);
        });
      };
      drawActions();
      const typeToggle = el("input", { type: "checkbox" });
      typeToggle.checked = typeMode;
      typeToggle.addEventListener("change", () => {
        typeMode = typeToggle.checked;
        store.set("ps_type_answers", typeMode);
        if (!flipped) {
          main.unshift(current);
          draw();
        }
      });

      const recall = current.recall != null && current.state !== "new" ? Math.round(current.recall * 100) : null;
      PS.add(root,
        el("div", { class: "fc-meta" },
          el("span", null, `${left} left`),
          reviewed ? el("span", null, "·", ` ${reviewed} reviewed`) : null,
          practice ? el("span", { class: "badge info" }, "Practice")
            : early ? el("span", { class: "badge info", title: "Still in its learning steps; shown a little early" }, "Learning")
            : current.state === "new" ? el("span", { class: "badge" }, "New")
            : el("span", { class: "badge warn", title: "Predicted chance you remember it now" }, recall !== null ? `Due · ${recall}% recall` : "Due"),
          current.deck_title && (deck.mixed || deck.title.startsWith("Spaced review")) ? el("span", { class: "badge" }, current.deck_title) : null,
          el("span", { class: "grow" }),
          el("label", { class: "switch small", title: "Type your answer before flipping: you'll see which key ideas you got and a suggested rating" }, typeToggle, el("span", { class: "track" }), "Type answers"),
          PS.readButton(() => (flipped ? current.back : current.front), { label: "Read aloud (R)" }),
          ctx.aiOn ? el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => explainCard(ctx, current) }, icon("sparkles-outline"), "Explain", el("span", { class: "kbd" }, "E")) : null),
        card,
        hintBox = el("div", { class: "hint-ladder", hidden: true, "aria-live": "polite" }),
        el("div", { class: "typed-compare", hidden: true, "aria-live": "polite" }), actions);
      hintBtn = el("button", { type: "button", class: "ui-btn sm ghost hint-btn", title: "Get a cue without seeing the answer (H)", onclick: () => hint() }, icon("bulb-outline"), el("span", null, "Hint"));
      actions.parentNode.insertBefore(el("div", { class: "hint-row" }, hintBtn), actions);
      if (!typeMode) card.focus({ preventScroll: true });
      if (voice.prefs().autoRead) voice.speak(current.front);
      ctx.setFocus && ctx.setFocus({ front: current.front, back: current.back, revealed: false });
    }

    /** Re-test missed cards with AI questions from a new angle (apply, reverse, example, spot the mistake). */
    async function retestMisses() {
      const cards = [...missed.values()].filter((c) => c.id).slice(0, 8);
      PS.fill(root, el("div", { class: "panel pad" }, el("div", { class: "row soft" }, el("span", { class: "spinner" }), "Writing new questions about the cards you missed…")));
      let items;
      try {
        items = (await ctx.ai("variants", { card_ids: cards.map((c) => c.id) })).items;
      } catch (err) {
        PS.fill(root, el("div", { class: "panel pad stack" }, aiError(err), el("div", { class: "row" }, el("button", { type: "button", class: "ui-btn", onclick: () => draw() }, "Back"))));
        return;
      }
      const ANGLE = { apply: "Use it", reverse: "Name it", example: "Spot an example", mistake: "Find the mistake", compare: "Tell them apart" };
      let i = 0, ok = 0;
      const wrongCards = [];
      const show = () => {
        const v = items[i];
        if (!v) {
          ctx.stats.variants = { n: items.length, correct: ok };
          ctx.changed();
          PS.fill(root, doneCard(`New-angle re-test: ${ok} of ${items.length}`,
            ok === items.length ? "You know these beyond the card's wording. Nice." : "The ones you missed are worth another look: the fact hasn't fully transferred yet.",
            [wrongCards.length ? el("button", { type: "button", class: "ui-btn", onclick: () => { practice = true; main = wrongCards.slice(); missed.clear(); draw(); } }, icon("refresh-outline"), "Review those cards again") : null, nextBtn(ctx, task.queue ? "Finish" : "Next task")]));
          return;
        }
        const card = cards.find((c) => c.id === v.card_id);
        const fb = el("div", { class: "quiz-feedback", hidden: true });
        const btns = v.options.map((o, k) => el("button", { type: "button", class: "choice-btn", onclick: () => pickOpt(k) }, el("span", { class: "kbd" }, String(k + 1)), el("span", null, o)));
        function pickOpt(k) {
          if (btns[0].disabled) return;
          btns.forEach((b, j) => { b.disabled = true; if (j === v.answer) b.classList.add("correct"); else if (j === k) b.classList.add("wrong"); });
          const right = k === v.answer;
          if (right) ok++; else if (card) wrongCards.push(card);
          ctx.tally(right);
          fb.hidden = false;
          fb.className = "quiz-feedback " + (right ? "ok" : "bad");
          PS.fill(fb, el("div", { class: "fb-title" }, icon(right ? "checkmark-circle" : "close-circle"), right ? "Correct" : "Not quite"),
            v.why ? el("div", { class: "fb-exp" }, v.why) : null,
            card ? el("div", { class: "fb-exp small" }, "From your card: ", el("strong", null, card.front), " → ", card.back) : null,
            el("div", { class: "row mt-3" }, el("div", { class: "grow" }), el("button", { type: "button", class: "ui-btn primary", onclick: () => { i++; show(); } }, i + 1 < items.length ? "Next question" : "See results")));
          fb.querySelector(".ui-btn.primary").focus({ preventScroll: true });
        }
        retestKey = (e) => { if (/^[1-4]$/.test(e.key) && !btns[0].disabled) { pickOpt(Number(e.key) - 1); return true; } return false; };
        PS.fill(root, el("div", { class: "panel quiz-card" },
          el("div", { class: "fc-meta" }, el("span", null, `New angle ${i + 1} of ${items.length}`), el("span", { class: "grow" }), el("span", { class: "badge info" }, ANGLE[v.angle] || "New angle"),
            PS.readButton(() => v.question + ". " + v.options.join(". "), { label: "Read aloud" })),
          el("div", { class: "quiz-question " + sizeClass(v.question) }, v.question),
          el("div", { class: "quiz-body" }, btns), fb));
      };
      show();
    }
    let retestKey = null;

    function rate(r) {
      const c = current;
      reviewed++;
      if (r === 1) missed.set(c.id || c.front, c);
      if (practice) {
        if (r === 1) main.splice(Math.min(3, main.length), 0, c);
        ctx.stats.cardsReviewed++;
        ctx.changed();
      } else {
        // Short learning/relearning steps come back within this session.
        const days = previews ? previews[r] : 0;
        if (days * 86400 * 1000 <= LEARN_AHEAD_MS) learning.push({ card: c, dueAt: Date.now() + days * 86400 * 1000 });
        ctx.review(c, r);
      }
      draw();
    }

    draw();
    return {
      el: root,
      onKey(e, typing) {
        if (!typing && retestKey && !current && retestKey(e)) { e.preventDefault(); return true; }
        if (typing || !current) return false;
        if ((e.key === "h" || e.key === "H") && !flipped) { e.preventDefault(); hint(); return true; }
        if (e.key === "r" || e.key === "R") { e.preventDefault(); voice.toggle(flipped ? current.back : current.front); return true; }
        if ((e.key === " " || e.key === "Enter") && !flipped && typeMode) { e.preventDefault(); root.querySelector(".typed-input")?.focus(); return true; }
        if ((e.key === " " || e.key === "Enter") && !flipped) { e.preventDefault(); flip(); return true; }
        if (flipped && /^[1-4]$/.test(e.key)) { e.preventDefault(); rate(Number(e.key)); return true; }
        if ((e.key === "e" || e.key === "E") && ctx.aiOn) { e.preventDefault(); explainCard(ctx, current); return true; }
        return false;
      },
      destroy() { voice.stop(); ctx.stats.reviewSec = (ctx.stats.reviewSec || 0) + (Date.now() - startedAt) / 1000; },
    };
  }

  // ===========================================================================
  // Flashcards: create
  // ===========================================================================
  function flashCreate(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack lg" });
    const list = el("div", { class: "created-list" });
    let made = 0;
    const counter = el("span", { class: "badge brand" }, "0 added");
    const drawCard = (c) => list.prepend(el("div", { class: "created-item" }, el("strong", null, c.front), el("span", null, c.back)));
    const onAdded = (cards) => {
      made += cards.length;
      counter.textContent = `${made} added`;
      cards.forEach(drawCard);
    };
    const tips = el("div", { class: "tip-row" },
      ["One fact per card", "Ask a question, not just a topic", "Use your own words", "Add a 'why' card for big ideas"].map((t) => el("span", { class: "tip" }, icon("checkmark"), t)));
    const aiBtn = ctx.aiOn && (deck.notes || deck.summary) ? el("button", { type: "button", class: "ui-btn ai sm", onclick: async (e) => {
      const b = e.currentTarget;
      b.classList.add("is-loading");
      try {
        const res = await ctx.ai("more", { kind: "flash", count: 10 });
        if (!res.items.length) { toast("The AI didn't find new material to add.", "warn"); return; }
        onAdded(await ctx.addCards("flash", res.items));
        toast(`Added ${plural(res.items.length, "card")} from your notes. Delete any you don't like on the deck page.`, "success");
      } catch (err) {
        toast(err.message, "error");
      } finally {
        b.classList.remove("is-loading");
      }
    } }, icon("sparkles"), "Draft 10 from my notes") : null;

    PS.add(root, el("div", { class: "row between" }, tips, el("div", { class: "row" }, counter, aiBtn)), quickAddCard(ctx, onAdded), notesPeek(deck), list);
    deck.cards.slice(-5).forEach(drawCard);
    setTimeout(() => root.querySelector("textarea")?.focus(), 50);
    return { el: root };
  }

  // ===========================================================================
  // Quiz: run
  //   answer → (confidence: guess / unsure / sure) → feedback → next
  //   Missed questions return later in the same round until answered correctly
  //   (initial-criterion learning), and confident errors are flagged: they're
  //   the most correctable once you see the answer (hypercorrection effect).
  // ===========================================================================
  const CONFIDENCE = [["guess", "Guess", "Just guessing"], ["unsure", "Unsure", "Think so, not certain"], ["sure", "Sure", "I know this"]];

  function quizRun(ctx) {
    return quizEngine(ctx, { mode: "quiz" });
  }

  /** Pre-test: answer questions on material you haven't studied yet. Nothing is scheduled. */
  function pretest(ctx) {
    return quizEngine(ctx, { mode: "pretest" });
  }

  function quizEngine(ctx, { mode }) {
    const { deck } = ctx;
    const isPre = mode === "pretest";
    const root = el("div", { class: "quiz-wrap" });
    let queue;
    if (isPre) {
      const fresh = deck.quiz.filter((q) => q.state === "new");
      const mcqFirst = [...shuffle(fresh.filter((q) => q.choices && q.choices.length > 1)), ...shuffle(fresh.filter((q) => !(q.choices && q.choices.length > 1)))];
      queue = mcqFirst.slice(0, 6);
    } else {
      const missedFirst = deck.quiz.filter((q) => isDue(q) || (q.lapses || 0) > 0);
      const rest = deck.quiz.filter((q) => !missedFirst.includes(q));
      queue = [...shuffle(missedFirst), ...shuffle(rest)];
    }
    const askConfidence = !isPre && ctx.confidenceCheck;
    let total0 = queue.length;
    let answered = 0, right = 0, firstTryRight = 0;
    const seen = new Set();
    const requeued = new Map(); // card → times requeued this round
    const missed = [];
    const round = { guess: { n: 0, c: 0 }, unsure: { n: 0, c: 0 }, sure: { n: 0, c: 0 } };
    let current = null;
    let stage = "answer"; // answer → confidence → feedback
    let attempt = null;   // { correct, confidence, given }
    let choiceBtns = [];
    let confBtns = [];
    let input = null;

    function commit() {
      if (!attempt || attempt.committed) return;
      attempt.committed = true;
      if (isPre) {
        ctx.stats.pretest.n++;
        if (attempt.correct) ctx.stats.pretest.c++;
        ctx.changed();
        return;
      }
      ctx.answerQuiz(current, attempt.correct, attempt.confidence);
    }

    function draw() {
      root.innerHTML = "";
      choiceBtns = [];
      confBtns = [];
      input = null;
      stage = "answer";
      attempt = null;
      if (!deck.quiz.length || (isPre && !total0)) {
        PS.add(root, el("div", { class: "panel empty" }, icon("help-circle-outline"), el("h3", null, isPre ? "Nothing new to pre-test" : "No quiz questions yet"),
          el("p", null, isPre ? "Every question in this deck has been seen before." : "Write a few questions in a quiz-creation task, or add them from the deck page."), nextBtn(ctx)));
        return;
      }
      current = queue.shift() || null;
      if (!current) return drawResults();

      const isMcq = current.choices && current.choices.length > 1;
      const retry = seen.has(current);
      const fb = el("div", { class: "quiz-feedback", hidden: true });
      const confRow = el("div", { class: "conf-row", hidden: true });
      const head = el("div", { class: "fc-meta" },
        el("span", null, `Question ${answered + 1} of ${Math.max(total0, answered + queue.length + 1)}`),
        el("span", null, "·", ` ${right} correct`),
        retry ? el("span", { class: "badge warn", title: "You missed this earlier in the round" }, "Try again") : null,
        el("span", { class: "grow" }),
        current.deck_title && deck.mixed ? el("span", { class: "badge" }, current.deck_title) : null,
        el("span", { class: "badge" }, isMcq ? "Multiple choice" : "Short answer"),
        PS.readButton(() => current.front + (isMcq ? ". " + current.choices.join(". ") : ""), { label: "Read aloud" }));
      const q = el("div", { class: "quiz-question " + sizeClass(current.front) }, current.front);
      ctx.setFocus && ctx.setFocus({ front: current.front, back: current.back, revealed: false });
      const body = el("div", { class: "quiz-body" });

      if (isMcq) {
        shuffle(current.choices).forEach((ch, i) => {
          const b = el("button", { type: "button", class: "choice-btn", onclick: () => answered_(ch === current.back, ch, b) }, el("span", { class: "kbd" }, String(i + 1)), el("span", null, ch));
          choiceBtns.push(b);
          body.appendChild(b);
        });
      } else {
        input = el("input", { class: "input lg", placeholder: isPre ? "Your best guess" : "Type your answer and press Enter", autocomplete: "off", spellcheck: "false" });
        var check = el("button", { type: "button", class: "ui-btn primary lg", onclick: () => submitShort() }, isPre ? "Guess" : "Check");
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (stage === "answer") submitShort();
            else if (stage === "feedback") advance();
          }
        });
        PS.add(body, el("div", { class: "row" }, el("div", { class: "grow" }, input), check),
          el("button", { type: "button", class: "ui-btn ghost sm mt-2", onclick: () => answered_(false, null, null, true) }, isPre ? "No idea: show me" : "I don't know: show me"));
        setTimeout(() => input.focus(), 30);
      }
      if (isPre && !answered) PS.add(root, el("div", { class: "callout pretest-note" }, icon("help-buoy-outline"),
        el("div", null, el("strong", null, "Guessing is the point. "), "You haven't studied these yet. Trying first, then seeing the answer, makes it stick better than reading it cold.")));
      PS.add(root, el("div", { class: "panel quiz-card" }, head, q, body, confRow, fb));

      function submitShort() {
        if (stage !== "answer" || !input.value.trim()) return;
        const g = fuzzyGrade(input.value, current.back);
        answered_(g.correct, input.value, null, false, g.close);
      }

      // Step 1: an answer was given. Ask for confidence before revealing correctness.
      function answered_(correct, given, btn, dontKnow = false, close = false) {
        if (stage !== "answer") return;
        attempt = { correct, confidence: dontKnow ? "guess" : null, given, close, dontKnow, first: !seen.has(current) };
        if (input) input.disabled = true;
        if (typeof check !== "undefined" && check) check.disabled = true;
        choiceBtns.forEach((b) => (b.disabled = true));
        if (btn) btn.classList.add("chosen");
        if (askConfidence && !dontKnow) {
          stage = "confidence";
          confRow.hidden = false;
          PS.fill(confRow, el("span", { class: "conf-label" }, "How sure are you?"),
            ...CONFIDENCE.map(([key, label, tip], i) => {
              const b = el("button", { type: "button", class: "conf-btn conf-" + key, title: tip, onclick: () => setConfidence(key) }, el("span", { class: "kbd" }, String(i + 1)), label);
              confBtns.push(b);
              return b;
            }));
          confBtns[1].focus();
        } else {
          reveal();
        }
      }

      function setConfidence(level) {
        if (stage !== "confidence") return;
        attempt.confidence = level;
        round[level].n++;
        if (attempt.correct) round[level].c++;
        confBtns.forEach((b) => b.classList.toggle("on", b.classList.contains("conf-" + level)));
        reveal();
      }

      // Step 2: show the answer.
      function reveal() {
        stage = "feedback";
        ctx.setFocus && ctx.setFocus({ front: current.front, back: current.back, revealed: true });
        answered++;
        if (attempt.correct) right++;
        if (attempt.correct && attempt.first) firstTryRight++;
        seen.add(current);
        choiceBtns.forEach((b) => {
          const txt = b.lastChild.textContent;
          if (txt === current.back) b.classList.add("correct");
          else if (b.classList.contains("chosen")) b.classList.add("wrong");
        });
        if (input) input.classList.add(attempt.correct ? "is-ok" : "is-bad");
        if (!attempt.correct && !isPre) {
          // Initial criterion: missed questions come back a few questions later, until right.
          const n = requeued.get(current) || 0;
          if (n < 2) {
            requeued.set(current, n + 1);
            queue.splice(Math.min(3, queue.length), 0, current);
          }
          if (!missed.includes(current)) missed.push(current);
        }
        showFeedback();
        commit();
      }

      function showFeedback() {
        const correct = attempt.correct;
        const hyper = !correct && attempt.confidence === "sure";
        const extra = [];
        if (!correct && !isPre && input && !attempt.dontKnow) {
          extra.push(el("button", { type: "button", class: "ui-btn sm", onclick: () => override(), title: "Your answer meant the same thing" }, icon("hand-right-outline"), "I was right"));
          if (ctx.aiOn && attempt.close) {
            extra.push(el("button", { type: "button", class: "ui-btn sm ai", onclick: async (e) => {
              const b = e.currentTarget;
              b.classList.add("is-loading");
              try {
                const res = await ctx.ai("grade", { question: current.front, expected: current.back, given: attempt.given });
                if (res.result.correct) override(res.result.feedback);
                else { toast(res.result.feedback || "The AI agrees it's not quite right.", "info"); b.remove(); }
              } catch (err) {
                toast(err.message, "error");
                b.classList.remove("is-loading");
              }
            } }, icon("sparkles-outline"), "Ask AI to check"));
          }
        }
        if (!correct && !isPre && ctx.aiOn && isMcq && attempt.given) {
          extra.push(el("button", { type: "button", class: "ui-btn sm ai", title: "Why the option you picked doesn't fit, and how to tell them apart", onclick: async (e) => {
            const b = e.currentTarget, card = current;
            b.classList.add("is-loading");
            try {
              const res = await ctx.ai("why_wrong", card.id ? { card_id: card.id, chosen: attempt.given } : { question: card.front, choices: card.choices, correct: card.back, chosen: attempt.given, explanation: card.extra || "" });
              const r = res.result;
              b.remove();
              fb.insertBefore(el("div", { class: "why-wrong" },
                el("div", null, el("strong", null, `Why not “${attempt.given}”: `), r.why_chosen_is_wrong),
                el("div", null, el("strong", null, "Why it's “" + card.back + "”: "), r.why_right),
                r.rule ? el("div", { class: "why-rule" }, icon("key-outline"), " ", r.rule) : null), fb.lastChild);
            } catch (err) { toast(err.message, "error"); b.classList.remove("is-loading"); }
          } }, icon("sparkles-outline"), "Why not my answer?"));
        }
        fb.hidden = false;
        fb.className = "quiz-feedback " + (correct ? "ok" : "bad");
        PS.fill(fb,
          el("div", { class: "fb-title" }, icon(correct ? "checkmark-circle" : "close-circle"),
            correct ? (attempt.confidence === "guess" ? "Correct, and a lucky guess" : "Correct") : isPre ? "Not yet, and that's fine" : "Not quite"),
          !correct ? el("div", null, "Answer: ", el("strong", null, current.back)) : null,
          hyper ? el("div", { class: "hyper-note" }, icon("flash"), el("span", null, el("strong", null, "You were sure, but it's wrong. "), "These are the easiest mistakes to fix: read the explanation, then say the right answer out loud.")) : null,
          current.extra ? el("div", { class: "fb-exp" }, current.extra) : null,
          !correct && !isPre && requeued.get(current) ? el("div", { class: "fb-exp small" }, icon("repeat-outline"), " This one will come back in a few questions.") : null,
          el("div", { class: "row mt-3" }, ...extra, el("div", { class: "grow" }),
            el("button", { type: "button", class: "ui-btn primary", onclick: advance }, queue.length ? "Next question" : "See results", el("span", { class: "kbd" }, "Enter"))));
        fb.querySelector(".ui-btn.primary").focus({ preventScroll: true });
      }

      function override(note) {
        if (!attempt || attempt.correct) return;
        // The answer was right after all: undo the miss and the requeue.
        attempt.correct = true;
        right++;
        if (attempt.first) firstTryRight++;
        const qi = queue.indexOf(current);
        if (qi >= 0) queue.splice(qi, 1);
        requeued.delete(current);
        const mi = missed.indexOf(current);
        if (mi >= 0) missed.splice(mi, 1);
        if (attempt.confidence) round[attempt.confidence].c++;
        if (input) input.classList.replace("is-bad", "is-ok");
        // Undo the session tallies from the "wrong" record, then re-record as correct
        // (the server's spaced-repetition state gets a follow-up Good review).
        ctx.stats.incorrect = Math.max(0, ctx.stats.incorrect - 1);
        const cal = attempt.confidence && ctx.stats.calibration[attempt.confidence];
        if (cal) cal.n = Math.max(0, cal.n - 1);
        if (attempt.confidence === "sure") ctx.stats.hypercorrect = Math.max(0, ctx.stats.hypercorrect - 1);
        attempt.committed = false;
        commit();
        showFeedback();
        if (note) fb.insertBefore(el("div", { class: "fb-exp" }, icon("sparkles-outline"), " ", note), fb.lastChild);
      }
    }

    function drawResults() {
      const pct = answered ? Math.round((right / answered) * 100) : 0;
      if (isPre) {
        PS.add(root, doneCard(`Pre-test done: ${right} of ${answered} right`,
          "That's your starting point, and low is normal. Now study it properly: the questions you just saw will stick better.", [nextBtn(ctx, "Start studying")]));
        return;
      }
      const lines = CONFIDENCE.filter(([k]) => round[k].n).map(([k, label]) => `${label}: right ${round[k].c} of ${round[k].n}`);
      const sure = round.sure;
      let calibration = null;
      if (sure.n >= 3) {
        const p = sure.c / sure.n;
        calibration = p >= 0.85 ? "Your confidence is well calibrated: when you're sure, you're usually right." :
          p >= 0.6 ? "You're a little overconfident: some things you felt sure about weren't right yet." :
          "Watch out for overconfidence: many answers you were sure about were wrong. Those are exactly the ones to review.";
      }
      PS.add(root, doneCard(`${firstTryRight} / ${total0} right first time (${total0 ? Math.round((firstTryRight / total0) * 100) : pct}%)`,
        missed.length ? `You practised the missed ones until they stuck. They'll also come back sooner in future sessions.` : "Perfect round.",
        [
          el("button", { type: "button", class: "ui-btn", onclick: () => { queue = shuffle(deck.quiz.slice()); total0 = queue.length; answered = right = firstTryRight = 0; seen.clear(); requeued.clear(); missed.length = 0; Object.values(round).forEach((r) => (r.n = r.c = 0)); draw(); } }, icon("shuffle"), "New round"),
          nextBtn(ctx),
        ]));
      if (lines.length) {
        PS.add(root.querySelector(".ws-done"), el("div", { class: "calibration-box" },
          el("strong", null, icon("speedometer-outline"), " Confidence check"), el("span", null, lines.join(" · ")), calibration ? el("span", { class: "soft small" }, calibration) : null));
      }
    }

    function advance() {
      draw();
    }

    draw();
    return {
      el: root,
      onKey(e, typing) {
        if (stage === "confidence" && /^[1-3]$/.test(e.key)) { e.preventDefault(); confBtns[Number(e.key) - 1].click(); return true; }
        if (typing) return false;
        if (stage === "answer" && /^[1-6]$/.test(e.key) && choiceBtns[Number(e.key) - 1]) { e.preventDefault(); choiceBtns[Number(e.key) - 1].click(); return true; }
        if (stage === "feedback" && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); advance(); return true; }
        return false;
      },
      destroy: () => {},
    };
  }

  // ===========================================================================
  // Quiz: create
  // ===========================================================================
  function quizCreate(ctx) {
    const root = el("div", { class: "stack lg" });
    const list = el("div", { class: "created-list" });
    let type = "mcq";
    const question = growing("", "Question", "front");
    const choices = [0, 1, 2, 3].map((i) => el("input", { class: "input", placeholder: i === 0 ? "Correct answer" : `Tempting wrong answer ${i}` }));
    const answer = el("input", { class: "input", placeholder: "Answer (a short phrase)" });
    const explanation = el("input", { class: "input", placeholder: "Why is that the answer? (optional)" });
    const typeArea = el("div");
    const drawType = () => {
      PS.fill(typeArea, type === "mcq"
        ? el("div", { class: "grid cols-2", style: { gap: "8px" } }, choices.map((c, i) => el("div", { class: "choice-input" + (i === 0 ? " correct" : "") }, icon(i === 0 ? "checkmark-circle" : "close-circle-outline"), c)))
        : answer);
    };
    const seg = el("div", { class: "seg" },
      ["mcq", "short"].map((t) => el("button", { type: "button", class: t === type ? "on" : "", onclick: (e) => { type = t; seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); drawType(); } }, t === "mcq" ? "Multiple choice" : "Short answer")));
    drawType();
    const add = async () => {
      const item = { question: question.value.trim(), explanation: explanation.value.trim() };
      if (type === "mcq") {
        const opts = choices.map((c) => c.value.trim()).filter(Boolean);
        if (!choices[0].value.trim() || opts.length < 2) { toast("Add the correct answer and at least one wrong option.", "warn"); return; }
        item.answer = choices[0].value.trim();
        item.choices = shuffle(opts);
      } else {
        item.answer = answer.value.trim();
      }
      if (!item.question || !item.answer) { toast("Add a question and an answer.", "warn"); return; }
      try {
        const [card] = await ctx.addCards("quiz", [item]);
        list.prepend(el("div", { class: "created-item" }, el("strong", null, card.front), el("span", null, card.back)));
        question.value = answer.value = explanation.value = "";
        choices.forEach((c) => (c.value = ""));
        autoGrow(question);
        question.focus();
      } catch (err) {
        toast(err.message, "error");
      }
    };
    PS.add(root, 
      el("div", { class: "panel pad stack" }, seg, question, typeArea, explanation, el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn primary", onclick: add }, icon("add"), "Add question"))),
      notesPeek(ctx.deck), list);
    setTimeout(() => question.focus(), 50);
    return { el: root };
  }

  // ===========================================================================
  // Mind map: recall + build
  // ===========================================================================
  function mindRecall(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack" });
    if (!deck.mindmap) {
      PS.add(root, el("div", { class: "panel empty" }, icon("git-network-outline"), el("h3", null, "No mind map yet"), el("p", null, "This deck doesn't have a map to recall. Build one in the next task."), nextBtn(ctx)));
      return { el: root };
    }
    const progress = el("span", { class: "badge brand" });
    const host = el("div", { class: "mm-host session-mm" });
    let mm = null;
    PS.add(root, el("div", { class: "toolbar", style: { margin: 0 } }, progress, el("span", { class: "soft small grow" }, "Click a hidden node once you've said what it is."),
      el("button", { type: "button", class: "ui-btn sm", onclick: () => { mm.setRecallMode(false); progress.textContent = "All revealed"; } }, icon("eye-outline"), "Reveal all")), host);
    requestAnimationFrame(() => {
      mm = Mindmap.create(host, {
        data: deck.mindmap, editable: false,
        onReveal: (n, total) => {
          progress.textContent = `${n} / ${total} recalled`;
          ctx.stats.revealed = (ctx.stats.revealed || 0) + 1;
          if (n === total) toast("Every node recalled. Nice.", "success");
        },
      });
      mm.setRecallMode(true);
      progress.textContent = `0 / ${mm.size - 1} recalled`;
    });
    return { el: root, destroy: () => mm && mm.destroy() };
  }

  function mindBuild(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack" });
    const host = el("div", { class: "mm-host session-mm" });
    let mm = null;
    const prompts = deck.mindmap
      ? ["Add a real-world example under each main branch", "Draw a connection between two branches that affect each other", "Add a 'why does this matter?' node", "Find the branch you know least and expand it"]
      : ["Put the topic in the middle", "Add 3-6 main branches", "Add 2-4 details under each branch", "Connect ideas across branches"];
    const input = el("input", { class: "input", placeholder: deck.mindmap ? "Add an idea (select a node first to attach it)" : "Central topic, e.g. " + (deck.title === "Quick session" ? "Photosynthesis" : deck.title), maxlength: "200" });
    const form = el("form", { class: "row", onsubmit: (e) => {
      e.preventDefault();
      if (!input.value.trim() || !mm) return;
      mm.addNode(input.value.trim(), mm.selected);
      input.value = "";
      input.placeholder = "Add an idea (select a node first to attach it)";
    } }, el("div", { class: "grow" }, input), el("button", { type: "submit", class: "ui-btn primary" }, icon("add"), "Add"));
    const aiBtn = ctx.aiOn && !deck.mindmap && ((deck.notes || "").trim() || deck.cards.length) ? el("button", { type: "button", class: "ui-btn ai sm", onclick: async (e) => {
      const b = e.currentTarget;
      b.classList.add("is-loading");
      try {
        const res = await ctx.ai("more", { kind: "mindmap" });
        mm.load(res.items);
        ctx.saveDeck({ mindmap: mm.getData() });
        b.remove();
      } catch (err) {
        toast(err.message, "error");
        b.classList.remove("is-loading");
      }
    } }, icon("sparkles"), "Start from my notes") : null;
    PS.add(root, el("div", { class: "tip-row" }, prompts.map((p) => el("span", { class: "tip" }, icon("arrow-forward"), p)), aiBtn), host, form,
      el("p", { class: "hint" }, "Double-click empty space to add · double-click a node to edit · select + Tab for a child, Enter for a sibling · drag a node's edge dot to connect."));
    requestAnimationFrame(() => {
      mm = Mindmap.create(host, { data: deck.mindmap, editable: true, onChange: (d) => ctx.saveDeck({ mindmap: d }) });
      if (deck.mindmap && deck.mindmap.tree) ctx.saveDeck({ mindmap: mm.getData() });
    });
    return { el: root, destroy: () => mm && mm.destroy() };
  }

  /**
   * Map it from memory: build the mind map on a blank canvas with nothing to
   * look at, then compare with the reference map (or your notes). Building maps
   * from memory is retrieval practice; copying them from notes is not
   * (Karpicke & Blunt, 2011; Blunt & Karpicke, 2014).
   */
  function mindFree(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack" });
    const hasRef = !!deck.mindmap;
    const host = el("div", { class: "mm-host session-mm" });
    let mm = null, ref = null;
    const input = el("input", { class: "input", placeholder: "Start with the central topic, then add what you remember (select a node to attach to it)", maxlength: "200" });
    const form = el("form", { class: "row", onsubmit: (e) => {
      e.preventDefault();
      if (!input.value.trim() || !mm) return;
      mm.addNode(input.value.trim(), mm.selected);
      input.value = "";
    } }, el("div", { class: "grow" }, input), el("button", { type: "submit", class: "ui-btn primary" }, icon("add"), "Add"));
    const compareBtn = el("button", { type: "button", class: "ui-btn", onclick: compare }, icon("git-compare-outline"), hasRef ? "Done: compare with the reference" : "Done: check against my notes");
    PS.add(root,
      el("div", { class: "callout" }, icon("eye-off-outline"), el("div", null, el("strong", null, "No peeking. "), "Map everything you can remember: the main branches, the details, and how they connect. Then compare.")),
      host, form,
      el("div", { class: "row between" }, el("p", { class: "hint" }, "Double-click to add or edit · select a node + Tab for a child, Enter for a sibling · drag a node's edge dot to connect."), compareBtn));

    requestAnimationFrame(() => {
      mm = Mindmap.create(host, { data: null, editable: true, onChange: () => {} });
    });

    function compare() {
      if (!mm || mm.size < 2) {
        toast("Add at least a few nodes from memory first.", "warn");
        return;
      }
      const yours = mm.labels().map((l) => l.text.toLowerCase());
      compareBtn.remove();
      form.remove();
      const refBox = el("div", { class: "mm-host session-mm" });
      let summary = null;
      if (hasRef) {
        // Rough overlap: which reference labels have a close match in yours?
        requestAnimationFrame(() => {
          ref = Mindmap.create(refBox, { data: deck.mindmap, editable: false });
          const labels = ref.labels().filter((l) => !l.root);
          const words = (t) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3);
          const yourWords = new Set(yours.flatMap(words));
          const found = labels.filter((l) => words(l.text).some((w) => yourWords.has(w)) || yours.includes(l.text.toLowerCase()));
          const missing = labels.filter((l) => !found.includes(l));
          ctx.stats.recall.push(Math.round((found.length / Math.max(1, labels.length)) * 100));
          ctx.changed();
          PS.fill(summary,
            el("strong", null, `You recalled about ${found.length} of ${labels.length} ideas in the reference map.`),
            missing.length ? el("div", { class: "small soft mt-1" }, "Not on your map: ", missing.slice(0, 12).map((m) => m.text).join(" · ")) : el("div", { class: "small soft" }, "You covered everything. Nice."));
        });
        summary = el("div", { class: "callout ok" });
        PS.add(root, summary, el("div", { class: "compare-grid" },
          el("div", null, el("h4", { class: "col-head" }, icon("person-outline"), "Your map (from memory)"), host),
          el("div", null, el("h4", { class: "col-head" }, icon("git-network-outline"), "Reference map"), refBox)));
      } else {
        const notes = (deck.notes || "").trim();
        PS.add(root, el("div", { class: "compare-grid" },
          el("div", null, el("h4", { class: "col-head" }, icon("person-outline"), "Your map (from memory)"), host),
          el("div", { class: "panel pad" }, el("h4", { class: "col-head" }, icon("document-text-outline"), "Your notes"),
            notes ? el("div", { class: "prose compare-notes" }, notes) : el("p", { class: "muted" }, "This deck has no notes to compare against. Add them on the deck page."))),
          el("div", { class: "row" },
            el("button", { type: "button", class: "ui-btn soft", onclick: (e) => {
              ctx.saveDeck({ mindmap: mm.getData() });
              e.currentTarget.replaceWith(el("span", { class: "badge ok" }, icon("checkmark"), "Saved as this deck's mind map"));
            } }, icon("save-outline"), "Save my map to the deck")));
      }
      requestAnimationFrame(() => mm && mm.fit());
    }

    return { el: root, destroy: () => { mm && mm.destroy(); ref && ref.destroy(); } };
  }

  // ===========================================================================
  // Speed Notes (blurting): recall, then compare
  // ===========================================================================
  const blurtKey = (deck) => "ps_blurt_" + (deck.id || "quick");

  function blurtRecall(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack lg" });
    const draw = () => {
      root.innerHTML = "";
      if (!(deck.notes || "").trim() && !deck._skipNotes) {
        const notes = el("textarea", { class: "textarea notes-area", rows: "10", placeholder: "Paste the notes you're studying (optional, but needed to find what you missed)" });
        PS.add(root, el("div", { class: "panel pad stack" },
          el("h3", { class: "section-title", style: { margin: 0 } }, icon("document-text-outline"), "First: what are you trying to remember?"),
          el("p", { class: "soft small" }, "Paste your source notes. They'll be hidden while you write, then used to find your gaps."), notes,
          el("div", { class: "row end" },
            el("button", { type: "button", class: "ui-btn ghost", onclick: () => { deck._skipNotes = true; draw(); } }, "Skip"),
            el("button", { type: "button", class: "ui-btn primary", onclick: () => {
              if (notes.value.trim().length < 20) { toast("Paste a bit more, or skip.", "warn"); return; }
              ctx.saveDeck({ notes: notes.value.trim() });
              draw();
            } }, "Hide notes & start recalling"))));
        return;
      }
      const saved = store.get(blurtKey(deck));
      const area = el("textarea", { class: "textarea blurt-area", placeholder: `Write everything you remember about ${deck.title === "Quick session" ? "the topic" : deck.title}. Keywords, facts, examples, how things connect. Don't stop to check.`, spellcheck: "false" });
      area.value = saved && saved.text ? saved.text : "";
      const count = el("span", { class: "badge brand" }, `${words(area.value)} words`);
      area.addEventListener("input", () => {
        count.textContent = `${words(area.value)} words`;
        store.set(blurtKey(deck), { text: area.value, at: Date.now() });
      });
      PS.add(root, el("div", { class: "row between" }, el("span", { class: "soft small" }, icon("eye-off-outline"), " Notes hidden. Writing (or saying) it from memory is what makes this work."), el("div", { class: "row" }, PS.dictateButton(area), count)), area);
      setTimeout(() => area.focus(), 40);
    };
    draw();
    return { el: root };
  }

  function blurtCompare(ctx) {
    const { deck } = ctx;
    const recall = (store.get(blurtKey(deck)) || {}).text || "";
    const root = el("div", { class: "stack lg" });

    if (!(deck.notes || "").trim()) {
      const notes = el("textarea", { class: "textarea", rows: "8", placeholder: "Paste your original notes to compare against" });
      PS.add(root, el("div", { class: "panel pad stack" }, el("h3", { class: "section-title", style: { margin: 0 } }, "Paste your notes to compare"), notes,
        el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn primary", onclick: () => {
          if (!notes.value.trim()) return;
          ctx.saveDeck({ notes: notes.value.trim() });
          root.replaceWith(blurtCompare(ctx).el);
        } }, "Compare"))), el("div", { class: "panel pad" }, el("h4", null, "What you recalled"), el("div", { class: "prose" }, recall || "(nothing written)")));
      return { el: root };
    }

    const source = el("div", { class: "prose compare-notes", tabindex: "0" }, deck.notes);
    const missedList = el("ul", { class: "missed-list" });
    const markBtn = el("button", { type: "button", class: "ui-btn sm soft", onclick: mark }, icon("color-wand-outline"), "Mark selection as missed");
    const clozeBtn = el("button", { type: "button", class: "ui-btn sm", hidden: true, onclick: highlightsToCloze }, icon("create-outline"), "Turn into fill-in-the-blanks");
    const aiOut = el("div");

    function mark() {
      const sel = window.getSelection();
      if (!sel.rangeCount || sel.isCollapsed || !source.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        toast("Select text in your notes that you forgot, then press the button.", "info");
        return;
      }
      const range = sel.getRangeAt(0);
      const m = el("mark", { class: "missed-mark" });
      try {
        range.surroundContents(m);
      } catch (_) {
        m.appendChild(range.extractContents());
        range.insertNode(m);
      }
      sel.removeAllRanges();
      drawMissed();
    }
    function drawMissed() {
      const marks = [...source.querySelectorAll("mark")].map((x) => x.textContent.trim()).filter(Boolean);
      PS.fill(missedList, ...(marks.length ? marks.map((t) => el("li", null, t)) : [el("li", { class: "muted" }, "Nothing marked yet")]));
      clozeBtn.hidden = !marks.length;
    }
    function highlightsToCloze() {
      const marks = [...source.querySelectorAll("mark")].map((x) => x.textContent.trim()).filter(Boolean);
      const sentences = deck.notes.match(/[^.!?\n]+[.!?]?/g) || [deck.notes];
      const made = [];
      marks.forEach((h) => {
        const s = sentences.find((x) => x.includes(h));
        if (!s) return;
        made.push({ id: Math.random().toString(36).slice(2, 10), text: s.trim().replace(h, `{{${h}}}`) });
      });
      if (!made.length) return;
      ctx.saveDeck({ cloze: [...made, ...deck.cloze] });
      ctx.stats.created.cloze += made.length;
      toast(`Created ${plural(made.length, "fill-in-the-blank passage")} from what you missed.`, "success");
      clozeBtn.hidden = true;
    }

    async function analyze(e) {
      const b = e.currentTarget;
      if (words(recall) < 3) { toast("Write down what you remember in the blurt task first.", "warn"); return; }
      b.classList.add("is-loading");
      PS.fill(aiOut, el("div", { class: "panel pad row soft" }, el("span", { class: "spinner" }), "Comparing your recall with your notes…"));
      try {
        const res = await ctx.ai("recall", { recall, source: deck.notes });
        const r = res.result;
        ctx.stats.recall.push(r.score);
        ctx.changed();
        const addAll = el("button", { type: "button", class: "ui-btn primary sm", onclick: async (ev) => {
          const b = ev.currentTarget; // currentTarget is null once we await
          const items = r.missed.filter((m) => m.question && m.answer).map((m) => ({ front: m.question, back: m.answer }));
          if (!items.length) return;
          b.classList.add("is-loading");
          try {
            await ctx.addCards("flash", items);
            toast(`Added ${plural(items.length, "flashcard")} for the gaps. They'll show up in your reviews.`, "success");
            b.replaceWith(el("span", { class: "badge ok" }, icon("checkmark"), "Added to deck"));
          } catch (err) {
            toast(err.message, "error");
            b.classList.remove("is-loading");
          }
        } }, icon("add"), "Turn gaps into flashcards");
        PS.fill(aiOut, el("div", { class: "panel pad ai-result" },
          el("div", { class: "row", style: { gap: "18px", alignItems: "center" } }, scoreRing(r.score, "recalled"),
            el("div", { class: "grow" }, el("h3", null, "Recall analysis"), el("p", { class: "soft" }, r.feedback),
              r.next_focus ? el("p", { class: "small mt-2" }, el("strong", null, "Focus next: "), r.next_focus) : null)),
          el("div", { class: "grid cols-2 mt-4" },
            el("div", null, el("h4", { class: "ok-text" }, icon("checkmark-circle"), ` You remembered (${r.covered.length})`), el("ul", { class: "bullets small" }, r.covered.map((c) => el("li", null, c)))),
            el("div", null, el("div", { class: "row between" }, el("h4", { class: "bad-text" }, icon("alert-circle"), ` You missed (${r.missed.length})`), r.missed.length ? addAll : null),
              el("ul", { class: "missed-ai" }, r.missed.map((m) => el("li", { class: "imp-" + m.importance }, el("span", { class: "imp" }, m.importance), m.point))))),
          r.misconceptions.length ? el("div", { class: "mt-4" }, el("h4", { class: "warn-text" }, icon("warning"), " Check these"),
            r.misconceptions.map((m) => el("div", { class: "misconception" }, el("s", null, m.claim), el("span", null, "→ ", m.correction)))) : null));
        b.remove();
      } catch (err) {
        PS.fill(aiOut, aiError(err));
        b.classList.remove("is-loading");
      }
    }

    drawMissed();
    PS.add(root, 
      el("div", { class: "toolbar", style: { margin: 0 } },
        ctx.aiOn ? el("button", { type: "button", class: "ui-btn ai", onclick: analyze }, icon("sparkles"), "Find my gaps with AI") : el("span", { class: "soft small" }, "Read your notes and mark everything you missed."),
        el("div", { class: "grow" }), markBtn, clozeBtn),
      aiOut,
      el("div", { class: "compare-grid" },
        el("div", { class: "panel pad" }, el("h4", { class: "col-head" }, icon("document-text-outline"), "Your notes"), source),
        el("div", { class: "panel pad" }, el("h4", { class: "col-head" }, icon("flash-outline"), "What you recalled", el("span", { class: "badge" }, `${words(recall)} words`)),
          el("div", { class: "prose" }, recall || "(you didn't write anything)"),
          el("h4", { class: "col-head mt-4" }, icon("bookmark-outline"), "Marked as missed"), missedList)));
    return { el: root, destroy: () => store.remove(blurtKey(deck)) };
  }

  // ===========================================================================
  // Fill in the blanks: run + create
  // ===========================================================================
  function clozeRun(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack" });
    let queue = shuffle(deck.cloze.filter((c) => /\{\{[^{}]+\}\}/.test(c.text)));
    const total = queue.length;
    let done = 0, right = 0, blanks = 0;
    let checked = false;
    let inputs = [];

    function draw() {
      root.innerHTML = "";
      inputs = [];
      checked = false;
      if (!total) {
        PS.add(root, el("div", { class: "panel empty" }, icon("create-outline"), el("h3", null, "No passages yet"), el("p", null, "This deck has no fill-in-the-blank passages yet."), nextBtn(ctx)));
        return;
      }
      const c = queue.shift();
      if (!c) {
        PS.add(root, doneCard(`${right} / ${blanks} blanks correct`, `You worked through ${plural(done, "passage")}.`, [
          el("button", { type: "button", class: "ui-btn", onclick: () => { queue = shuffle(deck.cloze.slice()); done = right = blanks = 0; draw(); } }, icon("refresh"), "Go again"),
          nextBtn(ctx),
        ]));
        return;
      }
      const passage = el("div", { class: "cloze-run" });
      parseCloze(c.text).forEach((p) => {
        if (!p.blank) return passage.appendChild(document.createTextNode(p.text));
        const inp = el("input", { class: "cloze-input", "aria-label": "Blank", autocomplete: "off", spellcheck: "false", style: { width: Math.min(28, Math.max(5, p.blank.length + 2)) + "ch" } });
        inp.dataset.answer = p.blank;
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            const i = inputs.indexOf(inp);
            if (!checked && i < inputs.length - 1 && !e.shiftKey) inputs[i + 1].focus();
            else checked ? next() : check();
          }
        });
        inputs.push(inp);
        passage.appendChild(inp);
      });
      const fb = el("div", { class: "cloze-fb" });
      const checkBtn = el("button", { type: "button", class: "ui-btn primary", onclick: () => (checked ? next() : check()) }, "Check", el("span", { class: "kbd" }, "Enter"));
      PS.add(root, el("div", { class: "panel pad cloze-card" },
        el("div", { class: "fc-meta" }, el("span", null, `Passage ${done + 1} of ${total}`), el("span", null, "·", ` ${right}/${blanks} blanks`)),
        passage, fb,
        el("div", { class: "row mt-4" }, el("button", { type: "button", class: "ui-btn ghost", onclick: revealAll }, "Reveal"), el("div", { class: "grow" }), checkBtn)));
      setTimeout(() => inputs[0] && inputs[0].focus(), 30);

      function check() {
        let ok = 0;
        inputs.forEach((inp) => {
          const g = fuzzyGrade(inp.value, inp.dataset.answer);
          inp.classList.toggle("is-ok", g.correct);
          inp.classList.toggle("is-bad", !g.correct);
          inp.readOnly = true;
          if (g.correct) ok++;
          else inp.title = "Answer: " + inp.dataset.answer;
          ctx.tally(g.correct);
        });
        right += ok;
        blanks += inputs.length;
        done++;
        checked = true;
        const wrong = inputs.filter((i) => i.classList.contains("is-bad"));
        PS.fill(fb, wrong.length
          ? el("div", { class: "callout warn" }, icon("bulb-outline"), el("div", null, "Answers: ", wrong.map((w, i) => el("strong", null, (i ? ", " : "") + w.dataset.answer))))
          : el("div", { class: "callout ok" }, icon("checkmark-circle"), el("div", null, "All correct.")));
        PS.fill(checkBtn, document.createTextNode(queue.length ? "Next passage" : "See results"), el("span", { class: "kbd" }, "Enter"));
        checkBtn.focus();
      }
      function revealAll() {
        if (checked) return;
        inputs.forEach((i) => { i.value = i.dataset.answer; });
        inputs.forEach((i) => { i.classList.add("is-revealed"); });
        blanks += inputs.length;
        inputs.forEach(() => ctx.tally(false));
        done++;
        checked = true;
        PS.fill(checkBtn, document.createTextNode(queue.length ? "Next passage" : "See results"));
      }
    }
    function next() { draw(); }
    draw();
    return {
      el: root,
      onKey(e, typing) {
        if (!typing && checked && e.key === "Enter") { e.preventDefault(); next(); return true; }
        return false;
      },
    };
  }

  function clozeCreate(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack lg" });
    const list = el("div", { class: "stack" });
    const save = () => ctx.saveDeck({ cloze: deck.cloze });

    function passageEditor(c) {
      const ta = growing(c.text, "Write a key sentence, then select words and press \"Make blank\"");
      const prev = el("div", { class: "cloze-preview" });
      const draw = () => {
        prev.innerHTML = "";
        parseCloze(c.text).forEach((p) => prev.appendChild(p.blank ? el("span", { class: "cloze-chip" }, p.blank) : document.createTextNode(p.text)));
      };
      ta.addEventListener("input", () => { c.text = ta.value; draw(); if (/\{\{[^{}]+\}\}/.test(c.text)) save(); });
      draw();
      return el("div", { class: "panel pad stack", style: { gap: "8px" } }, ta, prev,
        el("div", { class: "row" },
          el("button", { type: "button", class: "ui-btn sm soft", onclick: () => {
            const a = ta.selectionStart, b = ta.selectionEnd;
            const sel = ta.value.slice(a, b).trim();
            if (!sel || /[{}]/.test(sel)) { toast("Select a word or phrase first.", "warn"); ta.focus(); return; }
            ta.value = ta.value.slice(0, a) + "{{" + sel + "}}" + ta.value.slice(b);
            c.text = ta.value;
            autoGrow(ta);
            draw();
            save();
          } }, icon("remove-outline"), "Make blank"),
          el("button", { type: "button", class: "ui-btn sm ghost", onclick: (e) => {
            deck.cloze = deck.cloze.filter((x) => x !== c);
            save();
            e.currentTarget.closest(".panel").remove();
          } }, icon("trash-outline"), "Remove")));
    }

    function addPassage(text) {
      const c = { id: Math.random().toString(36).slice(2, 10), text };
      deck.cloze.unshift(c);
      ctx.stats.created.cloze++;
      list.prepend(passageEditor(c));
      list.querySelector("textarea").focus();
    }

    const notes = (deck.notes || "").trim();
    if (notes) {
      const src = el("textarea", { class: "textarea notes-area", rows: "10", readonly: true });
      src.value = notes;
      PS.add(root, el("div", { class: "panel pad stack" },
        el("div", { class: "row between" }, el("h3", { class: "section-title", style: { margin: 0 } }, icon("document-text-outline"), "Your notes"),
          el("button", { type: "button", class: "ui-btn sm primary", onclick: () => {
            const sel = src.value.slice(src.selectionStart, src.selectionEnd).trim();
            if (!sel) { toast("Select a sentence in your notes first.", "warn"); src.focus(); return; }
            addPassage(sel.slice(0, 3000));
          } }, icon("arrow-down"), "Use selected sentence")),
        el("p", { class: "hint" }, "Select an important sentence, add it, then blank out its key words."), src));
    }
    PS.add(root, el("div", { class: "row" }, el("button", { type: "button", class: "ui-btn", onclick: () => addPassage("") }, icon("add"), "Write a passage")), list);
    return { el: root };
  }

  // ===========================================================================
  // Feynman technique
  // ===========================================================================
  function feynman(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack lg" });
    const suggestions = conceptSuggestions(deck);
    let concept = suggestions[0] || "";
    let attempt = 0;
    const conceptInput = el("input", { class: "input", placeholder: "Concept to explain", maxlength: "200" });
    conceptInput.value = concept;
    conceptInput.addEventListener("input", () => (concept = conceptInput.value.trim()));
    const chips = el("div", { class: "chips" }, suggestions.slice(0, 8).map((s) => el("button", { type: "button", class: "chip" + (s === concept ? " on" : ""), onclick: (e) => {
      concept = s;
      conceptInput.value = s;
      chips.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", c === e.currentTarget));
      area.focus();
    } }, s)));
    const area = el("textarea", { class: "textarea blurt-area feynman-area", placeholder: "Explain it as if to a curious 12-year-old. Use plain words and an analogy, and say WHY, not just WHAT. Where you get stuck is exactly what to study next." });
    const count = el("span", { class: "badge brand" }, "0 words");
    area.addEventListener("input", () => (count.textContent = `${words(area.value)} words`));
    const out = el("div");

    const getFeedback = el("button", { type: "button", class: "ui-btn ai lg", onclick: async (e) => {
      if (!concept) { toast("Pick a concept to explain.", "warn"); conceptInput.focus(); return; }
      if (words(area.value) < 15) { toast("Write a few more sentences first.", "warn"); area.focus(); return; }
      const b = e.currentTarget;
      b.classList.add("is-loading");
      PS.fill(out, el("div", { class: "panel pad row soft" }, el("span", { class: "spinner" }), "Reading your explanation…"));
      try {
        const res = await ctx.ai("feynman", { concept, explanation: area.value, source: deck.notes || undefined });
        attempt++;
        const r = res.result;
        ctx.stats.feynman.push(r.score);
        ctx.changed();
        PS.fill(out, feedbackPanel(r));
        PS.fill(b, icon("sparkles"), "Get feedback on my revision");
      } catch (err) {
        PS.fill(out, aiError(err));
      } finally {
        b.classList.remove("is-loading");
      }
    } }, icon("sparkles"), "Get feedback");

    function feedbackPanel(r) {
      const addCards = r.review_cards.length ? el("button", { type: "button", class: "ui-btn sm primary", onclick: async (ev) => {
        const b = ev.currentTarget;
        b.classList.add("is-loading");
        try {
          await ctx.addCards("flash", r.review_cards);
          b.replaceWith(el("span", { class: "badge ok" }, icon("checkmark"), `${r.review_cards.length} cards added`));
        } catch (err) {
          toast(err.message, "error");
          b.classList.remove("is-loading");
        }
      } }, icon("add"), `Add ${plural(r.review_cards.length, "review card")}`) : null;
      const sect = (title, cls, ic, items) => items.length ? el("div", null, el("h4", { class: cls }, icon(ic), " " + title), el("ul", { class: "bullets small" }, items.map((x) => el("li", null, x)))) : null;
      return el("div", { class: "panel pad ai-result" },
        el("div", { class: "row", style: { gap: "18px", alignItems: "center" } }, scoreRing(r.score),
          el("div", { class: "grow" }, el("span", { class: "eyebrow" }, `Attempt ${attempt}`), el("h3", null, r.verdict))),
        el("div", { class: "grid cols-2 mt-4" },
          sect("What worked", "ok-text", "checkmark-circle", r.strengths),
          sect("Gaps to fill", "bad-text", "alert-circle", r.gaps)),
        r.misconceptions.length ? el("div", { class: "mt-3" }, el("h4", { class: "warn-text" }, icon("warning"), " Not quite right"),
          r.misconceptions.map((m) => el("div", { class: "misconception" }, el("s", null, m.claim), el("span", null, "→ ", m.correction)))) : null,
        r.jargon.length ? el("p", { class: "small mt-3" }, el("strong", null, "Unexplained jargon: "), r.jargon.join(", ")) : null,
        r.follow_up_question ? studentDialog(r.follow_up_question) : null,
        el("details", { class: "model-answer mt-3" }, el("summary", null, "See a simple model explanation"), el("p", null, r.simpler_explanation)),
        el("div", { class: "row mt-4" },
          el("button", { type: "button", class: "ui-btn", onclick: () => { area.focus(); area.scrollIntoView({ behavior: "smooth", block: "center" }); } }, icon("create-outline"), "Revise my explanation"),
          addCards));
    }

    /**
     * The AI plays a curious student who asks follow-up questions. Teaching
     * that involves interaction produces more learning than one-way
     * explaining (Kobayashi, 2019).
     */
    function studentDialog(firstQuestion) {
      const history = [];
      // Talk it through: the student speaks its questions and you answer out loud (voice in + out).
      const talk = el("input", { type: "checkbox" });
      talk.checked = !!store.get("ps_feynman_talk", false);
      talk.addEventListener("change", () => { store.set("ps_feynman_talk", talk.checked); if (!talk.checked) PS.voice.stop(); });
      const box = el("div", { class: "student-dialog mt-4" },
        el("div", { class: "dialog-head" }, icon("happy-outline"), el("strong", null, "Your student has questions"),
          el("span", { class: "soft small grow" }, "Answering them is where the deepest learning happens."),
          PS.voice.canListen() ? el("label", { class: "switch small", title: "Your student reads its questions aloud and the mic opens for your answer" }, talk, el("span", { class: "track" }), "Talk it through") : null));
      const thread = el("div", { class: "dialog-thread" });
      box.appendChild(thread);

      function ask(question) {
        PS.add(thread, el("div", { class: "bubble student" }, el("span", { class: "who" }, "Student"), question, PS.readButton(question, { label: "Hear the question" })));
        const answer = el("textarea", { class: "textarea auto", rows: "2", placeholder: "Explain it to them…" });
        answer.addEventListener("input", () => autoGrow(answer));
        const send = el("button", { type: "button", class: "ui-btn primary sm" }, icon("send-outline"), "Answer");
        const mic = PS.dictateButton(answer);
        const form = el("div", { class: "bubble-form" }, answer, el("div", { class: "row between" }, mic || el("span"), send));
        PS.add(thread, form);
        if (talk.checked) {
          PS.voice.speak(question).then(() => { if (talk.checked && mic && form.isConnected && !answer.value.trim()) mic.click(); });
        } else {
          setTimeout(() => answer.focus({ preventScroll: true }), 30);
        }
        const submit = async () => {
          if (answer.value.trim().length < 3) { toast("Type an answer first.", "warn"); return; }
          history.push({ q: question, a: answer.value.trim() });
          form.replaceWith(el("div", { class: "bubble you" }, el("span", { class: "who" }, "You"), answer.value.trim()));
          const thinking = el("div", { class: "row soft small" }, el("span", { class: "spinner" }), "Thinking about your answer…");
          PS.add(thread, thinking);
          try {
            const res = await ctx.ai("feynman_followup", { concept, explanation: area.value, history, source: deck.notes || undefined });
            const r = res.result;
            thinking.replaceWith(el("div", { class: "bubble verdict " + (r.correct ? "ok" : "bad") }, icon(r.correct ? "checkmark-circle" : "alert-circle"), r.assessment));
            if (talk.checked && (r.done || !r.next_question || history.length >= 5)) PS.voice.speak(r.assessment);
            if (!r.done && r.next_question && history.length < 5) {
              ask(r.next_question);
            } else {
              PS.add(thread, el("div", { class: "bubble verdict ok" }, icon("ribbon-outline"),
                history.length >= 5 ? "Great stamina. That's plenty for one concept: pick another or move on." : "Your student is satisfied: you've explained it well."));
            }
          } catch (err) {
            thinking.replaceWith(aiError(err));
          }
        };
        send.addEventListener("click", async () => {
          // Still recording? Stop, let the transcript land, then send.
          if (mic && mic.classList.contains("listening")) {
            mic.click();
            for (let i = 0; i < 150 && (mic.classList.contains("listening") || mic.classList.contains("busy")); i++) await new Promise((r) => setTimeout(r, 100));
          }
          submit();
        });
        answer.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
        });
      }
      ask(firstQuestion);
      return box;
    }

    const selfCheck = !ctx.aiOn ? el("div", { class: "panel pad stack" },
      el("h4", null, "Check yourself"),
      ...["I used no jargon (or explained every term)", "I gave an example or analogy", "I explained why, not just what", "I didn't get stuck or hand-wave anywhere"].map((t) => el("label", { class: "pick-row" }, el("input", { type: "checkbox" }), el("span", null, t))),
      el("p", { class: "hint" }, "Anything unchecked is what to study next. Add it as a card:"), quickAddCard(ctx)) : null;

    PS.add(root, 
      el("div", { class: "panel pad stack" },
        el("div", { class: "field" }, el("span", { class: "label" }, "Concept"), suggestions.length ? chips : null, conceptInput),
        el("div", { class: "row between" }, el("span", { class: "label" }, "Your explanation"), el("div", { class: "row" }, PS.dictateButton(area), count)), area,
        ctx.aiOn ? el("div", { class: "row end" }, getFeedback) : null),
      out, selfCheck);
    setTimeout(() => area.focus(), 40);
    return { el: root };
  }

  function conceptSuggestions(deck) {
    const out = [];
    const mm = deck.mindmap;
    if (mm && mm.tree && mm.tree.children) mm.tree.children.forEach((c) => out.push(c.label));
    if (mm && mm.nodes) {
      const root = mm.nodes.find((n) => n.root);
      (mm.connections || []).filter((c) => root && String(c.from) === String(root.id)).forEach((c) => {
        const n = mm.nodes.find((x) => String(x.id) === String(c.to));
        n && out.push(n.text);
      });
    }
    deck.cards.forEach((c) => {
      const m = c.front.match(/^(what|who) (?:is|are|was|were) (?:a |an |the )?(.{3,50}?)\??$/i);
      if (m && (m[1].toLowerCase() === "what" || /^\p{Lu}/u.test(m[2]))) out.push(m[2].replace(/^./, (x) => x.toUpperCase()));
    });
    if (deck.title && deck.title !== "Quick session" && !deck.title.startsWith("Spaced review")) out.push(deck.title);
    return [...new Set(out.map((s) => s.trim()).filter((s) => s && s.length < 80))];
  }

  // ===========================================================================
  // Break
  // ===========================================================================
  function breakTask(ctx) {
    // Planned breaks reduce fatigue (Biwer et al., 2023); movement and screen-free rest help most.
    const tips = [
      "Stand up and stretch your back and shoulders.",
      "Look out of a window or at something far away. Give your eyes a rest from the screen.",
      "Drink a glass of water.",
      "Walk around the room or up and down some stairs.",
      "Try a few minutes without your phone. Let your mind wander instead of scrolling.",
      "Close your eyes and breathe slowly with the circle.",
    ];
    const tip = el("p", { class: "break-tip" }, tips[Math.floor(Math.random() * tips.length)]);
    const phase = el("span", { class: "breath-label" }, "Breathe in");
    let t = 0;
    const iv = setInterval(() => {
      t++;
      phase.textContent = t % 2 ? "Breathe out" : "Breathe in";
    }, 4000);
    const root = el("div", { class: "break-wrap" },
      el("div", { class: "breath" }, el("div", { class: "breath-circle" }), phase),
      el("h2", null, "Time for a break"), tip,
      el("button", { type: "button", class: "ui-btn", onclick: () => ctx.next() }, icon("play-skip-forward"), "I'm ready: skip break"));
    return { el: root, destroy: () => clearInterval(iv) };
  }

  PS.Workspaces = { flashReview, flashCreate, quizRun, pretest, quizCreate, mindRecall, mindBuild, mindFree, blurtRecall, blurtCompare, clozeRun, clozeCreate, feynman, break: breakTask };
  // Shared building blocks for the workspaces in session-tools.js.
  PS.WsKit = { growing, autoGrow, sizeClass, doneCard, nextBtn, aiError, scoreRing, quickAddCard, notesPeek, conceptSuggestions, ideaUnits, tokens, isKey, wordIn, words, isDue, CONFIDENCE };
})();
