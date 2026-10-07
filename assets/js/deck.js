/**
 * deck.php: view and edit one deck: flashcards, quiz, mind map, fill-in-the-blanks, notes.
 * Card edits save immediately via api/cards.php; deck-level fields (notes,
 * summary, mind map, passages) autosave via api/decks.php.
 */
(function () {
  "use strict";
  const PS = window.PS;
  const { el, icon, $, $$, api, toast, confirm, modal, plural, fmtInterval, timeAgo, debounce, Mindmap, parseCloze, bulletList } = PS;
  const CTX = window.DECK_CTX;
  if (!CTX) return;

  const deck = CTX.deck;
  const root = $("#deckApp");
  const TABS = [
    { key: "cards", label: "Flashcards", icon: "albums-outline", count: () => deck.cards.length },
    { key: "quiz", label: "Quiz", icon: "help-circle-outline", count: () => deck.quiz.length },
    { key: "mindmap", label: "Mind map", icon: "git-network-outline", count: () => (hasMindmap() ? "✓" : null) },
    { key: "cloze", label: "Fill in the blanks", icon: "create-outline", count: () => deck.cloze.length },
    { key: "notes", label: "Notes", icon: "document-text-outline", count: () => null },
  ];
  let tab = TABS.some((t) => t.key === CTX.tab) ? CTX.tab : deck.cards.length || !deck.quiz.length ? "cards" : "quiz";
  let mm = null;
  let filter = "all";
  let search = "";
  const pendingDeletes = new Map(); // id -> timer

  const hasMindmap = () => !!(deck.mindmap && ((deck.mindmap.nodes && deck.mindmap.nodes.length) || deck.mindmap.tree));
  const nowUtc = () => new Date().toISOString().replace("T", " ").slice(0, 19);
  const isDue = (c) => c.due_at && c.due_at <= nowUtc();

  // ---------------------------------------------------------------------------
  // Autosave for deck-level fields
  // ---------------------------------------------------------------------------
  const saveState = el("span", { class: "save-state", "aria-live": "polite" });
  let pendingFields = {};
  const flushSave = async () => {
    const fields = pendingFields;
    pendingFields = {};
    if (!Object.keys(fields).length) return;
    saveState.textContent = "Saving…";
    saveState.className = "save-state saving";
    try {
      await api.post("api/decks.php", { action: "update", id: deck.id, fields });
      saveState.textContent = "Saved";
      saveState.className = "save-state saved";
    } catch (err) {
      Object.assign(pendingFields, fields, pendingFields);
      saveState.textContent = "Not saved";
      saveState.className = "save-state error";
      toast(err.message, "error");
    }
  };
  const scheduleSave = debounce(flushSave, 700);
  function saveField(name, value) {
    deck[name] = value;
    pendingFields[name] = value;
    saveState.textContent = "Unsaved changes";
    saveState.className = "save-state";
    scheduleSave();
  }
  window.addEventListener("beforeunload", (e) => {
    if (Object.keys(pendingFields).length) {
      api.beacon("api/decks.php", { action: "update", id: deck.id, fields: pendingFields });
    }
    pendingDeletes.forEach((_, id) => api.beacon("api/cards.php", { action: "delete", id }));
  });

  // ---------------------------------------------------------------------------
  // Layout
  // ---------------------------------------------------------------------------
  const hero = el("div");
  const tabBar = el("div", { class: "tabs mt-5", role: "tablist", "aria-label": "Deck contents" });
  const body = el("div", { class: "deck-body" });
  root.innerHTML = "";
  PS.add(root, hero, tabBar, body);

  function render() {
    renderHero();
    renderTabs();
    renderBody();
  }

  function deckStats() {
    const all = deck.cards.concat(deck.quiz);
    const mastery = all.length ? Math.round((all.reduce((s, c) => s + Math.min(1, ((c.fsrs && c.fsrs.stability) || 0) / 21), 0) / all.length) * 100) : 0;
    return {
      due: deck.cards.filter(isDue).length,
      fresh: deck.cards.filter((c) => c.state === "new").length,
      mastered: all.filter((c) => c.state === "mastered").length,
      mastery,
    };
  }

  // ---------------------------------------------------------------------------
  // Hero
  // ---------------------------------------------------------------------------
  function renderHero() {
    const s = deckStats();
    hero.innerHTML = "";
    hero.className = `panel deck-hero c-${deck.color}`;

    const title = el("input", { class: "input title-input deck-title", maxlength: "120", "aria-label": "Deck title" });
    title.value = deck.title;
    title.addEventListener("change", () => {
      const v = title.value.trim();
      if (!v) { title.value = deck.title; return; }
      saveField("title", v);
      document.title = v + " · PrepSession";
    });

    const menuBtn = el("button", { type: "button", class: "ui-btn icon", "aria-label": "More actions", "aria-haspopup": "menu", onclick: (e) => openDeckMenu(e.currentTarget) }, icon("ellipsis-horizontal"));

    PS.add(hero, 
      el("div", { class: "deck-hero-main" },
        el("div", { class: "row", style: { gap: "8px" } },
          deck.subject ? el("span", { class: "deck-subject" }, deck.subject) : null,
          deck.source === "ai" ? el("span", { class: "badge brand" }, icon("sparkles"), "AI-generated") : null,
          deck.source === "shared" ? el("span", { class: "badge info" }, icon("people-outline"), "Copied from a shared deck") : null,
          CTX.shareUrl ? el("span", { class: "badge" }, icon("link-outline"), "Shared") : null,
          saveState,
        ),
        title,
        el("div", { class: "deck-stats" },
          stat("albums-outline", plural(deck.cards.length, "flashcard")),
          stat("help-circle-outline", plural(deck.quiz.length, "question")),
          s.due ? stat("alarm-outline", `${s.due} due now`, "warn") : null,
          s.fresh ? stat("leaf-outline", `${s.fresh} new`) : null,
          stat("time-outline", deck.last_studied_at ? "Studied " + timeAgo(deck.last_studied_at) : "Not studied yet"),
        ),
        el("div", { class: "mastery" },
          el("div", { class: "row between tiny muted" }, el("span", null, "Mastery"), el("span", null, s.mastery + "%")),
          el("div", { class: "bar" }, el("span", { style: { width: s.mastery + "%" } })),
        ),
      ),
      el("div", { class: "deck-hero-actions" },
        el("a", { class: "ui-btn primary lg", href: `prepSession.php?deck=${deck.id}` }, icon("play"), "Study session"),
        el("a", { class: "ui-btn lg" + (deck.cards.length ? "" : " disabled"), href: `prepSession.php?review=1&deck=${deck.id}`, "aria-disabled": String(!deck.cards.length) },
          icon("repeat"), s.due ? `Review ${s.due} due` : "Review cards"),
        menuBtn,
      ),
    );
  }

  function stat(ic, text, tone) {
    return el("span", { class: "deck-stat" + (tone ? " " + tone : "") }, icon(ic), text);
  }

  function openDeckMenu(anchor) {
    $$(".deck-menu").forEach((m) => m.remove());
    const r = anchor.getBoundingClientRect();
    const exp = (fmt) => () => (location.href = `api/decks.php?action=export&id=${deck.id}&format=${fmt}`);
    const items = [
      ["create-outline", "Edit details", editDetails],
      ["share-social-outline", CTX.shareUrl ? "Sharing settings" : "Share deck", shareDeck],
      ["document-outline", "Export CSV (spreadsheet)", exp("csv")],
      ["swap-horizontal-outline", "Export for Anki / Quizlet", exp("tsv")],
      ["cloud-download-outline", "Download backup (.json)", exp("json")],
      ["copy-outline", "Duplicate deck", duplicateDeck],
      ["refresh-outline", "Reset review progress", resetProgress],
      ["trash-outline", "Delete deck", deleteDeck, "danger"],
    ];
    const menu = el("div", { class: "menu deck-menu", role: "menu", style: { position: "fixed", top: r.bottom + 6 + "px", right: Math.max(8, innerWidth - r.right) + "px" } },
      items.map(([ic, label, fn, cls]) => el("button", { type: "button", role: "menuitem", class: cls || "", onclick: () => { menu.remove(); fn(); } }, icon(ic), label)));
    document.body.appendChild(menu);
    menu.querySelector("button").focus();
    const close = (e) => {
      if (!menu.contains(e.target) && e.target !== anchor) {
        menu.remove();
        document.removeEventListener("pointerdown", close, true);
      }
    };
    setTimeout(() => document.addEventListener("pointerdown", close, true));
    menu.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { menu.remove(); anchor.focus(); }
    });
  }

  function editDetails() {
    const title = el("input", { class: "input", maxlength: "120", value: deck.title });
    title.value = deck.title;
    const subject = el("input", { class: "input", maxlength: "80", placeholder: "e.g. Biology" });
    subject.value = deck.subject || "";
    const desc = el("textarea", { class: "textarea", rows: "3", maxlength: "500", placeholder: "What is this deck for? (optional)" });
    desc.value = deck.description || "";
    let color = deck.color;
    const sw = el("div", { class: "swatches" }, CTX.colors.map((c) => {
      const input = el("input", { type: "radio", name: "dColor", value: c });
      input.checked = c === deck.color;
      input.addEventListener("change", () => (color = c));
      return el("label", { class: "swatch c-" + c, title: c }, input, el("span", { class: "sr-only" }, c));
    }));
    modal({
      title: "Deck details",
      body: el("div", { class: "stack" },
        el("div", { class: "field" }, el("label", null, "Title"), title),
        el("div", { class: "field" }, el("label", null, "Subject"), subject),
        el("div", { class: "field" }, el("label", null, "Description"), desc),
        el("div", { class: "field" }, el("span", { class: "label" }, "Color"), sw)),
      actions: [
        { label: "Cancel" },
        { label: "Save", variant: "primary", onClick: async () => {
          if (!title.value.trim()) { toast("Title can't be empty.", "warn"); return false; }
          try {
            await api.post("api/decks.php", { action: "update", id: deck.id, fields: { title: title.value.trim(), subject: subject.value.trim(), description: desc.value.trim(), color } });
            Object.assign(deck, { title: title.value.trim(), subject: subject.value.trim(), description: desc.value.trim(), color });
            renderHero();
            toast("Deck updated.", "success");
          } catch (err) {
            toast(err.message, "error");
            return false;
          }
        } },
      ],
    });
  }

  function shareDeck() {
    const linkBox = el("div", { class: "share-link" });
    const toggle = el("input", { type: "checkbox" });
    toggle.checked = !!CTX.shareUrl;
    const drawLink = () => {
      linkBox.innerHTML = "";
      if (!CTX.shareUrl) {
        linkBox.appendChild(el("p", { class: "muted small" }, "Sharing is off. Only you can see this deck."));
        return;
      }
      const input = el("input", { class: "input", readonly: true, value: CTX.shareUrl });
      input.value = CTX.shareUrl;
      linkBox.appendChild(el("div", { class: "row" }, el("div", { class: "grow" }, input),
        el("button", { type: "button", class: "ui-btn primary", onclick: async () => {
          try { await navigator.clipboard.writeText(CTX.shareUrl); toast("Link copied. Paste it in your class group chat.", "success"); }
          catch (_) { input.select(); document.execCommand("copy"); toast("Link copied. Paste it in your class group chat.", "success"); }
        } }, icon("copy-outline"), "Copy"),
        navigator.share ? el("button", { type: "button", class: "ui-btn", onclick: () => navigator.share({ title: deck.title, text: `Study "${deck.title}" with me on PrepSession:`, url: CTX.shareUrl }).catch(() => {}) }, icon("share-social-outline"), "Share") : null));
      linkBox.appendChild(el("p", { class: "hint mt-2" }, "Anyone with the link can study this deck right away, no account needed, and save their own copy. Your review progress stays private. People who sign up through your link count as your invites: you both get extra AI requests once they confirm their email."));
      if (CTX.copies) linkBox.appendChild(el("p", { class: "small ok-text" }, icon("people-outline"), ` ${PS.plural(CTX.copies, "person has", "people have")} added this deck to their library.`));
    };
    toggle.addEventListener("change", async () => {
      try {
        const res = await api.post("api/decks.php", { action: "share", id: deck.id, enabled: toggle.checked });
        CTX.shareUrl = res.url;
        drawLink();
        renderHero();
      } catch (err) {
        toast(err.message, "error");
        toggle.checked = !toggle.checked;
      }
    });
    drawLink();
    modal({
      title: "Share deck",
      body: el("div", { class: "stack" }, el("label", { class: "switch" }, toggle, el("span", { class: "track" }), "Share with a link"), linkBox),
      actions: [{ label: "Done", variant: "primary" }],
    });
  }

  async function duplicateDeck() {
    try {
      const res = await api.post("api/decks.php", { action: "duplicate", id: deck.id });
      location.href = `deck.php?id=${res.id}`;
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function resetProgress() {
    if (!(await confirm({ title: "Reset review progress?", body: "All cards in this deck go back to 'new'. Your cards and content stay.", confirmText: "Reset", danger: true, pic: "recycle" }))) return;
    try {
      await api.post("api/cards.php", { action: "reset_deck", deck_id: deck.id });
      deck.cards.concat(deck.quiz).forEach((c) => Object.assign(c, { state: "new", due_at: null, interval_days: 0, reps: 0, lapses: 0, recall: 0, fsrs: { state: 0, step: null, stability: null, difficulty: null, last_review: null } }));
      render();
      toast("Progress reset.", "success");
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function deleteDeck() {
    if (!(await confirm({ title: `Delete "${deck.title}"?`, body: "This permanently deletes the deck, its cards and review history. Download a backup first if you might want it later.", confirmText: "Delete deck", danger: true }))) return;
    try {
      await api.post("api/decks.php", { action: "delete", id: deck.id });
      location.href = "dashboard.php";
    } catch (err) {
      toast(err.message, "error");
    }
  }

  // ---------------------------------------------------------------------------
  // Tabs
  // ---------------------------------------------------------------------------
  function renderTabs() {
    tabBar.innerHTML = "";
    TABS.forEach((t) => {
      const c = t.count();
      tabBar.appendChild(el("button", {
        class: "tab", role: "tab", type: "button", "aria-selected": String(t.key === tab),
        onclick: () => switchTab(t.key),
      }, icon(t.icon), t.label, c !== null && c !== 0 ? el("span", { class: "count" }, String(c)) : null));
    });
  }

  function switchTab(key) {
    tab = key;
    const url = new URL(location.href);
    url.searchParams.set("tab", key);
    url.searchParams.delete("created");
    history.replaceState(null, "", url);
    renderTabs();
    renderBody();
  }

  function renderBody() {
    if (mm) {
      mm.destroy();
      mm = null;
    }
    body.innerHTML = "";
    ({ cards: renderCards, quiz: renderQuiz, mindmap: renderMindmap, cloze: renderCloze, notes: renderNotes })[tab]();
  }

  // ---------------------------------------------------------------------------
  // Shared card helpers
  // ---------------------------------------------------------------------------
  function stateBadge(c) {
    const recall = c.recall != null && c.state !== "new" ? Math.round(c.recall * 100) : null;
    const tip = recall !== null ? `Predicted recall right now: ${recall}%` : "";
    const struggling = (c.lapses || 0) >= 3 ? el("span", { class: "badge bad", title: `Forgotten ${c.lapses} times: try rewording or splitting it` }, icon("bandage-outline"), "Struggling") : null;
    let main;
    if (c.state === "new") main = el("span", { class: "badge" }, "New");
    else if (isDue(c)) main = el("span", { class: "badge warn", title: tip }, recall !== null ? `Due · ${recall}%` : "Due");
    else if (c.state === "mastered") main = el("span", { class: "badge ok", title: tip }, icon("ribbon-outline"), "Mastered");
    else {
      const days = (Date.parse(c.due_at.replace(" ", "T") + "Z") - Date.now()) / 86400000;
      main = el("span", { class: "badge brand", title: `${tip}${tip ? " · " : ""}Next review in ${fmtInterval(days)}` }, "in " + fmtInterval(Math.max(days, 1 / 1440)));
    }
    return struggling ? el("span", { class: "row", style: { gap: "4px" } }, struggling, main) : main;
  }

  function autoGrow(t) {
    t.style.height = "auto";
    t.style.height = t.scrollHeight + 2 + "px";
  }

  function growingTextarea(value, placeholder, cls = "") {
    const t = el("textarea", { class: "textarea auto " + cls, rows: "1", placeholder });
    t.value = value || "";
    t.addEventListener("input", () => autoGrow(t));
    requestAnimationFrame(() => autoGrow(t));
    return t;
  }

  function deleteCardDeferred(card, list) {
    const idx = list.indexOf(card);
    if (idx < 0) return;
    list.splice(idx, 1);
    renderTabs();
    renderBody();
    renderHero();
    const timer = setTimeout(async () => {
      pendingDeletes.delete(card.id);
      try {
        await api.post("api/cards.php", { action: "delete", id: card.id });
      } catch (err) {
        toast(err.message, "error");
      }
    }, 5000);
    pendingDeletes.set(card.id, timer);
    toast(card.kind === "quiz" ? "Question deleted." : "Card deleted.", "info", {
      duration: 5000, img: "recycle",
      action: { label: "Undo", fn: () => {
        clearTimeout(timer);
        pendingDeletes.delete(card.id);
        list.splice(Math.min(idx, list.length), 0, card);
        renderTabs();
        renderBody();
        renderHero();
      } },
    });
  }

  function emptyState(ic, title, text, actions) {
    return el("div", { class: "panel empty mt-4" }, icon(ic), el("h3", null, title), el("p", null, text), el("div", { class: "row", style: { justifyContent: "center" } }, actions));
  }

  // ---------------------------------------------------------------------------
  // Flashcards
  // ---------------------------------------------------------------------------
  function renderCards() {
    const filters = [["all", "All"], ["due", "Due"], ["new", "New"], ["learning", "Learning"], ["mastered", "Mastered"]];
    const searchInput = el("input", { type: "search", placeholder: "Search cards", "aria-label": "Search cards" });
    searchInput.value = search;
    const seg = el("div", { class: "seg", role: "radiogroup", "aria-label": "Filter cards" },
      filters.map(([k, l]) => el("button", { type: "button", class: filter === k ? "on" : "", "aria-pressed": String(filter === k), onclick: () => { filter = k; renderBody(); } }, l)));

    const listWrap = el("div", { class: "card-list panel" });
    const draw = () => {
      listWrap.innerHTML = "";
      const q = search.trim().toLowerCase();
      const shown = deck.cards.filter((c) => {
        if (q && !(c.front + " " + c.back).toLowerCase().includes(q)) return false;
        if (filter === "due") return isDue(c);
        if (filter === "new") return c.state === "new";
        if (filter === "learning") return c.state === "learning";
        if (filter === "mastered") return c.state === "mastered";
        return true;
      });
      if (!shown.length) {
        listWrap.appendChild(el("div", { class: "empty" }, el("p", null, deck.cards.length ? "No cards match." : "No flashcards yet.")));
        return;
      }
      shown.forEach((c) => listWrap.appendChild(cardRow(c)));
    };
    searchInput.addEventListener("input", () => { search = searchInput.value; draw(); });

    PS.add(body, 
      el("div", { class: "toolbar" },
        el("label", { class: "search-box" }, icon("search-outline"), searchInput),
        seg,
        el("div", { class: "grow" }),
        CTX.aiConfigured ? el("button", { type: "button", class: "ui-btn ai", onclick: () => generateMore("flash") }, icon("sparkles"), "More with AI") : null,
      ),
      addCardForm(),
    );
    if (!deck.cards.length) {
      body.appendChild(el("p", { class: "muted small center mt-4" }, "Add your first card above" + (CTX.aiConfigured && (deck.notes || deck.summary) ? ", or let AI write some from your notes." : ".")));
    } else {
      body.appendChild(listWrap);
      draw();
    }
  }

  function addCardForm() {
    const front = growingTextarea("", "Front: a question or term", "front");
    const back = growingTextarea("", "Back: the answer");
    const add = async () => {
      if (!front.value.trim() || !back.value.trim()) {
        toast("Fill in both sides.", "warn");
        (front.value.trim() ? back : front).focus();
        return;
      }
      btn.classList.add("is-loading");
      try {
        const res = await api.post("api/cards.php", { action: "add", deck_id: deck.id, kind: "flash", items: [{ front: front.value, back: back.value }] });
        deck.cards.push(...res.cards);
        front.value = back.value = "";
        autoGrow(front);
        autoGrow(back);
        renderTabs();
        renderHero();
        const wrap = $(".card-list", body);
        if (wrap) {
          const empty = wrap.querySelector(".empty");
          empty && empty.remove();
          res.cards.forEach((c) => wrap.appendChild(cardRow(c)));
        } else {
          renderBody();
        }
        $(".add-card textarea.front", body)?.focus();
      } catch (err) {
        toast(err.message, "error");
      } finally {
        btn.classList.remove("is-loading");
      }
    };
    [front, back].forEach((t) => t.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); }
    }));
    const btn = el("button", { type: "button", class: "ui-btn primary", onclick: add }, icon("add"), "Add card");
    return el("div", { class: "panel add-card" },
      el("div", { class: "edit-pair" }, front, back),
      el("div", { class: "row between mt-2" }, el("span", { class: "hint" }, el("span", { class: "kbd" }, "Ctrl"), " + ", el("span", { class: "kbd" }, "Enter"), " to add"), btn));
  }

  function cardRow(c) {
    const row = el("div", { class: "card-row" });
    const view = () => {
      row.innerHTML = "";
      PS.add(row, 
        el("div", { class: "card-side front" }, c.front),
        el("div", { class: "card-side back" }, c.back, c.extra ? el("div", { class: "card-extra" }, c.extra) : null),
        el("div", { class: "card-meta" }, stateBadge(c)),
        el("div", { class: "card-actions" },
          el("button", { type: "button", class: "ui-btn icon sm ghost", "aria-label": "Edit card", onclick: edit }, icon("pencil-outline")),
          el("button", { type: "button", class: "ui-btn icon sm ghost", "aria-label": "Delete card", onclick: () => deleteCardDeferred(c, deck.cards) }, icon("trash-outline"))),
      );
    };
    const edit = () => {
      const f = growingTextarea(c.front, "Front", "front");
      const b = growingTextarea(c.back, "Back");
      const save = async () => {
        if (!f.value.trim() || !b.value.trim()) { toast("Both sides need text.", "warn"); return; }
        try {
          const res = await api.post("api/cards.php", { action: "update", id: c.id, front: f.value, back: b.value, extra: c.extra });
          Object.assign(c, res.card);
          view();
        } catch (err) {
          toast(err.message, "error");
        }
      };
      [f, b].forEach((t) => t.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
        if (e.key === "Escape") view();
      }));
      row.innerHTML = "";
      PS.add(row, el("div", { class: "edit-pair grow" }, f, b),
        el("div", { class: "card-actions" },
          el("button", { type: "button", class: "ui-btn sm primary", onclick: save }, "Save"),
          el("button", { type: "button", class: "ui-btn sm ghost", onclick: view }, "Cancel")));
      f.focus();
    };
    view();
    return row;
  }

  // ---------------------------------------------------------------------------
  // Quiz
  // ---------------------------------------------------------------------------
  function renderQuiz() {
    PS.add(body, 
      el("div", { class: "toolbar" },
        el("p", { class: "soft small grow" }, "Questions you miss in a session come back sooner, so your weak spots get the most practice."),
        CTX.aiConfigured ? el("button", { type: "button", class: "ui-btn ai", onclick: () => generateMore("quiz") }, icon("sparkles"), "More with AI") : null,
      ),
      addQuizForm(),
    );
    if (deck.quiz.length) {
      const list = el("div", { class: "card-list panel" });
      deck.quiz.forEach((q, i) => list.appendChild(quizRow(q, i)));
      body.appendChild(list);
    }
  }

  function addQuizForm() {
    let type = "mcq";
    const question = growingTextarea("", "Question", "front");
    const answer = el("input", { class: "input", placeholder: "Answer" });
    const choices = [0, 1, 2, 3].map((i) => el("input", { class: "input", placeholder: i === 0 ? "Correct answer" : `Wrong option ${i}` }));
    const explanation = el("input", { class: "input", placeholder: "Explanation (optional, shown after answering)" });
    const typeArea = el("div");
    const drawType = () => {
      typeArea.innerHTML = "";
      if (type === "mcq") PS.add(typeArea, el("div", { class: "grid cols-2", style: { gap: "8px" } }, choices.map((c, i) => el("div", { class: "choice-input" + (i === 0 ? " correct" : "") }, icon(i === 0 ? "checkmark-circle" : "close-circle-outline"), c))));
      else PS.add(typeArea, answer);
    };
    const seg = el("div", { class: "seg" },
      el("button", { type: "button", class: "on", onclick: (e) => { type = "mcq"; seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); drawType(); } }, "Multiple choice"),
      el("button", { type: "button", onclick: (e) => { type = "short"; seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); drawType(); } }, "Short answer"));
    drawType();
    const btn = el("button", { type: "button", class: "ui-btn primary", onclick: async () => {
      const item = { question: question.value, explanation: explanation.value };
      if (type === "mcq") {
        const opts = choices.map((c) => c.value.trim()).filter(Boolean);
        if (opts.length < 2 || !choices[0].value.trim()) { toast("Add the correct answer and at least one wrong option.", "warn"); return; }
        item.answer = choices[0].value.trim();
        item.choices = window.PS.shuffle(opts);
      } else {
        item.answer = answer.value;
      }
      if (!item.question.trim() || !String(item.answer).trim()) { toast("Add a question and an answer.", "warn"); return; }
      btn.classList.add("is-loading");
      try {
        const res = await api.post("api/cards.php", { action: "add", deck_id: deck.id, kind: "quiz", items: [item] });
        deck.quiz.push(...res.cards);
        renderTabs();
        renderBody();
        renderHero();
        toast("Question added.", "success");
      } catch (err) {
        toast(err.message, "error");
      } finally {
        btn.classList.remove("is-loading");
      }
    } }, icon("add"), "Add question");
    return el("details", { class: "panel add-card", open: !deck.quiz.length },
      el("summary", null, icon("add-circle-outline"), "Add a question"),
      el("div", { class: "stack mt-3" }, seg, question, typeArea, explanation, el("div", { class: "row end" }, btn)));
  }

  function quizRow(q, i) {
    return el("div", { class: "card-row quiz-row" },
      el("span", { class: "edit-num" }, String(i + 1)),
      el("div", { class: "grow stack", style: { gap: "6px" } },
        el("div", { class: "quiz-q" }, q.front),
        q.choices.length
          ? el("div", { class: "quiz-choices" }, q.choices.map((ch) => el("span", { class: "quiz-choice" + (ch === q.back ? " correct" : "") }, ch === q.back ? icon("checkmark") : null, ch)))
          : el("div", { class: "quiz-choices" }, el("span", { class: "badge info" }, "Short answer"), el("span", { class: "quiz-choice correct" }, icon("checkmark"), q.back)),
        q.extra ? el("div", { class: "card-extra" }, q.extra) : null),
      el("div", { class: "card-meta" }, stateBadge(q)),
      el("div", { class: "card-actions" },
        el("button", { type: "button", class: "ui-btn icon sm ghost", "aria-label": "Edit question", onclick: () => editQuiz(q) }, icon("pencil-outline")),
        el("button", { type: "button", class: "ui-btn icon sm ghost", "aria-label": "Delete question", onclick: () => deleteCardDeferred(q, deck.quiz) }, icon("trash-outline"))));
  }

  function editQuiz(q) {
    const question = el("textarea", { class: "textarea", rows: "2" });
    question.value = q.front;
    const answer = el("input", { class: "input" });
    answer.value = q.back;
    const choiceInputs = q.choices.map((ch) => { const i = el("input", { class: "input" }); i.value = ch; return i; });
    let correctIdx = Math.max(0, q.choices.indexOf(q.back));
    const radios = choiceInputs.map((inp, j) => {
      const r = el("input", { type: "radio", name: "eqc" });
      r.checked = j === correctIdx;
      r.addEventListener("change", () => (correctIdx = j));
      return el("label", { class: "choice-edit" }, r, inp);
    });
    const explanation = el("input", { class: "input" });
    explanation.value = q.extra || "";
    modal({
      title: "Edit question", size: "lg",
      body: el("div", { class: "stack" },
        el("div", { class: "field" }, el("label", null, "Question"), question),
        q.choices.length ? el("div", { class: "field" }, el("span", { class: "label" }, "Options (select the correct one)"), radios) : el("div", { class: "field" }, el("label", null, "Answer"), answer),
        el("div", { class: "field" }, el("label", null, "Explanation"), explanation)),
      actions: [
        { label: "Cancel" },
        { label: "Save", variant: "primary", onClick: async () => {
          const payload = { action: "update", id: q.id, front: question.value, extra: explanation.value };
          if (q.choices.length) {
            payload.choices = choiceInputs.map((i) => i.value.trim()).filter(Boolean);
            payload.back = choiceInputs[correctIdx].value.trim();
          } else {
            payload.back = answer.value;
          }
          try {
            const res = await api.post("api/cards.php", payload);
            Object.assign(q, res.card);
            renderBody();
          } catch (err) {
            toast(err.message, "error");
            return false;
          }
        } },
      ],
    });
  }

  // ---------------------------------------------------------------------------
  // AI: generate more
  // ---------------------------------------------------------------------------
  function generateMore(kind) {
    if (!deck.notes && !deck.summary && !deck.cards.length && !deck.quiz.length) {
      toast("Add notes on the Notes tab first so the AI has material to work from.", "warn");
      switchTab("notes");
      return;
    }
    const noun = { flash: "flashcards", quiz: "quiz questions", cloze: "fill-in-the-blank passages" }[kind];
    let count = 10;
    const seg = el("div", { class: "seg" }, [5, 10, 20].map((n) => el("button", { type: "button", class: n === count ? "on" : "", onclick: (e) => { count = n; seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); } }, String(n))));
    const out = el("div", { class: "stack" });
    let items = null;
    const m = modal({
      title: `Generate more ${noun}`, size: "lg",
      body: el("div", { class: "stack" },
        el("p", null, `The AI reads this deck's notes and writes new ${noun} that don't repeat what you already have.`),
        el("div", { class: "row" }, el("span", { class: "label" }, "How many?"), seg),
        out),
      actions: [
        { label: "Cancel" },
        { label: "Generate", variant: "primary", onClick: async (e) => {
          const btn = e.currentTarget;
          if (items) {
            const chosen = items.filter((it) => it._keep);
            if (!chosen.length) { toast("Tick at least one item to add.", "warn"); return false; }
            btn.classList.add("is-loading");
            try {
              if (kind === "cloze") {
                deck.cloze.push(...chosen.map(({ _keep, ...c }) => c));
                await api.post("api/decks.php", { action: "update", id: deck.id, fields: { cloze: deck.cloze } });
              } else {
                const res = await api.post("api/cards.php", { action: "add", deck_id: deck.id, kind, items: chosen.map(({ _keep, ...c }) => c) });
                (kind === "quiz" ? deck.quiz : deck.cards).push(...res.cards);
              }
              toast(`Added ${chosen.length} ${noun}.`, "success");
              renderTabs();
              renderBody();
              renderHero();
            } catch (err) {
              toast(err.message, "error");
              btn.classList.remove("is-loading");
              return false;
            }
            return;
          }
          btn.classList.add("is-loading");
          out.innerHTML = "";
          out.appendChild(el("div", { class: "row soft small" }, el("span", { class: "spinner" }), "Writing new " + noun + "…"));
          try {
            const res = await api.post("api/ai.php", { action: "more", deck_id: deck.id, kind, count });
            items = res.items.map((it) => ({ ...it, _keep: true }));
            out.innerHTML = "";
            if (!items.length) {
              out.appendChild(el("p", { class: "muted" }, "The AI didn't find anything new to add. Try adding more notes."));
              items = null;
            } else {
              out.appendChild(el("p", { class: "small soft" }, "Untick anything you don't want, then add them to the deck."));
              items.forEach((it) => {
                const cb = el("input", { type: "checkbox" });
                cb.checked = true;
                cb.addEventListener("change", () => (it._keep = cb.checked));
                const text = kind === "cloze" ? it.text : `${it.front} → ${it.back}`;
                out.appendChild(el("label", { class: "pick-row" }, cb, el("span", null, text)));
              });
              btn.textContent = `Add to deck`;
            }
          } catch (err) {
            out.innerHTML = "";
            out.appendChild(el("div", { class: "callout bad" }, icon("alert-circle-outline"), el("div", null, err.message)));
          } finally {
            btn.classList.remove("is-loading");
          }
          return false;
        } },
      ],
    });
    return m;
  }

  // ---------------------------------------------------------------------------
  // Mind map
  // ---------------------------------------------------------------------------
  function renderMindmap() {
    const recallToggle = el("input", { type: "checkbox" });
    const progress = el("span", { class: "soft small" });
    const host = el("div", { class: "mm-host" });
    const addInput = el("input", { class: "input", placeholder: hasMindmap() ? "Add an idea (select a node first to attach it)" : "Central topic, e.g. " + deck.title, maxlength: "200" });

    const toolbar = el("div", { class: "toolbar" },
      el("label", { class: "switch" }, recallToggle, el("span", { class: "track" }), "Recall mode"),
      progress,
      el("div", { class: "grow" }),
      CTX.aiConfigured ? el("button", { type: "button", class: "ui-btn ai sm", onclick: aiMindmap }, icon("sparkles"), hasMindmap() ? "Regenerate with AI" : "Generate with AI") : null,
      el("button", { type: "button", class: "ui-btn sm", onclick: () => mm && mm.exportPng(slug(deck.title) + "-mindmap.png") }, icon("image-outline"), "Export PNG"),
      el("button", { type: "button", class: "ui-btn sm danger-ghost", onclick: async () => {
        if (!mm || !mm.size) return;
        if (await confirm({ title: "Clear the whole mind map?", confirmText: "Clear", danger: true })) mm.clear();
      } }, icon("trash-outline"), "Clear"),
    );
    const addRow = el("form", { class: "row mt-3", onsubmit: (e) => {
      e.preventDefault();
      const v = addInput.value.trim();
      if (!v || !mm) return;
      mm.addNode(v, mm.selected);
      addInput.value = "";
      addInput.placeholder = "Add an idea (select a node first to attach it)";
    } }, el("div", { class: "grow" }, addInput), el("button", { type: "submit", class: "ui-btn primary" }, icon("add"), "Add"));

    PS.add(body, 
      toolbar,
      el("p", { class: "hint", style: { margin: "4px 0 10px" } }, "Double-click to edit · drag the dot on a node's edge to connect · select a node and press Tab for a child, Enter for a sibling · right-click for more."),
      host, addRow);

    requestAnimationFrame(() => {
      mm = Mindmap.create(host, {
        data: deck.mindmap,
        editable: true,
        onChange: (d) => saveField("mindmap", d),
        onReveal: (n, total) => (progress.textContent = `${n} / ${total} recalled`),
      });
      if (deck.mindmap && deck.mindmap.tree) {
        // Persist the auto-layout so edits have stable positions.
        saveField("mindmap", mm.getData());
      }
    });
    recallToggle.addEventListener("change", () => {
      mm.setRecallMode(recallToggle.checked);
      progress.textContent = recallToggle.checked ? `0 / ${mm.size - 1} recalled · click a node to reveal it` : "";
      addRow.hidden = recallToggle.checked;
    });
  }

  async function aiMindmap(e) {
    if (hasMindmap() && !(await confirm({ title: "Replace your mind map?", body: "The AI will build a fresh map from this deck's notes. Your current map will be replaced.", confirmText: "Replace" }))) return;
    const btn = e.currentTarget;
    btn.classList.add("is-loading");
    try {
      const res = await api.post("api/ai.php", { action: "more", deck_id: deck.id, kind: "mindmap" });
      deck.mindmap = res.items;
      renderTabs();
      renderBody();
      toast("Mind map generated.", "success");
    } catch (err) {
      toast(err.message, "error");
      btn.classList.remove("is-loading");
    }
  }

  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "deck";

  // ---------------------------------------------------------------------------
  // Fill in the blanks
  // ---------------------------------------------------------------------------
  function renderCloze() {
    const saveCloze = () => saveField("cloze", deck.cloze);
    PS.add(body, el("div", { class: "toolbar" },
      el("p", { class: "soft small grow" }, "Wrap the words to hide in double braces, or select words and press \"Make blank\"."),
      el("button", { type: "button", class: "ui-btn", onclick: () => { deck.cloze.unshift({ id: Math.random().toString(36).slice(2, 10), text: "" }); renderTabs(); renderBody(); $(".cloze-edit textarea", body)?.focus(); } }, icon("add"), "Add passage"),
      CTX.aiConfigured ? el("button", { type: "button", class: "ui-btn ai", onclick: () => generateMore("cloze") }, icon("sparkles"), "More with AI") : null,
    ));
    if (!deck.cloze.length) {
      body.appendChild(emptyState("create-outline", "No passages yet", "Add a passage, or go to Notes, select a sentence, and turn it into a fill-in-the-blank.", [
        el("button", { type: "button", class: "ui-btn soft", onclick: () => switchTab("notes") }, icon("document-text-outline"), "Open notes"),
      ]));
      return;
    }
    const list = el("div", { class: "stack" });
    deck.cloze.forEach((c, i) => {
      const preview = el("div", { class: "cloze-preview" });
      const draw = () => {
        preview.innerHTML = "";
        const parts = parseCloze(c.text);
        if (!parts.some((p) => p.blank)) preview.appendChild(el("span", { class: "muted small" }, "No blanks yet. Select a word above and press \"Make blank\"."));
        parts.forEach((p) => preview.appendChild(p.blank ? el("span", { class: "cloze-chip" }, p.blank) : document.createTextNode(p.text)));
      };
      const ta = growingTextarea(c.text, "Write or paste a passage, then blank out key terms");
      ta.addEventListener("input", () => { c.text = ta.value; draw(); if (/\{\{[^{}]+\}\}/.test(c.text)) saveCloze(); });
      const blankBtn = el("button", { type: "button", class: "ui-btn sm soft", onclick: () => {
        const { selectionStart: a, selectionEnd: b } = ta;
        const sel = ta.value.slice(a, b).trim();
        if (!sel) { toast("Select a word or phrase in the passage first.", "warn"); ta.focus(); return; }
        if (/[{}]/.test(sel)) return;
        const lead = ta.value.slice(a, b).match(/^\s*/)[0];
        const trail = ta.value.slice(a, b).match(/\s*$/)[0];
        ta.value = ta.value.slice(0, a) + lead + "{{" + sel + "}}" + trail + ta.value.slice(b);
        c.text = ta.value;
        autoGrow(ta);
        draw();
        saveCloze();
      } }, icon("remove-outline"), "Make blank");
      draw();
      list.appendChild(el("div", { class: "panel pad cloze-edit" },
        el("div", { class: "row between", style: { marginBottom: "8px" } },
          el("span", { class: "eyebrow" }, `Passage ${i + 1}`),
          el("div", { class: "row" }, blankBtn,
            el("button", { type: "button", class: "ui-btn icon sm ghost", "aria-label": "Delete passage", onclick: () => {
              const removed = deck.cloze.splice(i, 1)[0];
              saveCloze();
              renderTabs();
              renderBody();
              toast("Passage deleted.", "info", { img: "recycle", action: { label: "Undo", fn: () => { deck.cloze.splice(i, 0, removed); saveCloze(); renderTabs(); renderBody(); } } });
            } }, icon("trash-outline")))),
        ta, preview));
    });
    body.appendChild(list);
  }

  // ---------------------------------------------------------------------------
  // Notes + summary
  // ---------------------------------------------------------------------------
  function renderNotes() {
    const summary = el("textarea", { class: "textarea", rows: "5", placeholder: "- Key takeaway one\n- Key takeaway two", maxlength: "6000" });
    summary.value = deck.summary || "";
    summary.addEventListener("input", () => saveField("summary", summary.value));
    const notes = el("textarea", { class: "textarea notes-area", rows: "20", placeholder: "Paste or write your notes for this topic. They power Speed Notes, the Feynman technique, and \"generate more\".", maxlength: "120000" });
    notes.value = deck.notes || "";
    const counter = el("span", { class: "hint" }, notes.value.length.toLocaleString() + " characters");
    notes.addEventListener("input", () => {
      counter.textContent = notes.value.length.toLocaleString() + " characters";
      saveField("notes", notes.value);
    });
    const toPassage = el("button", { type: "button", class: "ui-btn sm soft", onclick: () => {
      const sel = notes.value.slice(notes.selectionStart, notes.selectionEnd).trim();
      if (!sel) { toast("Select a sentence or two in your notes first.", "warn"); notes.focus(); return; }
      deck.cloze.unshift({ id: Math.random().toString(36).slice(2, 10), text: sel.slice(0, 3000) });
      saveField("cloze", deck.cloze);
      toast("Passage created. Now blank out the key words.", "success");
      switchTab("cloze");
    } }, icon("create-outline"), "Selection → fill-in-the-blank");

    PS.add(body, 
      el("div", { class: "grid notes-grid" },
        el("div", { class: "panel pad stack" },
          el("div", { class: "row between" }, el("h3", { class: "section-title", style: { margin: 0 } }, icon("document-text-outline"), "Notes"), toPassage),
          notes, counter),
        el("div", { class: "panel pad stack" },
          el("h3", { class: "section-title", style: { margin: 0 } }, icon("bulb-outline"), "Key takeaways"),
          el("p", { class: "hint" }, "One point per line. Shown before sessions as a quick primer."),
          summary,
          deck.summary ? el("div", { class: "summary-box" }, bulletList(deck.summary)) : null)),
    );
  }

  // ---------------------------------------------------------------------------
  render();
  if (CTX.created) {
    toast(deck.source === "ai" ? "Deck saved. Ready when you are." : "Deck created. Add some cards to get started.", "success");
  }
})();
