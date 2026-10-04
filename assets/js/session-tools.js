/**
 * Research-based study tools for the session runner (adds to PS.Workspaces).
 * See includes/science.php for the evidence behind each one.
 *
 *   warmup      brain dump at the start: recall what you studied before (daily review)
 *   exitTicket  the main points from memory + what's still fuzzy (becomes next session's goal)
 *   elaborate   Why & How: explain why a fact is true / how two facts connect / give an example
 *   contrast    Tell Them Apart: sort examples between look-alike concepts (case comparison)
 *   spotError   find and fix planted mistakes (erroneous examples; for review, not first learning)
 *   sketch      draw a diagram from memory on a canvas, then compare with the source
 *   worked      worked example → faded example → practice problem (AI)
 *   mockExam    timed mixed test, no feedback until you submit, then review + retry
 *
 * Every tool except Worked Examples works without AI (offline variants use the deck's cards).
 */
(function () {
  "use strict";
  const PS = window.PS;
  const { el, icon, toast, modal, plural, shuffle, fuzzyGrade, fmtClock } = PS;
  const K = PS.WsKit;

  // ===========================================================================
  // Shared helpers
  // ===========================================================================
  function mapLabels(mm) {
    if (!mm) return [];
    if (mm.tree) {
      const out = [];
      const walk = (n, depth) => {
        if (depth > 0 && n.label) out.push(n.label);
        (n.children || []).forEach((c) => walk(c, depth + 1));
      };
      walk(mm.tree, 0);
      return out;
    }
    return (mm.nodes || []).filter((n) => !n.root && n.text).map((n) => n.text);
  }

  /**
   * The deck's key ideas as short terms: short card answers, the X in
   * "What is X?", cloze blanks and mind-map labels. Cards you've struggled
   * with come first.
   */
  function keyTerms(deck, limit = 30) {
    const out = [];
    const seen = new Set();
    const push = (term, cue, answer, weight) => {
      term = String(term || "").trim().replace(/[.?!:;,]+$/, "");
      const key = PS.normalizeAnswer(term);
      if (!key || key.length < 3 || term.length > 60 || seen.has(key) || !K.tokens(term).some(K.isKey)) return;
      seen.add(key);
      out.push({ term, cue: cue || "", answer: answer || "", weight });
    };
    [...deck.cards, ...deck.quiz].forEach((c) => {
      const w = 1 + (c.lapses || 0) + (c.state !== "new" ? 0.5 : 0);
      // "What is X?" → X is a term. "Who was X?" only when X is a name, not "the king of France in 1789".
      const m = c.front.match(/^(what|who) (?:is|are|was|were) (?:a |an |the )?(.{3,50}?)\??$/i);
      if (m && (m[1].toLowerCase() === "what" || /^\p{Lu}/u.test(m[2]))) push(m[2], c.front, c.back, w + 1);
      if (K.words(c.back) <= 5) push(c.back, c.front, c.back, w);
    });
    (deck.cloze || []).forEach((c) => PS.parseCloze(c.text).forEach((p) => p.blank && push(p.blank, c.text.replace(/\{\{([^{}]+)\}\}/g, "___"), p.blank, 1)));
    mapLabels(deck.mindmap).forEach((l) => push(l, "From your mind map", "", 0.5));
    return out.sort((a, b) => b.weight - a.weight).slice(0, limit);
  }

  /** A term counts as recalled when most of its key words appear in the text. */
  function termHit(term, have) {
    const keys = K.tokens(term).filter(K.isKey);
    if (!keys.length) return false;
    return keys.filter((w) => K.wordIn(w, have)).length / keys.length >= 0.6;
  }

  /** Word-overlap similarity between two cards (for look-alikes and connections). */
  function keySet(c) {
    return new Set(K.tokens(c.front + " " + c.back).filter(K.isKey));
  }
  function similarity(a, b) {
    const A = keySet(a), B = keySet(b);
    if (!A.size || !B.size) return 0;
    let n = 0;
    A.forEach((w) => B.has(w) && n++);
    return n / (A.size + B.size - n);
  }
  function mostSimilar(card, pool, k) {
    return pool.filter((c) => c !== card && c.back !== card.back)
      .map((c) => ({ c, s: similarity(card, c) + Math.random() * 0.01 }))
      .sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.c);
  }

  const short = (s, n = 60) => (String(s).length > n ? String(s).slice(0, n - 1).trim() + "…" : String(s));

  function loading(text) {
    return el("div", { class: "panel pad row soft" }, el("span", { class: "spinner" }), text);
  }

  function factBox(card, label) {
    return el("div", { class: "fact-box" },
      label ? el("span", { class: "fact-label" }, label) : null,
      el("div", { class: "fact-q" }, card.front),
      el("div", { class: "fact-a" }, card.back),
      card.deck_title ? el("span", { class: "badge" }, card.deck_title) : null);
  }

  /** Save one flashcard from a tool's result (button replaces itself with a badge). */
  function saveCardBtn(ctx, getItem, label = "Save as a card") {
    return el("button", { type: "button", class: "ui-btn sm", onclick: async (e) => {
      const b = e.currentTarget;
      const item = getItem();
      if (!item || !item.front || !item.back) return;
      b.classList.add("is-loading");
      try {
        await ctx.addCards("flash", [item]);
        b.replaceWith(el("span", { class: "badge ok" }, icon("checkmark"), "Card added"));
      } catch (err) {
        toast(err.message, "error");
        b.classList.remove("is-loading");
      }
    } }, icon("add"), label);
  }

  function topicPicker(deck, placeholder) {
    const suggestions = K.conceptSuggestions(deck);
    const input = el("input", { class: "input", placeholder, maxlength: "200" });
    const chips = el("div", { class: "chips" }, suggestions.slice(0, 8).map((s) => el("button", { type: "button", class: "chip", onclick: (e) => {
      input.value = s;
      chips.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", c === e.currentTarget));
    } }, s)));
    return { input, chips: suggestions.length ? chips : null, suggestions };
  }

  // ===========================================================================
  // Warm-up: brain dump of what you remember from before
  // ===========================================================================
  function warmup(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack lg" });
    const terms = keyTerms(deck);
    const topic = deck.mixed ? "these decks" : deck.title === "Quick session" ? "this topic" : deck.title;
    const area = el("textarea", { class: "textarea dump-area", spellcheck: "false",
      placeholder: `Everything you remember about ${topic}: terms, facts, how things connect. Fragments and bullet points are fine.` });
    const count = el("span", { class: "badge brand" }, "0 words");
    area.addEventListener("input", () => (count.textContent = `${K.words(area.value)} words`));
    const out = el("div");
    let done = false;

    function check(force) {
      if (done) return;
      if (!force && K.words(area.value) < 3) {
        toast("Write anything you remember first. Even fragments count.", "warn");
        area.focus();
        return;
      }
      done = true;
      area.readOnly = true;
      checkRow.remove();
      const have = new Set(K.tokens(area.value));
      const hit = terms.filter((t) => termHit(t.term, have));
      const miss = terms.filter((t) => !hit.includes(t));
      ctx.stats.warmup = { words: K.words(area.value), hit: hit.length, total: terms.length };
      ctx.changed();
      if (!terms.length) {
        PS.fill(out, el("div", { class: "callout ok" }, icon("checkmark-circle"), el("div", null, "Warmed up. Keep what you wrote in mind as you study.")), el("div", { class: "row end mt-3" }, K.nextBtn(ctx, "Start studying")));
        return;
      }
      const pct = Math.round((hit.length / terms.length) * 100);
      PS.fill(out, el("div", { class: "panel pad stack" },
        el("div", { class: "row between" }, el("strong", null, `You brought back ${hit.length} of ${terms.length} key ideas`), el("span", { class: "badge " + (pct >= 60 ? "ok" : pct >= 30 ? "warn" : "") }, pct + "%")),
        el("div", { class: "bar" }, el("span", { style: { width: pct + "%" } })),
        el("div", { class: "term-chips" },
          hit.map((t) => el("span", { class: "term-chip hit" }, icon("checkmark"), t.term)),
          miss.map((t) => el("span", { class: "term-chip miss", title: t.cue }, t.term))),
        miss.length ? el("details", { class: "small" }, el("summary", null, `What the ${plural(miss.length, "missed idea")} mean`),
          el("ul", { class: "bullets" }, miss.slice(0, 15).map((t) => el("li", null, t.cue && t.cue !== t.term ? `${t.cue} → ${t.answer || t.term}` : t.term)))) : null,
        el("p", { class: "hint" }, miss.length ? "The grey ones are what to focus on today; they come up in the next tasks." : "You remembered everything on the list. Nice."),
        el("div", { class: "row end" }, K.nextBtn(ctx, "Start studying"))));
    }

    const checkRow = el("div", { class: "row between" }, el("div", { class: "row" }, count, PS.dictateButton(area)), el("div", { class: "row" },
      el("button", { type: "button", class: "ui-btn ghost sm", onclick: () => check(true) }, "Nothing comes to mind"),
      el("button", { type: "button", class: "ui-btn primary", onclick: () => check(false) }, icon("checkmark-done-outline"), "Check what I remembered")));
    PS.add(root,
      el("div", { class: "callout" }, icon("sunny-outline"), el("div", null, el("strong", null, "Two minutes, no peeking. "),
        "Recalling what you studied before refreshes it, and shows what to focus on today.")),
      area, checkRow, out);
    setTimeout(() => area.focus(), 40);
    return { el: root, onTimeUp: () => check(true) };
  }

  // ===========================================================================
  // Exit ticket: main points from memory + what's still fuzzy
  // ===========================================================================
  function exitTicket(ctx) {
    const root = el("div", { class: "stack lg" });
    const ph = ["The most important idea from this session", "Another key point", "One more (optional)"];
    const lines = ph.map((p) => el("input", { class: "input", placeholder: p, maxlength: "280" }));
    const fuzzy = el("input", { class: "input", placeholder: "e.g. The difference between mitosis and meiosis", maxlength: "280" });
    let saved = false;
    const form = el("div", { class: "panel pad stack" },
      el("div", null, el("span", { class: "label" }, "From memory: what did you learn today?"), el("p", { class: "hint" }, "No scrolling back. Pulling the main ideas out one last time is what makes them stick.")),
      ...lines.map((l, i) => el("div", { class: "exit-line" }, el("span", { class: "exit-num" }, String(i + 1)), l)),
      el("div", { class: "field mt-2" }, el("label", null, icon("help-circle-outline"), " What's still fuzzy?"), fuzzy,
        el("span", { class: "hint" }, "Naming it now means you can start there next time.")),
      el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn primary", onclick: () => save(false) }, icon("checkmark"), "Save exit ticket")));
    lines.concat(fuzzy).forEach((inp, i, all) => inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        if (i < all.length - 1) all[i + 1].focus();
        else save(false);
      }
    }));

    function save(auto) {
      if (saved) return;
      const learned = lines.map((l) => l.value.trim()).filter(Boolean);
      if (!learned.length && !fuzzy.value.trim()) {
        if (!auto) { toast("Write at least one thing you learned.", "warn"); lines[0].focus(); }
        return;
      }
      saved = true;
      const terms = keyTerms(ctx.deck);
      const have = new Set(K.tokens(learned.join(" ")));
      ctx.stats.exit = { learned, fuzzy: fuzzy.value.trim(), hit: terms.filter((t) => termHit(t.term, have)).length, total: terms.length };
      ctx.changed();
      const f = fuzzy.value.trim();
      form.replaceWith(el("div", { class: "panel pad stack" },
        el("div", { class: "row" }, icon("checkmark-circle", "ok-text"), el("strong", null, "Exit ticket saved")),
        el("ul", { class: "bullets" }, learned.map((l) => el("li", null, l))),
        f ? el("div", { class: "callout" }, icon("flag-outline"), el("div", null, el("strong", null, "Still fuzzy: "), f,
          el("div", { class: "small soft" }, ctx.loggedIn ? "Next time you study this, it's suggested as your goal." : "Start your next session there."))) : null,
        f && ctx.loggedIn ? K.quickAddCard(ctx, () => toast("Card added. It'll come up in your reviews.", "success"), { front: f }) : null,
        el("div", { class: "row end" }, K.nextBtn(ctx, "Finish session"))));
    }

    PS.add(root, form);
    setTimeout(() => lines[0].focus(), 40);
    return { el: root, onTimeUp: () => save(true) };
  }

  // ===========================================================================
  // Why & How (elaborative interrogation, connections, examples)
  // ===========================================================================
  function elaborate(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack lg elab-wrap" });
    const pool = deck.cards.filter((c) => c.front && c.back);
    // Elaboration helps most once you know a little: studied cards first.
    let queue = [...shuffle(pool.filter((c) => c.state !== "new")), ...shuffle(pool.filter((c) => c.state === "new"))];
    // Without AI there's no expert example to compare against (self-made examples
    // are judged too optimistically), so "example" prompts need AI.
    const TYPES = ctx.aiOn ? ["why", "connect", "example", "why", "connect"] : ["why", "connect"];
    const tally = (ctx.stats.elaborate = ctx.stats.elaborate || { n: 0, solid: 0, partial: 0, off: 0 });
    let turn = 0;

    if (!pool.length) {
      PS.add(root, el("div", { class: "panel empty" }, icon("bulb-outline"), el("h3", null, "No cards to elaborate on"),
        el("p", null, "Why & How works with your flashcards. Add a few and they'll show up here.")), K.quickAddCard(ctx, (cards) => { pool.push(...cards); queue.push(...cards); draw(); }), el("div", { class: "row end" }, K.nextBtn(ctx)));
      return { el: root };
    }

    function draw() {
      root.innerHTML = "";
      const card = queue.shift();
      if (!card) return results();
      let type = TYPES[turn++ % TYPES.length];
      const rel = type === "connect" ? mostSimilar(card, pool, 1)[0] : null;
      if (type === "connect" && !rel) type = "why";
      const prompt = {
        why: /^how\b/i.test(card.front) ? "Explain how this works, in your own words. Why does it happen this way?" : "Why is this true? Explain the reason behind it, in your own words.",
        connect: "How is this connected to the idea below? Similar, different, cause and effect, part of the same process…?",
        example: "Give your own example of this: a real case or situation that isn't in your notes.",
      }[type];
      const label = { why: "Why?", connect: "Connect", example: "Example" }[type];
      const area = K.growing("", type === "example" ? "For example…" : type === "connect" ? "They're connected because…" : "Because…", "elab-area");
      const fb = el("div");
      const checkBtn = el("button", { type: "button", class: "ui-btn " + (ctx.aiOn ? "ai" : "primary"), onclick: () => check() }, icon(ctx.aiOn ? "sparkles" : "eye-outline"), ctx.aiOn ? "Check my reasoning" : "Compare");
      area.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); check(); }
      });
      PS.add(root, el("div", { class: "fc-meta" }, el("span", { class: "badge brand" }, label), el("span", null, `${tally.n} explained`), el("span", { class: "grow" }),
        el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => draw() }, "Skip", icon("play-skip-forward-outline"))),
        el("div", { class: "panel pad stack" },
          factBox(card), rel ? factBox(rel, "Connect it to") : null,
          el("p", { class: "elab-prompt" }, icon("bulb-outline"), prompt),
          area,
          el("div", { class: "row between" }, el("div", { class: "row" }, PS.dictateButton(area), el("span", { class: "hint" }, el("span", { class: "kbd" }, "Ctrl"), " + ", el("span", { class: "kbd" }, "Enter"))), checkBtn)),
        fb);
      setTimeout(() => area.focus(), 30);

      let checked = false;
      async function check() {
        if (checked) return;
        const text = area.value.trim();
        if (K.words(text) < 4) { toast("Write a sentence or two first: that's where the learning happens.", "warn"); area.focus(); return; }
        if (!ctx.aiOn) return selfCheck(text);
        checkBtn.classList.add("is-loading");
        PS.fill(fb, loading("Reading your reasoning…"));
        try {
          const res = await ctx.ai("elaborate_check", { type, front: card.front, back: card.back, related_front: rel ? rel.front : "", related_back: rel ? rel.back : "", response: text });
          checked = true;
          area.readOnly = true;
          checkBtn.remove();
          const r = res.result;
          tally.n++;
          tally[r.verdict]++;
          ctx.tally(r.verdict === "solid");
          const tone = { solid: "ok", partial: "warn", off: "bad" }[r.verdict];
          const cardItem = () => ({
            front: type === "connect" ? `How are "${short(card.front, 50)}" and "${short(rel.front, 50)}" connected?` : type === "example" ? `Give an example of: ${short(card.front, 120)}` : `Why? ${card.front}`,
            back: r.model_answer,
          });
          PS.fill(fb, el("div", { class: `panel pad stack elab-fb ${tone}` },
            el("div", { class: "row" }, el("span", { class: "badge " + tone }, { solid: "Solid", partial: "Partly there", off: "Off track" }[r.verdict]), el("span", null, r.feedback)),
            r.model_answer ? el("div", { class: "model-box" }, el("span", { class: "fact-label" }, type === "example" ? "An expert example" : "A strong answer"), el("p", null, r.model_answer)) : null,
            el("div", { class: "row" }, r.verdict !== "solid" && r.model_answer ? saveCardBtn(ctx, cardItem, "Save as a card") : null, el("div", { class: "grow" }),
              el("button", { type: "button", class: "ui-btn primary", onclick: () => draw() }, "Next", icon("arrow-forward")))));
        } catch (err) {
          PS.fill(fb, K.aiError(err));
          checkBtn.classList.remove("is-loading");
        }
      }

      function selfCheck(text) {
        checked = true;
        area.readOnly = true;
        checkBtn.remove();
        const rate = (v) => {
          tally.n++;
          tally[v]++;
          ctx.tally(v === "solid");
          ctx.changed();
          draw();
        };
        PS.fill(fb, el("div", { class: "panel pad stack" },
          card.extra ? el("div", { class: "model-box" }, el("span", { class: "fact-label" }, "From your deck"), el("p", null, card.extra)) : null,
          el("p", { class: "small soft" }, "Check it against your notes if you're unsure. Could you explain it to a friend without hesitating?"),
          el("div", { class: "row" },
            saveCardBtn(ctx, () => ({ front: rel ? `How are "${short(card.front, 50)}" and "${short(rel.front, 50)}" connected?` : `Why? ${card.front}`, back: text }), "Save my explanation as a card"),
            el("div", { class: "grow" }),
            el("button", { type: "button", class: "ui-btn sm", onclick: () => rate("off") }, "Couldn't explain"),
            el("button", { type: "button", class: "ui-btn sm", onclick: () => rate("partial") }, "Shaky"),
            el("button", { type: "button", class: "ui-btn sm primary", onclick: () => rate("solid") }, "Solid"))));
      }
    }

    function results() {
      PS.add(root, K.doneCard(`${plural(tally.n, "idea")} explained`,
        tally.n ? `${tally.solid} solid · ${tally.partial} partly · ${tally.off} to revisit. The shaky ones are worth a card.` : "You skipped them all. That's fine; try again later.",
        [el("button", { type: "button", class: "ui-btn", onclick: () => { queue = shuffle(pool); draw(); } }, icon("refresh"), "More"), K.nextBtn(ctx)]));
    }

    draw();
    return { el: root };
  }

  // ===========================================================================
  // Tell Them Apart (case comparison / discriminative contrast)
  // ===========================================================================
  function contrast(ctx) {
    const root = el("div", { class: "stack lg" });
    const tally = (ctx.stats.contrast = ctx.stats.contrast || { n: 0, c: 0 });
    if (ctx.aiOn) aiIntro();
    else localRounds();

    function aiIntro(err) {
      root.innerHTML = "";
      const a = el("input", { class: "input", placeholder: "First idea (optional)", maxlength: "80" });
      const b = el("input", { class: "input", placeholder: "Second idea (optional)", maxlength: "80" });
      const go = el("button", { type: "button", class: "ui-btn ai", onclick: async () => {
        const concepts = [a.value.trim(), b.value.trim()].filter(Boolean);
        go.classList.add("is-loading");
        PS.fill(status, loading("Finding look-alike ideas and writing examples…"));
        try {
          const res = await ctx.ai("contrast", { concepts: concepts.length === 2 ? concepts : [] });
          board(res.result);
        } catch (e) {
          go.classList.remove("is-loading");
          PS.fill(status, K.aiError(e));
        }
      } }, icon("sparkles"), "Build the exercise");
      const status = el("div");
      PS.add(root, el("div", { class: "panel pad stack" },
        el("p", null, el("strong", null, "Mixing up similar ideas costs marks. "), "PrepSession will pick ideas in your material that are easy to confuse and give you examples to sort between them."),
        el("div", { class: "grid cols-2" }, a, b),
        el("p", { class: "hint" }, "Leave these empty to let the AI choose, or name two ideas you keep mixing up."),
        el("div", { class: "row end" }, go)), status);
      if (err) PS.fill(status, K.aiError(err));
    }

    function board(data) {
      root.innerHTML = "";
      const names = data.concepts;
      const hasBoth = names.length === 2 && data.statements.some((s) => s.concept === -1);
      const cols = names.map((n, i) => ({ key: i, name: n }));
      if (hasBoth) cols.push({ key: -1, name: "Both" });
      const items = shuffle(data.statements);
      let i = 0, right = 0, answered = false;
      const stage = el("div", { class: "sort-stage" });
      const lanes = el("div", { class: "sort-lanes", style: { "--cols": String(cols.length) } }, cols.map((c) => el("div", { class: "sort-lane lane-" + (c.key < 0 ? "both" : c.key) }, el("h4", null, c.name), el("ul"))));
      const btns = [];

      function show() {
        answered = false;
        const s = items[i];
        if (!s) return finish();
        btns.length = 0;
        PS.fill(stage,
          el("div", { class: "fc-meta" }, el("span", null, `Example ${i + 1} of ${items.length}`), el("span", null, "·", ` ${right} right`)),
          el("div", { class: "sort-card" }, s.text),
          el("div", { class: "sort-btns" }, cols.map((c, j) => {
            const b = el("button", { type: "button", class: "sort-btn lane-" + (c.key < 0 ? "both" : c.key), onclick: () => choose(c.key, b) }, el("span", { class: "kbd" }, String(j + 1)), c.name);
            btns.push(b);
            return b;
          })),
          el("div", { class: "sort-fb" }));
      }

      function choose(key, btn) {
        if (answered) return;
        answered = true;
        const s = items[i];
        const ok = key === s.concept;
        if (ok) right++;
        tally.n++;
        if (ok) tally.c++;
        ctx.tally(ok);
        btns.forEach((b) => (b.disabled = true));
        btn.classList.add(ok ? "correct" : "wrong");
        const correctIdx = cols.findIndex((c) => c.key === s.concept);
        if (!ok && btns[correctIdx]) btns[correctIdx].classList.add("correct");
        const lane = lanes.children[correctIdx];
        lane.querySelector("ul").appendChild(el("li", { class: ok ? "ok" : "bad" }, icon(ok ? "checkmark" : "close"), s.text));
        const nextB = el("button", { type: "button", class: "ui-btn primary sm", onclick: () => { i++; show(); } }, i + 1 < items.length ? "Next" : "See summary", el("span", { class: "kbd" }, "Enter"));
        PS.fill(stage.querySelector(".sort-fb"), el("div", { class: "quiz-feedback " + (ok ? "ok" : "bad") },
          el("div", { class: "fb-title" }, icon(ok ? "checkmark-circle" : "close-circle"), ok ? "Right" : `It's ${cols[correctIdx].name}`),
          s.why ? el("div", { class: "fb-exp" }, s.why) : null,
          el("div", { class: "row end" }, nextB)));
        nextB.focus({ preventScroll: true });
      }

      function finish() {
        const diffs = data.key_differences || [];
        PS.fill(stage, el("div", { class: "panel pad stack" },
          el("h3", null, `${right} of ${items.length} sorted correctly`),
          diffs.length ? el("div", null, el("span", { class: "label" }, "The differences that matter"), el("ul", { class: "bullets" }, diffs.map((d) => el("li", null, d)))) : null,
          el("div", { class: "row" },
            diffs.length ? saveCardBtn(ctx, () => ({ front: `${names.join(" vs ")}: what's the difference?`, back: diffs.join("\n") }), "Save the differences as a card") : null,
            el("div", { class: "grow" }),
            el("button", { type: "button", class: "ui-btn", onclick: () => aiIntro() }, icon("refresh"), "Another set"),
            K.nextBtn(ctx))));
      }

      board.onKey = (e) => {
        if (!answered && /^[1-4]$/.test(e.key) && btns[Number(e.key) - 1]) { e.preventDefault(); btns[Number(e.key) - 1].click(); return true; }
        if (answered && e.key === "Enter") { const n = stage.querySelector(".sort-fb .ui-btn.primary"); if (n) { e.preventDefault(); n.click(); return true; } }
        return false;
      };
      PS.add(root, el("div", { class: "row between" }, el("div", { class: "concept-pills" }, names.map((n, j) => el("span", { class: "concept-pill lane-" + j }, n))),
        el("span", { class: "hint" }, "Which one is it? Keys 1–" + cols.length)), stage, lanes);
      show();
    }

    /** Without AI: "which card is this?" with your most similar cards side by side. */
    function localRounds() {
      const pool = ctx.deck.cards.filter((c) => c.front && c.back);
      if (pool.length < 4) {
        PS.add(root, el("div", { class: "panel empty" }, icon("git-compare-outline"), el("h3", null, "Needs at least 4 flashcards"),
          el("p", null, "Tell Them Apart compares your most similar cards. Add a few more cards (or log in to let the AI build examples)."), K.nextBtn(ctx)));
        return;
      }
      const queue = shuffle(pool);
      let right = 0, done = 0, answered = false, btns = [];
      function show() {
        root.innerHTML = "";
        answered = false;
        const target = queue.shift();
        if (!target) {
          PS.add(root, K.doneCard(`${right} of ${done} told apart`, "Look-alike cards are where mix-ups happen. Any you missed come up in your reviews too.", [K.nextBtn(ctx)]));
          return;
        }
        const options = shuffle([target, ...mostSimilar(target, pool, 2)]);
        btns = options.map((o, j) => el("button", { type: "button", class: "choice-btn", onclick: (e) => choose(o, e.currentTarget) }, el("span", { class: "kbd" }, String(j + 1)), el("span", null, o.front)));
        const fb = el("div");
        PS.add(root, el("div", { class: "panel quiz-card" },
          el("div", { class: "fc-meta" }, el("span", null, `${done} done · ${right} right`), el("span", { class: "grow" }), el("span", { class: "badge" }, "Look-alikes")),
          el("p", { class: "small soft" }, "Which question does this answer belong to?"),
          el("div", { class: "quiz-question " + K.sizeClass(target.back) }, target.back),
          el("div", { class: "quiz-body" }, btns), fb));
        function choose(o, btn) {
          if (answered) return;
          answered = true;
          done++;
          const ok = o === target;
          if (ok) right++;
          tally.n++;
          if (ok) tally.c++;
          ctx.tally(ok);
          btns.forEach((b) => (b.disabled = true));
          btn.classList.add(ok ? "correct" : "wrong");
          if (!ok) btns[options.indexOf(target)].classList.add("correct");
          PS.fill(fb, el("div", { class: "quiz-feedback " + (ok ? "ok" : "bad") },
            el("div", { class: "fb-title" }, icon(ok ? "checkmark-circle" : "close-circle"), ok ? "Right" : "Not that one: compare them"),
            !ok ? el("div", { class: "compare-pair" }, factBox(o, "You picked"), factBox(target, "The match")) : null,
            el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn primary sm", onclick: show }, "Next", el("span", { class: "kbd" }, "Enter")))));
          fb.querySelector(".ui-btn.primary").focus({ preventScroll: true });
        }
      }
      localRounds.onKey = (e) => {
        if (!answered && /^[1-3]$/.test(e.key) && btns[Number(e.key) - 1]) { e.preventDefault(); btns[Number(e.key) - 1].click(); return true; }
        return false;
      };
      show();
    }

    return {
      el: root,
      onKey(e, typing) {
        if (typing) return false;
        const fn = board.onKey || localRounds.onKey;
        return fn ? fn(e) : false;
      },
      destroy() { board.onKey = null; localRounds.onKey = null; },
    };
  }

  // ===========================================================================
  // Spot the Error (erroneous examples)
  // ===========================================================================
  function spotError(ctx) {
    const root = el("div", { class: "stack lg" });
    const tally = (ctx.stats.spoterror = ctx.stats.spoterror || { found: 0, total: 0, false: 0 });
    let keyHandler = null;
    if (ctx.aiOn) loadAi();
    else localStatements();

    async function loadAi() {
      PS.fill(root, loading("Writing explanations with a few mistakes hidden in them…"));
      try {
        const res = await ctx.ai("spot_error", { count: 3 });
        passages(res.result.passages);
      } catch (err) {
        PS.fill(root, K.aiError(err), el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn", onclick: loadAi }, icon("refresh"), "Try again"), K.nextBtn(ctx)));
      }
    }

    function passages(list) {
      let p = 0;
      function show() {
        root.innerHTML = "";
        const ps = list[p];
        if (!ps) {
          PS.add(root, K.doneCard(`You found ${tally.found} of ${tally.total} errors`,
            (tally.false ? `${plural(tally.false, "correct sentence")} flagged by mistake. ` : "") + "Checking every claim like this pays off most on later tests.",
            [el("button", { type: "button", class: "ui-btn", onclick: loadAi }, icon("refresh"), "More passages"), K.nextBtn(ctx)]));
          return;
        }
        const flagged = new Set();
        const fixes = new Map();
        const fixBox = el("div", { class: "fix-list" });
        const sentenceEls = ps.sentences.map((s, idx) => el("button", { type: "button", class: "err-sentence", onclick: () => toggle(idx) }, s.text));
        const counter = el("span", { class: "badge" }, "0 flagged");
        const checkBtn = el("button", { type: "button", class: "ui-btn primary", onclick: check }, "Check", el("span", { class: "kbd" }, "Enter"));
        function toggle(idx) {
          if (checked) return;
          flagged.has(idx) ? flagged.delete(idx) : flagged.add(idx);
          sentenceEls[idx].classList.toggle("flagged", flagged.has(idx));
          counter.textContent = `${flagged.size} flagged`;
          drawFixes();
        }
        function drawFixes() {
          PS.fill(fixBox, ...[...flagged].sort((a, b) => a - b).map((idx) => {
            const inp = el("input", { class: "input", placeholder: "What should it say? (optional)", maxlength: "300" });
            inp.value = fixes.get(idx) || "";
            inp.addEventListener("input", () => fixes.set(idx, inp.value));
            return el("div", { class: "fix-row" }, el("span", { class: "fix-quote" }, short(ps.sentences[idx].text, 90)), inp);
          }));
        }
        let checked = false;
        function check() {
          if (checked) return;
          checked = true;
          checkBtn.remove();
          let found = 0, falseAlarm = 0;
          const wrongTotal = ps.sentences.filter((s) => s.wrong).length;
          const notes = [];
          ps.sentences.forEach((s, idx) => {
            const f = flagged.has(idx);
            const cls = s.wrong ? (f ? "found" : "missed") : f ? "false-alarm" : "";
            if (cls) sentenceEls[idx].classList.add(cls);
            sentenceEls[idx].disabled = true;
            if (s.wrong && f) found++;
            if (!s.wrong && f) falseAlarm++;
            if (s.wrong) {
              ctx.tally(f);
              notes.push(el("div", { class: "err-note " + (f ? "found" : "missed") },
                el("div", { class: "row" }, icon(f ? "checkmark-circle" : "alert-circle"), el("strong", null, f ? "You caught it" : "You missed this one")),
                el("s", null, s.text), el("span", null, "→ ", s.correction),
                s.why ? el("span", { class: "small soft" }, s.why) : null,
                fixes.get(idx) ? el("span", { class: "small" }, el("strong", null, "Your fix: "), fixes.get(idx)) : null));
            } else if (f) {
              notes.push(el("div", { class: "err-note false-alarm" }, el("div", { class: "row" }, icon("information-circle"), el("strong", null, "This one was actually right")), el("span", null, s.text)));
            }
          });
          tally.found += found;
          tally.total += wrongTotal;
          tally.false += falseAlarm;
          ctx.changed();
          fixBox.remove();
          PS.add(card, el("div", { class: "stack mt-3" }, ...notes,
            el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn primary", onclick: () => { p++; show(); } }, p + 1 < list.length ? "Next passage" : "See results", el("span", { class: "kbd" }, "Enter")))));
          card.querySelector(".row.end .ui-btn.primary").focus({ preventScroll: true });
        }
        const card = el("div", { class: "panel pad stack" },
          el("div", { class: "fc-meta" }, el("span", { class: "badge brand" }, `Passage ${p + 1} of ${list.length}`), ps.topic ? el("strong", null, ps.topic) : null, el("span", { class: "grow" }), counter),
          el("p", { class: "small soft" }, icon("search-outline"), " Tap every sentence you think is wrong. Some passages have one error, some have two."),
          el("div", { class: "err-passage" }, sentenceEls),
          fixBox,
          el("div", { class: "row end" }, checkBtn));
        PS.add(root, card);
        keyHandler = (e) => {
          if (e.key === "Enter") { e.preventDefault(); checked ? card.querySelector(".row.end .ui-btn.primary")?.click() : check(); return true; }
          return false;
        };
      }
      show();
    }

    /** Without AI: true-or-false statements built from your cards; fix the false ones. */
    function localStatements() {
      const deck = ctx.deck;
      const pool = [...deck.cards, ...deck.quiz].filter((c) => c.front && c.back);
      if (pool.length < 4) {
        PS.add(root, el("div", { class: "panel empty" }, icon("search-outline"), el("h3", null, "Needs at least 4 cards"),
          el("p", null, "Spot the Error builds statements from your cards. Add a few more (or log in to let the AI write passages)."), K.nextBtn(ctx)));
        return;
      }
      const items = shuffle(pool).slice(0, 12).map((c) => {
        const wrongChoices = (c.choices || []).filter((x) => x !== c.back);
        const lookAlike = mostSimilar(c, deck.cards, 1)[0];
        const falseBack = wrongChoices.length ? wrongChoices[Math.floor(Math.random() * wrongChoices.length)] : lookAlike ? lookAlike.back : null;
        const isFalse = !!falseBack && Math.random() < 0.5;
        return { card: c, shown: isFalse ? falseBack : c.back, isFalse };
      });
      let i = 0, right = 0;
      function show() {
        root.innerHTML = "";
        const it = items[i];
        if (!it) {
          PS.add(root, K.doneCard(`${right} of ${items.length} judged correctly`, "Checking claims against what you know, and fixing the wrong ones, is retrieval with a twist.", [K.nextBtn(ctx)]));
          keyHandler = null;
          return;
        }
        const body = el("div", { class: "quiz-body" });
        const fb = el("div");
        let stage = "judge";
        const judge = (saysFalse) => {
          if (stage !== "judge") return;
          stage = "wait";
          body.querySelectorAll("button").forEach((b) => (b.disabled = true));
          if (saysFalse && it.isFalse) {
            const inp = el("input", { class: "input", placeholder: "So what's the right answer?", autocomplete: "off" });
            const go = () => reveal(true, inp.value);
            inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); go(); } });
            PS.fill(fb, el("div", { class: "stack mt-3" }, el("div", { class: "row" }, el("div", { class: "grow" }, inp), el("button", { type: "button", class: "ui-btn primary", onclick: go }, "Check"),
              el("button", { type: "button", class: "ui-btn ghost", onclick: () => reveal(true, "") }, "Not sure"))));
            setTimeout(() => inp.focus(), 30);
          } else {
            reveal(saysFalse === it.isFalse, null);
          }
        };
        function reveal(judgedRight, fix) {
          stage = "done";
          const fixOk = fix ? fuzzyGrade(fix, it.card.back).correct : null;
          if (judgedRight) right++;
          tally.total += it.isFalse ? 1 : 0;
          if (it.isFalse && judgedRight) tally.found++;
          if (!it.isFalse && !judgedRight) tally.false++;
          ctx.tally(judgedRight);
          ctx.changed();
          PS.fill(fb, el("div", { class: "quiz-feedback " + (judgedRight ? "ok" : "bad") },
            el("div", { class: "fb-title" }, icon(judgedRight ? "checkmark-circle" : "close-circle"),
              judgedRight ? (it.isFalse ? "Right, it was false" : "Right, it was true") : it.isFalse ? "It was false" : "It was actually true"),
            it.isFalse ? el("div", null, "Correct answer: ", el("strong", null, it.card.back)) : null,
            fix ? el("div", { class: "small" }, "Your fix: ", fix, fixOk ? " ✓" : "") : null,
            it.card.extra ? el("div", { class: "fb-exp" }, it.card.extra) : null,
            el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn primary sm", onclick: () => { i++; show(); } }, "Next", el("span", { class: "kbd" }, "Enter")))));
          fb.querySelector(".ui-btn.primary").focus({ preventScroll: true });
        }
        PS.add(body,
          el("button", { type: "button", class: "choice-btn", onclick: () => judge(false) }, el("span", { class: "kbd" }, "1"), el("span", null, "True")),
          el("button", { type: "button", class: "choice-btn", onclick: () => judge(true) }, el("span", { class: "kbd" }, "2"), el("span", null, "False: there's a mistake")));
        PS.add(root, el("div", { class: "panel quiz-card" },
          el("div", { class: "fc-meta" }, el("span", null, `Statement ${i + 1} of ${items.length}`), el("span", null, "·", ` ${right} right`), el("span", { class: "grow" }), el("span", { class: "badge" }, "True or false?")),
          el("div", { class: "statement" }, el("span", { class: "fact-q" }, it.card.front), el("span", { class: "statement-arrow" }, icon("arrow-forward")), el("strong", null, it.shown)),
          body, fb));
        keyHandler = (e) => {
          if (stage === "judge" && (e.key === "1" || e.key === "2")) { e.preventDefault(); judge(e.key === "2"); return true; }
          if (stage === "done" && e.key === "Enter") { e.preventDefault(); i++; show(); return true; }
          return false;
        };
      }
      show();
    }

    return { el: root, onKey: (e, typing) => (!typing && keyHandler ? keyHandler(e) : false), destroy: () => (keyHandler = null) };
  }

  // ===========================================================================
  // Sketch It: draw from memory, then compare
  // ===========================================================================
  function sketch(ctx) {
    const { deck } = ctx;
    const root = el("div", { class: "stack" });
    const tally = (ctx.stats.sketch = ctx.stats.sketch || { n: 0, checked: 0, total: 0, score: null });
    const pick = topicPicker(deck, "What will you draw? e.g. The water cycle");
    pick.input.value = pick.suggestions[0] || "";

    // The shared paint program (draw.js): pens, shapes, arrows, labels, highlighter, paper styles, undo.
    const host = el("div", { class: "sketch-host" });
    const pad = window.PSDraw ? window.PSDraw.create(host, { width: 1000, height: 600, paper: "blank" }) : null;
    if (!pad) PS.add(host, el("p", { class: "muted small pad" }, "The drawing tools didn't load. Refresh the page to try again."));

    const nudgeBox = el("div", { class: "term-chips" });
    const relatedTerms = () => {
      const all = keyTerms(deck, 40);
      const want = new Set(K.tokens(pick.input.value).filter(K.isKey));
      const scored = all.map((t) => ({ t, s: [...new Set(K.tokens(t.term + " " + t.cue + " " + t.answer))].filter((w) => want.has(w)).length }));
      const rel = scored.filter((x) => x.s > 0).map((x) => x.t);
      return (rel.length >= 4 ? rel : [...rel, ...all.filter((t) => !rel.includes(t))]).slice(0, 12);
    };
    const toolbar = el("div", { class: "row between" },
      el("span", { class: "hint" }, "Tip: boxes and arrows for steps, the highlighter for the key idea, ", el("span", { class: "kbd" }, "T"), " for labels."),
      el("button", { type: "button", class: "ui-btn sm ghost", onclick: (e) => {
        const terms = relatedTerms().slice(0, 3);
        PS.fill(nudgeBox, terms.length ? terms.map((t) => el("span", { class: "term-chip" }, t.term)) : el("span", { class: "muted small" }, "No key terms in this deck yet."));
        e.currentTarget.remove();
      } }, icon("help-buoy-outline"), "Stuck? Show 3 terms"));

    const doneBtn = el("button", { type: "button", class: "ui-btn primary", onclick: () => compare() }, icon("git-compare-outline"), "Done: compare");
    const drawStage = el("div", { class: "stack" },
      el("div", { class: "callout" }, icon("eye-off-outline"), el("div", null, el("strong", null, "From memory. "), "Draw it as a diagram: boxes, arrows, a cycle, a timeline, labelled parts. Messy is fine; what matters is the parts and how they connect.")),
      el("div", { class: "field" }, el("span", { class: "label" }, "What are you drawing?"), pick.chips, pick.input),
      toolbar, nudgeBox, host,
      el("div", { class: "row between" }, el("span", { class: "hint" }, "Works with a mouse, trackpad, stylus or finger.", el("span", { class: "narrow-only" }, " Turn your phone sideways for more room.")), doneBtn));
    const compareStage = el("div", { class: "stack" });
    PS.add(root, drawStage, compareStage);

    function compare() {
      if (!pad || pad.isEmpty()) { toast("Draw something first.", "warn"); return; }
      const concept = pick.input.value.trim() || "this topic";
      const image = pad.toDataURL("image/jpeg", 0.85);
      drawStage.hidden = true;
      tally.n++;
      const terms = relatedTerms();
      let ticks = 0;
      const checklist = el("div", { class: "stack", style: { gap: "4px" } }, terms.map((t) => {
        const cb = el("input", { type: "checkbox" });
        cb.addEventListener("change", () => { ticks += cb.checked ? 1 : -1; tally.checked = ticks; tally.total = terms.length; ctx.changed(); });
        return el("label", { class: "pick-row" }, cb, el("span", { class: "grow" }, t.term), t.cue && t.cue !== t.term ? el("span", { class: "muted tiny" }, short(t.cue, 50)) : null);
      }));
      tally.total = terms.length;
      const notes = (deck.notes || "").trim();
      const relCards = deck.cards.filter((c) => K.tokens(concept).filter(K.isKey).some((w) => K.wordIn(w, new Set(K.tokens(c.front + " " + c.back))))).slice(0, 10);
      const aiOut = el("div");
      const aiBtn = ctx.aiOn ? el("button", { type: "button", class: "ui-btn ai", onclick: async (e) => {
        const b = e.currentTarget;
        b.classList.add("is-loading");
        PS.fill(aiOut, loading("Looking at your drawing…"));
        try {
          const res = await ctx.ai("sketch_feedback", { concept, image });
          const r = res.result;
          tally.score = r.score;
          ctx.changed();
          b.remove();
          const sect = (title, cls, ic, items) => items.length ? el("div", null, el("h4", { class: cls }, icon(ic), " " + title), el("ul", { class: "bullets small" }, items.map((x) => el("li", null, x)))) : null;
          PS.fill(aiOut, el("div", { class: "panel pad ai-result" },
            el("div", { class: "row", style: { gap: "18px", alignItems: "center" } }, K.scoreRing(r.score), el("div", { class: "grow" }, el("h3", null, "Feedback on your sketch"), el("p", { class: "soft small" }, r.sees))),
            el("div", { class: "grid cols-2 mt-3" }, sect("You got", "ok-text", "checkmark-circle", r.got_right), sect("Missing", "bad-text", "alert-circle", r.missing)),
            r.errors.length ? el("div", { class: "mt-2" }, el("h4", { class: "warn-text" }, icon("warning"), " Not quite right"), r.errors.map((m) => el("div", { class: "misconception" }, el("s", null, m.claim), el("span", null, "→ ", m.correction)))) : null,
            r.tip ? el("p", { class: "small mt-3" }, el("strong", null, "Next time: "), r.tip) : null));
        } catch (err) {
          PS.fill(aiOut, K.aiError(err));
          b.classList.remove("is-loading");
        }
      } }, icon("sparkles"), "Get feedback on my sketch") : null;

      PS.fill(compareStage,
        el("div", { class: "callout ok" }, icon("git-compare-outline"), el("div", null, el("strong", null, "Now compare. "), "Go through your material and tick what your sketch includes. Anything missing is what to add next time.")),
        el("div", { class: "compare-grid" },
          el("div", { class: "panel pad" }, el("h4", { class: "col-head" }, icon("brush-outline"), `Your sketch: ${concept}`), el("img", { class: "sketch-img", src: image, alt: "Your sketch" }),
            el("div", { class: "row mt-3" },
              el("button", { type: "button", class: "ui-btn sm", onclick: () => { compareStage.innerHTML = ""; drawStage.hidden = false; requestAnimationFrame(() => pad && pad.refresh()); } }, icon("create-outline"), "Improve it"),
              el("a", { class: "ui-btn sm ghost", href: image, download: (concept.replace(/[^\w-]+/g, "-").slice(0, 40) || "sketch") + ".jpg" }, icon("download-outline"), "Download"))),
          el("div", { class: "panel pad stack" },
            terms.length ? el("div", null, el("h4", { class: "col-head" }, icon("checkbox-outline"), "Did your sketch include…"), checklist) : null,
            notes ? el("details", { class: "notes-peek-inline" }, el("summary", null, icon("document-text-outline"), " Your notes"), el("div", { class: "prose compare-notes" }, notes)) : null,
            relCards.length ? el("details", null, el("summary", null, icon("albums-outline"), ` Related cards (${relCards.length})`), el("ul", { class: "bullets small" }, relCards.map((c) => el("li", null, `${c.front} → ${c.back}`)))) : null,
            !terms.length && !notes && !relCards.length ? el("p", { class: "muted small" }, "This deck has no notes or cards to compare against yet.") : null)),
        aiBtn ? el("div", { class: "row" }, aiBtn) : null, aiOut,
        el("div", { class: "row end" }, K.nextBtn(ctx)));
      ctx.changed();
    }

    return { el: root, destroy: () => pad && pad.destroy() };
  }

  // ===========================================================================
  // Worked examples → faded example → practice problem (AI)
  // ===========================================================================
  function worked(ctx) {
    const root = el("div", { class: "stack lg" });
    const tally = (ctx.stats.worked = ctx.stats.worked || { sets: 0, solved: 0, tried: 0 });
    let keyHandler = null;
    if (!ctx.aiOn) {
      PS.add(root, el("div", { class: "panel empty" }, icon("footsteps-outline"), el("h3", null, "Worked examples need the AI"),
        el("p", null, ctx.loggedIn ? "They're generated from your material, and AI isn't set up on this server. Try Why & How instead." : "They're generated from your material. Log in to use them, or try Why & How instead."), K.nextBtn(ctx)));
      return { el: root };
    }
    intro();

    function intro(err) {
      root.innerHTML = "";
      keyHandler = null;
      const pick = topicPicker(ctx.deck, "Optional: a type of problem, e.g. percentage change");
      const status = el("div");
      const go = el("button", { type: "button", class: "ui-btn ai", onclick: async () => {
        go.classList.add("is-loading");
        PS.fill(status, loading("Writing a worked example and two practice problems…"));
        try {
          const res = await ctx.ai("worked", { topic: pick.input.value.trim() });
          const r = res.result;
          if (!r.applicable) {
            PS.fill(status, el("div", { class: "callout warn" }, icon("information-circle-outline"),
              el("div", null, el("strong", null, "No problems to work through here. "), "This material is mostly facts. Worked examples suit maths, science and other problem-solving topics. Try naming a type of problem, or move on.")));
            go.classList.remove("is-loading");
            return;
          }
          tally.sets++;
          ctx.changed();
          studyExample(r);
        } catch (e) {
          go.classList.remove("is-loading");
          PS.fill(status, K.aiError(e));
        }
      } }, icon("sparkles"), "Generate problems");
      PS.add(root, el("div", { class: "panel pad stack" },
        el("p", null, el("strong", null, "Three steps: "), "study a fully solved problem, finish a half-solved one, then solve one on your own. The help fades as you go."),
        el("div", { class: "field" }, el("span", { class: "label" }, "Problem type"), pick.chips, pick.input),
        el("div", { class: "row end" }, go)), status);
      if (err) PS.fill(status, K.aiError(err));
    }

    const stepper = (n) => el("ol", { class: "worked-stepper" }, ["Study", "Complete", "Solve"].map((l, i) => el("li", { class: i < n ? "done" : i === n ? "on" : "" }, el("span", null, String(i + 1)), l)));
    const problemBox = (p) => el("div", { class: "problem-box" }, el("span", { class: "fact-label" }, "Problem"), el("p", null, p.problem));

    function studyExample(r) {
      root.innerHTML = "";
      const p = r.example;
      let shown = 1;
      const list = el("ol", { class: "worked-steps" });
      const nextStep = el("button", { type: "button", class: "ui-btn primary", onclick: () => more() }, "Next step", el("span", { class: "kbd" }, "Enter"));
      const after = el("div");
      function drawSteps() {
        PS.fill(list, p.steps.slice(0, shown).map((s) => el("li", null, el("span", { class: "step-text" }, s.text), s.why ? el("span", { class: "step-why" }, s.why) : null)));
      }
      function more() {
        if (shown < p.steps.length) { shown++; drawSteps(); }
        if (shown >= p.steps.length) {
          nextStep.remove();
          PS.fill(after, el("div", { class: "stack" },
            el("div", { class: "answer-line" }, icon("checkmark-circle"), "Answer: ", el("strong", null, p.answer)),
            el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn primary", onclick: () => complete(r) }, "Got it: finish the next one", icon("arrow-forward")))));
          after.querySelector(".ui-btn.primary").focus({ preventScroll: true });
        }
      }
      drawSteps();
      PS.add(root, stepper(0), el("div", { class: "panel pad stack" },
        el("div", { class: "row between" }, el("h3", null, r.topic || "Worked example"), el("span", { class: "hint" }, "Read each step and the reason for it.")),
        problemBox(p), list, el("div", { class: "row end" }, nextStep), after));
      keyHandler = (e) => { if (e.key === "Enter" && nextStep.isConnected) { e.preventDefault(); more(); return true; } return false; };
    }

    function complete(r) {
      root.innerHTML = "";
      const p = r.faded;
      // Backward fading: the later steps are removed first.
      const keep = Math.max(1, Math.ceil(p.steps.length / 2));
      const inputs = p.steps.slice(keep).map(() => K.growing("", "Write this step…", "step-input"));
      const ans = el("input", { class: "input", placeholder: "Final answer", autocomplete: "off" });
      const fb = el("div");
      const checkBtn = el("button", { type: "button", class: "ui-btn primary", onclick: () => check() }, "Check");
      PS.add(root, stepper(1), el("div", { class: "panel pad stack" },
        el("h3", null, "Finish this one"), problemBox(p),
        el("ol", { class: "worked-steps" },
          p.steps.slice(0, keep).map((s) => el("li", null, el("span", { class: "step-text" }, s.text), s.why ? el("span", { class: "step-why" }, s.why) : null)),
          inputs.map((inp) => el("li", { class: "blank-step" }, inp))),
        el("div", { class: "field" }, el("span", { class: "label" }, "Answer"), ans),
        el("div", { class: "row end" }, checkBtn), fb));
      setTimeout(() => inputs[0] && inputs[0].focus(), 30);
      keyHandler = null;
      function check() {
        if (!ans.value.trim() && inputs.every((i) => !i.value.trim())) { toast("Have a go at the missing steps first.", "warn"); return; }
        checkBtn.remove();
        const ok = fuzzyGrade(ans.value, p.answer).correct;
        ctx.tally(ok);
        inputs.forEach((inp, i) => {
          inp.readOnly = true;
          const s = p.steps[keep + i];
          inp.closest("li").appendChild(el("div", { class: "model-step" }, el("span", { class: "fact-label" }, "Model step"), s.text, s.why ? el("span", { class: "step-why" }, s.why) : null));
        });
        PS.fill(fb, el("div", { class: "quiz-feedback " + (ok ? "ok" : "bad") },
          el("div", { class: "fb-title" }, icon(ok ? "checkmark-circle" : "close-circle"), ok ? "Right answer" : "Not quite"),
          el("div", null, "Answer: ", el("strong", null, p.answer)),
          el("div", { class: "fb-exp small" }, "Compare your steps with the model steps above."),
          el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn primary", onclick: () => practice(r) }, "Now solve one yourself", icon("arrow-forward")))));
      }
    }

    function practice(r) {
      root.innerHTML = "";
      const p = r.practice;
      const work = K.growing("", "Your working (optional, but it helps to write each step)", "work-area");
      const ans = el("input", { class: "input lg", placeholder: "Final answer", autocomplete: "off" });
      const fb = el("div");
      const checkBtn = el("button", { type: "button", class: "ui-btn primary", onclick: () => check() }, "Check");
      ans.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); check(); } });
      PS.add(root, stepper(2), el("div", { class: "panel pad stack" },
        el("h3", null, "Your turn"), problemBox(p), work,
        el("div", { class: "row" }, el("div", { class: "grow" }, ans), checkBtn,
          el("button", { type: "button", class: "ui-btn ghost", onclick: () => { ans.value = ""; check(true); } }, "Show solution")), fb));
      setTimeout(() => work.focus(), 30);
      keyHandler = null;
      let checked = false;
      function check(giveUp) {
        if (checked) return;
        if (!giveUp && !ans.value.trim()) { toast("Enter your answer, or show the solution.", "warn"); ans.focus(); return; }
        checked = true;
        checkBtn.remove();
        ans.readOnly = true;
        const ok = !giveUp && fuzzyGrade(ans.value, p.answer).correct;
        tally.tried++;
        if (ok) tally.solved++;
        ctx.tally(ok);
        ctx.changed();
        PS.fill(fb, el("div", { class: "quiz-feedback " + (ok ? "ok" : "bad") },
          el("div", { class: "fb-title" }, icon(ok ? "checkmark-circle" : "close-circle"), ok ? "Solved it" : giveUp ? "Here's how it goes" : "Not quite"),
          el("div", null, "Answer: ", el("strong", null, p.answer)),
          el("ol", { class: "worked-steps compact" }, p.steps.map((s) => el("li", null, el("span", { class: "step-text" }, s.text), s.why ? el("span", { class: "step-why" }, s.why) : null))),
          el("div", { class: "row" },
            !ok ? saveCardBtn(ctx, () => ({ front: p.problem, back: p.steps.map((s) => s.text).join("\n") + "\nAnswer: " + p.answer }), "Save as a practice card") : null,
            el("div", { class: "grow" }),
            el("button", { type: "button", class: "ui-btn", onclick: () => intro() }, icon("refresh"), "Another problem set"),
            K.nextBtn(ctx))));
      }
    }

    return { el: root, onKey: (e, typing) => (!typing && keyHandler ? keyHandler(e) : false), destroy: () => (keyHandler = null) };
  }

  // ===========================================================================
  // Mock exam: timed, mixed, no feedback until you submit
  // ===========================================================================
  function weightedPick(list, n) {
    // Weighted random sample (Efraimidis–Spirakis): weak and unseen items are more likely.
    const w = (c) => 1 + (c.lapses || 0) * 0.5 + (c.state === "new" ? 0.5 : c.recall != null ? 1 - c.recall : 0.3);
    return list.map((c) => ({ c, k: Math.pow(Math.random(), 1 / w(c)) })).sort((a, b) => b.k - a.k).slice(0, n).map((x) => x.c);
  }

  function mockExam(ctx) {
    const { deck, task } = ctx;
    const root = el("div", { class: "exam-wrap" });
    const target = Math.max(5, Math.min(40, Math.round((task.sec || 900) / 75)));
    let quizN = Math.min(deck.quiz.length, Math.ceil(target * 0.6));
    const flashN = Math.min(deck.cards.length, target - quizN);
    quizN = Math.min(deck.quiz.length, target - flashN);
    const questions = shuffle([...weightedPick(deck.quiz, quizN), ...weightedPick(deck.cards, flashN)]);
    const answers = questions.map(() => ({ value: "", flagged: false, conf: null }));
    let idx = 0, state = "intro", startedAt = 0, result = null;
    let keyHandler = null;
    const seen = new Set(); // questions actually shown (only these update the review schedule)

    if (questions.length < 3) {
      PS.add(root, el("div", { class: "panel empty" }, icon("school-outline"), el("h3", null, "Not enough to make an exam"),
        el("p", null, "A mock exam needs at least 3 cards or quiz questions."), K.nextBtn(ctx)));
      return { el: root };
    }
    const isMcq = (q) => q.kind === "quiz" && q.choices && q.choices.length > 1;
    const choiceOrder = questions.map((q) => (isMcq(q) ? shuffle(q.choices) : null));

    function intro() {
      root.innerHTML = "";
      PS.add(root, el("div", { class: "panel pad stack exam-intro" },
        el("div", { class: "row", style: { gap: "16px" } }, el("span", { class: "task-icon", style: { "--m": "#4a5363" } }, icon("school-outline")),
          el("div", null, el("h2", null, `Mock exam: ${plural(questions.length, "question")}`), el("p", { class: "soft" }, task.sec ? `${fmtClock(task.sec)} on the clock` : "Untimed"))),
        el("ul", { class: "exam-rules" },
          el("li", null, icon("eye-off-outline"), "Notes away. No hints or feedback until you submit: answers and explanations come at the end."),
          el("li", null, icon("flag-outline"), "Skip and flag anything you're unsure of, then come back to it."),
          el("li", null, icon("pulse-outline"), "Every answer updates your review schedule, so misses come back sooner.")),
        el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn primary lg", onclick: begin }, icon("play"), "Start the exam"))));
      keyHandler = (e) => { if (e.key === "Enter") { e.preventDefault(); begin(); return true; } return false; };
    }

    function begin() {
      state = "exam";
      startedAt = Date.now();
      drawQuestion();
    }

    function drawQuestion() {
      root.innerHTML = "";
      const q = questions[idx];
      const a = answers[idx];
      seen.add(idx);
      const nav = el("div", { class: "exam-nav", role: "navigation", "aria-label": "Questions" }, questions.map((_, j) => {
        const aj = answers[j];
        return el("button", { type: "button", class: "nav-q" + (j === idx ? " current" : "") + (aj.value ? " answered" : "") + (aj.flagged ? " flagged" : ""),
          "aria-label": `Question ${j + 1}${aj.value ? ", answered" : ""}${aj.flagged ? ", flagged" : ""}`, onclick: () => { idx = j; drawQuestion(); } }, String(j + 1));
      }));
      const answeredCount = answers.filter((x) => x.value).length;
      const body = el("div", { class: "quiz-body" });
      let input = null;
      if (isMcq(q)) {
        choiceOrder[idx].forEach((ch, i) => body.appendChild(el("button", { type: "button", class: "choice-btn" + (a.value === ch ? " chosen" : ""), "aria-pressed": String(a.value === ch), onclick: () => { a.value = ch; drawQuestion(); } },
          el("span", { class: "kbd" }, String(i + 1)), el("span", null, ch))));
      } else {
        input = el("input", { class: "input lg", placeholder: "Your answer", autocomplete: "off", spellcheck: "false" });
        input.value = a.value;
        input.addEventListener("input", () => { a.value = input.value; nav.children[idx].classList.toggle("answered", !!input.value.trim()); });
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); go(1); } });
        body.appendChild(input);
      }
      const conf = ctx.confidenceCheck ? el("div", { class: "exam-conf" }, el("span", { class: "small soft" }, "How sure?"),
        K.CONFIDENCE.map(([key, label]) => el("button", { type: "button", class: "conf-btn sm conf-" + key + (a.conf === key ? " on" : ""), onclick: (e) => {
          a.conf = a.conf === key ? null : key;
          e.currentTarget.parentNode.querySelectorAll(".conf-btn").forEach((b) => b.classList.toggle("on", b.classList.contains("conf-" + a.conf)));
        } }, label))) : null;
      const flagBtn = el("button", { type: "button", class: "ui-btn sm ghost" + (a.flagged ? " on" : ""), "aria-pressed": String(a.flagged), onclick: () => { a.flagged = !a.flagged; drawQuestion(); } },
        icon(a.flagged ? "flag" : "flag-outline"), a.flagged ? "Flagged" : "Flag");
      PS.add(root,
        el("div", { class: "exam-bar" }, nav, el("div", { class: "row" }, el("span", { class: "small soft" }, `${answeredCount}/${questions.length} answered`),
          el("button", { type: "button", class: "ui-btn sm primary", onclick: () => submit(false) }, icon("checkmark-done"), "Submit"))),
        el("div", { class: "panel quiz-card" },
          el("div", { class: "fc-meta" }, el("strong", null, `Question ${idx + 1}`), el("span", { class: "badge" }, isMcq(q) ? "Multiple choice" : "Short answer"),
            q.deck_title && deck.mixed ? el("span", { class: "badge" }, q.deck_title) : null, el("span", { class: "grow" }), flagBtn),
          el("div", { class: "quiz-question " + K.sizeClass(q.front) }, q.front), body, conf,
          el("div", { class: "row between mt-4" },
            el("button", { type: "button", class: "ui-btn", disabled: idx === 0, onclick: () => go(-1) }, icon("arrow-back"), "Previous"),
            idx < questions.length - 1
              ? el("button", { type: "button", class: "ui-btn primary", onclick: () => go(1) }, "Next", icon("arrow-forward"))
              : el("button", { type: "button", class: "ui-btn primary", onclick: () => submit(false) }, icon("checkmark-done"), "Submit exam"))));
      if (input) setTimeout(() => input.focus({ preventScroll: true }), 20);
      keyHandler = (e, typing) => {
        if (typing) return false;
        if (isMcq(q) && /^[1-6]$/.test(e.key) && choiceOrder[idx][Number(e.key) - 1] != null) { e.preventDefault(); a.value = choiceOrder[idx][Number(e.key) - 1]; drawQuestion(); return true; }
        if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); go(1); return true; }
        if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); return true; }
        return false;
      };
    }

    function go(d) {
      const j = idx + d;
      if (j < 0) return;
      if (j >= questions.length) return submit(false);
      idx = j;
      drawQuestion();
    }

    async function submit(timeUp) {
      if (state !== "exam") return;
      const blank = answers.filter((a) => !String(a.value).trim()).length;
      const flagged = answers.filter((a) => a.flagged).length;
      if (!timeUp && (blank || flagged)) {
        const ok = await PS.confirm({ title: "Submit your exam?", body: [blank ? plural(blank, "question") + " unanswered" : null, flagged ? plural(flagged, "question") + " flagged" : null].filter(Boolean).join(" and ") + ". Unanswered questions count as wrong.", confirmText: "Submit" });
        if (!ok || state !== "exam") return;
      }
      state = "results";
      const graded = questions.map((q, j) => {
        const a = answers[j];
        const correct = isMcq(q) ? a.value === q.back : fuzzyGrade(a.value, q.back).correct;
        return { q, a, correct, close: !isMcq(q) && !correct && fuzzyGrade(a.value, q.back).close, why: null };
      });
      // Answers feed the spaced-repetition schedule: a question you saw but left
      // blank counts as not recalled; ones you never reached aren't scheduled
      // (they still score zero on the exam, like the real thing).
      graded.forEach((g, j) => {
        if (seen.has(j)) ctx.answerQuiz(g.q, g.correct, g.a.value ? g.a.conf : "guess");
      });
      result = { graded, sec: Math.round((Date.now() - startedAt) / 1000) };
      ctx.stats.mock = { n: graded.length, correct: graded.filter((g) => g.correct).length, sec: result.sec, errors: {} };
      ctx.stats.mock.pct = Math.round((ctx.stats.mock.correct / graded.length) * 100);
      ctx.changed();
      drawResults();
    }

    const WHY = [["unknown", "Didn't know it"], ["confused", "Mixed it up"], ["misread", "Misread the question"], ["careless", "Careless slip"]];

    function drawResults() {
      root.innerHTML = "";
      keyHandler = null;
      const m = ctx.stats.mock;
      const g = result.graded;
      const wrong = g.filter((x) => !x.correct);
      const byDeck = {};
      if (deck.mixed) g.forEach((x) => { const k = x.q.deck_title || "Other"; (byDeck[k] = byDeck[k] || { n: 0, c: 0 }).n++; if (x.correct) byDeck[k].c++; });
      const conf = { sure: { n: 0, c: 0 } };
      g.forEach((x) => { if (x.a.conf === "sure" && x.a.value) { conf.sure.n++; if (x.correct) conf.sure.c++; } });
      const errorCounts = el("div", { class: "small soft" });
      const drawErrorCounts = () => {
        const parts = WHY.filter(([k]) => m.errors[k]).map(([k, l]) => `${l}: ${m.errors[k]}`);
        errorCounts.textContent = parts.length ? "Your misses: " + parts.join(" · ") : "";
      };
      PS.add(root,
        el("div", { class: "panel pad exam-score" },
          el("div", { class: "row", style: { gap: "20px", alignItems: "center" } }, K.scoreRing(m.pct, "%"),
            el("div", { class: "grow" }, el("h2", null, `${m.correct} of ${m.n} correct`),
              el("p", { class: "soft" }, `Time used ${fmtClock(result.sec)}${task.sec ? " of " + fmtClock(task.sec) : ""}.`,
                conf.sure.n >= 3 ? ` When you were sure, you were right ${Math.round((conf.sure.c / conf.sure.n) * 100)}% of the time.` : ""),
              Object.keys(byDeck).length > 1 ? el("div", { class: "deck-split" }, Object.entries(byDeck).map(([k, v]) => el("span", { class: "badge" }, `${k}: ${v.c}/${v.n}`))) : null,
              errorCounts)),
          wrong.length ? el("p", { class: "hint mt-3" }, "Tag why you missed each one below. Patterns (lots of mix-ups? misreading?) tell you what to change before the real exam.") : el("p", { class: "hint mt-3" }, "A perfect paper. Your schedule will space these out further.")),
        el("div", { class: "stack" }, [...wrong, ...g.filter((x) => x.correct)].map((x) => reviewRow(x, drawErrorCounts))),
        el("div", { class: "row end" },
          wrong.length ? el("button", { type: "button", class: "ui-btn", onclick: () => retry(wrong.map((x) => x.q)) }, icon("repeat-outline"), `Retry the ${plural(wrong.length, "miss", "misses")}`) : null,
          K.nextBtn(ctx)));
    }

    function reviewRow(x, onTag) {
      const m = ctx.stats.mock;
      const n = questions.indexOf(x.q) + 1;
      const row = el("div", { class: "panel pad exam-review " + (x.correct ? "ok" : "bad") });
      const draw = () => {
        PS.fill(row,
          el("div", { class: "row" }, icon(x.correct ? "checkmark-circle" : "close-circle", x.correct ? "ok-text" : "bad-text"), el("strong", null, `${n}. `), el("span", { class: "grow" }, x.q.front)),
          el("div", { class: "exam-answers small" },
            el("span", null, "Your answer: ", el("strong", { class: x.correct ? "ok-text" : "bad-text" }, x.a.value || "(blank)")),
            !x.correct ? el("span", null, "Correct: ", el("strong", null, x.q.back)) : null),
          x.q.extra ? el("p", { class: "small soft" }, x.q.extra) : null,
          !x.correct ? el("div", { class: "row why-tags" }, el("span", { class: "small soft" }, "Why?"),
            WHY.map(([k, l]) => el("button", { type: "button", class: "chip sm" + (x.why === k ? " on" : ""), onclick: () => {
              if (x.why) m.errors[x.why] = Math.max(0, (m.errors[x.why] || 0) - 1);
              x.why = x.why === k ? null : k;
              if (x.why) m.errors[x.why] = (m.errors[x.why] || 0) + 1;
              ctx.changed();
              onTag();
              draw();
            } }, l)),
            x.a.value && !isMcq(x.q) ? el("button", { type: "button", class: "ui-btn sm ghost", title: "Your answer meant the same thing", onclick: () => override(x, onTag) }, icon("hand-right-outline"), "I was right") : null) : null);
      };
      draw();
      return row;
    }

    function override(x, onTag) {
      if (x.correct) return;
      x.correct = true;
      const m = ctx.stats.mock;
      if (x.why) { m.errors[x.why] = Math.max(0, (m.errors[x.why] || 0) - 1); x.why = null; }
      m.correct++;
      m.pct = Math.round((m.correct / m.n) * 100);
      // Undo the session tallies from the "wrong" record, then re-record as correct.
      ctx.stats.incorrect = Math.max(0, ctx.stats.incorrect - 1);
      const cal = x.a.conf && ctx.stats.calibration[x.a.conf];
      if (cal) cal.n = Math.max(0, cal.n - 1);
      if (x.a.conf === "sure") ctx.stats.hypercorrect = Math.max(0, ctx.stats.hypercorrect - 1);
      ctx.answerQuiz(x.q, true, x.a.conf);
      onTag();
      drawResults();
    }

    /** Retry missed questions with immediate feedback until right (not re-scheduled). */
    function retry(list) {
      let queue = shuffle(list);
      let fixedCount = 0;
      const total = list.length;
      const tries = new Map();
      function show() {
        root.innerHTML = "";
        const q = queue.shift();
        if (!q) {
          PS.add(root, K.doneCard(`All ${plural(total, "miss", "misses")} answered correctly`, "Getting them right now, then again in a later session, is what makes them stick.",
            [el("button", { type: "button", class: "ui-btn", onclick: drawResults }, icon("list-outline"), "Back to results"), K.nextBtn(ctx)]));
          keyHandler = null;
          return;
        }
        const fb = el("div");
        const body = el("div", { class: "quiz-body" });
        let done = false;
        const answer = (ok) => {
          if (done) return;
          done = true;
          body.querySelectorAll("button, input").forEach((b) => (b.disabled = true));
          tries.set(q, (tries.get(q) || 0) + 1);
          if (ok) fixedCount++;
          else if (tries.get(q) < 3) queue.splice(Math.min(2, queue.length), 0, q);
          PS.fill(fb, el("div", { class: "quiz-feedback " + (ok ? "ok" : "bad") },
            el("div", { class: "fb-title" }, icon(ok ? "checkmark-circle" : "close-circle"), ok ? "Got it" : "Not yet"),
            !ok ? el("div", null, "Answer: ", el("strong", null, q.back)) : null, q.extra ? el("div", { class: "fb-exp" }, q.extra) : null,
            el("div", { class: "row end" }, el("button", { type: "button", class: "ui-btn primary sm", onclick: show }, "Next", el("span", { class: "kbd" }, "Enter")))));
          fb.querySelector(".ui-btn.primary").focus({ preventScroll: true });
        };
        if (isMcq(q)) {
          shuffle(q.choices).forEach((ch, i) => body.appendChild(el("button", { type: "button", class: "choice-btn", onclick: (e) => { e.currentTarget.classList.add(ch === q.back ? "correct" : "wrong"); answer(ch === q.back); } }, el("span", { class: "kbd" }, String(i + 1)), el("span", null, ch))));
        } else {
          const inp = el("input", { class: "input lg", placeholder: "Your answer", autocomplete: "off" });
          inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); answer(fuzzyGrade(inp.value, q.back).correct); } });
          body.appendChild(el("div", { class: "row" }, el("div", { class: "grow" }, inp), el("button", { type: "button", class: "ui-btn primary", onclick: () => answer(fuzzyGrade(inp.value, q.back).correct) }, "Check")));
          setTimeout(() => inp.focus(), 30);
        }
        PS.add(root, el("div", { class: "panel quiz-card" },
          el("div", { class: "fc-meta" }, el("span", { class: "badge warn" }, "Retry"), el("span", null, `${fixedCount} of ${total} fixed`)),
          el("div", { class: "quiz-question " + K.sizeClass(q.front) }, q.front), body, fb));
        keyHandler = (e, typing) => {
          if (typing) return false;
          if (!done && isMcq(q) && /^[1-6]$/.test(e.key)) { const b = body.querySelectorAll(".choice-btn")[Number(e.key) - 1]; if (b) { e.preventDefault(); b.click(); return true; } }
          if (done && e.key === "Enter") { e.preventDefault(); show(); return true; }
          return false;
        };
      }
      show();
    }

    intro();
    return {
      el: root,
      onKey: (e, typing) => (keyHandler ? keyHandler(e, typing) : false),
      onTimeUp: () => { if (state === "exam") submit(true); },
      destroy: () => { if (state === "exam") submit(true); keyHandler = null; },
    };
  }

  Object.assign(PS.Workspaces, { warmup, exit: exitTicket, elaborate, contrast, spotError, sketch, worked, mockExam });
  PS.keyTerms = keyTerms;
})();
