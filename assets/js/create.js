/**
 * create.php: new deck from AI, scratch, or import.
 *
 * AI flow: files + notes → api/ai.php (generate) → editable review stage →
 * api/decks.php (create). Generated drafts are cached in localStorage until
 * saved, so a refresh or accidental navigation never wastes an AI generation.
 */
(function () {
  "use strict";
  const { el, icon, $, $$, api, toast, store, plural, confirm, Mindmap, parseCloze } = window.PS;
  const CTX = window.CREATE_CTX || {};
  const DRAFT_KEY = "ps_ai_draft_" + (window.PREP.user ? window.PREP.user.id : 0);
  const COLORS = ["sage", "ocean", "plum", "amber", "rose", "teal", "slate", "sand"];
  const MAX_FILES = 8;
  const MAX_MB = window.PREP.uploadMaxMb || 20;
  const MAX_BYTES = MAX_MB * 1024 * 1024; // per file, and for all files together

  let files = [];
  let preview = null; // the deck being reviewed
  let mm = null; // mind map editor in the review stage
  let dirty = false;

  // ---------------------------------------------------------------------------
  // Mode tabs
  // ---------------------------------------------------------------------------
  $$('#createStage .tab[data-mode]').forEach((tab) =>
    tab.addEventListener("click", () => {
      const mode = tab.dataset.mode;
      $$('#createStage .tab[data-mode]').forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
      $$(".mode-panel").forEach((p) => (p.hidden = p.dataset.panel !== mode));
      history.replaceState(null, "", "?mode=" + mode + (CTX.then ? "&then=" + CTX.then : ""));
    }),
  );

  // ---------------------------------------------------------------------------
  // AI: files + notes
  // ---------------------------------------------------------------------------
  const dropzone = $("#dropzone");
  const fileInput = $("#fileInput");
  const fileList = $("#fileList");
  const notesInput = $("#notesInput");

  function fileIcon(f) {
    const n = f.name.toLowerCase();
    if (n.endsWith(".pdf")) return "document-text-outline";
    if (/\.(png|jpe?g|webp|heic|heif)$/.test(n)) return "image-outline";
    if (n.endsWith(".pptx")) return "easel-outline";
    if (n.endsWith(".docx")) return "document-outline";
    return "reader-outline";
  }
  const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");

  function addFiles(list) {
    for (const f of list) {
      if (files.length >= MAX_FILES) {
        toast(`You can upload up to ${MAX_FILES} files at once.`, "warn");
        break;
      }
      if (f.size > MAX_BYTES) {
        toast(`"${f.name}" is over ${MAX_MB} MB. Try a smaller file, or split it into parts.`, "error");
        continue;
      }
      if (files.reduce((n, x) => n + x.size, 0) + f.size > MAX_BYTES) {
        toast(`Your files add up to more than ${MAX_MB} MB. Put "${f.name}" in a separate deck.`, "error");
        continue;
      }
      if (/\.(ppt|doc|key|pages)$/i.test(f.name)) {
        toast(`"${f.name}" uses an older format. Save it as .pptx, .docx or PDF, then add it again.`, "error");
        continue;
      }
      if (!files.some((x) => x.name === f.name && x.size === f.size)) files.push(f);
    }
    renderFiles();
  }

  function renderFiles() {
    fileList.innerHTML = "";
    files.forEach((f, i) =>
      fileList.appendChild(el("div", { class: "file-item" },
        icon(fileIcon(f)),
        el("span", { class: "grow" }, f.name),
        el("span", { class: "muted tiny" }, fmtSize(f.size)),
        el("button", { type: "button", class: "ui-btn icon sm ghost", "aria-label": `Remove ${f.name}`, onclick: () => { files.splice(i, 1); renderFiles(); } }, icon("close")),
      )),
    );
  }

  // ---------------------------------------------------------------------------
  // Guests: everything is visible; uploading, generating and saving ask for a
  // free account. What they typed is kept and restored after they sign up.
  // ---------------------------------------------------------------------------
  const GUEST = !!CTX.guest;
  const GUEST_KEY = "ps_guest_create";
  const val = (sel) => ($(sel) ? $(sel).value : "");
  function guestGate(mode, message) {
    store.set(GUEST_KEY, {
      t: Date.now(), mode, hadFiles: files.length > 0,
      notes: val("#notesInput"), title: val("#titleInput"), focus: val("#focusInput"),
      mTitle: val("#mTitle"), mSubject: val("#mSubject"), mNotes: val("#mNotes"), iTitle: val("#iTitle"), iText: val("#iText"),
    });
    window.openAuthModal(true, { message, next: `create.php?mode=${mode}&restore=1` });
  }
  if (GUEST) {
    const UPLOAD_MSG = "Create a free account to upload your notes. PDFs, slides, Word docs and photos of handwritten notes all work, and anything you've typed will be waiting.";
    dropzone && dropzone.addEventListener("click", (e) => { e.preventDefault(); guestGate("ai", UPLOAD_MSG); }, true);
    dropzone && dropzone.addEventListener("drop", (e) => { e.preventDefault(); e.stopImmediatePropagation(); dropzone.classList.remove("drag"); guestGate("ai", UPLOAD_MSG); }, true);
    $(".file-btn") && $(".file-btn").addEventListener("click", (e) => { e.preventDefault(); guestGate("import", "Create a free account to import cards from a file."); }, true);
    [["#aiForm", "ai", "Create a free account to turn your notes into flashcards, a quiz, a mind map and fill-in-the-blanks. Your notes will be waiting."],
     ["#manualForm", "manual", "Create a free account to save your deck and study it with spaced repetition. What you've typed will be waiting."],
     ["#importForm", "import", "Create a free account to import this deck. What you've pasted will be waiting."]].forEach(([sel, mode, msg]) => {
      $(sel) && $(sel).addEventListener("submit", (e) => { e.preventDefault(); e.stopImmediatePropagation(); guestGate(mode, msg); }, true);
    });
  } else if (new URLSearchParams(location.search).get("restore")) requestAnimationFrame(() => {
    // After the rest of this script has wired its inputs, so counters update.
    const saved = store.get(GUEST_KEY, null);
    if (saved && Date.now() - (saved.t || 0) < 7 * 86400000) {
      [["#notesInput", saved.notes], ["#titleInput", saved.title], ["#focusInput", saved.focus], ["#mTitle", saved.mTitle], ["#mSubject", saved.mSubject], ["#mNotes", saved.mNotes], ["#iTitle", saved.iTitle], ["#iText", saved.iText]]
        .forEach(([sel, v]) => { if (v && $(sel)) { $(sel).value = v; $(sel).dispatchEvent(new Event("input", { bubbles: true })); } });
      toast(saved.hadFiles ? "Welcome! Your notes are back. Attach your files again, then generate." : "Welcome! Your notes are back where you left them.", "success");
    }
    store.remove(GUEST_KEY);
    history.replaceState(null, "", location.pathname + location.search.replace(/[?&]restore=1/, "").replace(/^&/, "?"));
  });

  if (dropzone) {
    fileInput.addEventListener("change", () => {
      addFiles(fileInput.files);
      fileInput.value = "";
    });
    ["dragenter", "dragover"].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("drag"); }));
    ["dragleave", "drop"].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove("drag"); }));
    dropzone.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));
    // Paste an image (e.g. a screenshot of notes) anywhere on the page.
    document.addEventListener("paste", (e) => {
      if ($('.mode-panel[data-panel="ai"]').hidden) return;
      const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
      if (imgs.length) {
        e.preventDefault();
        addFiles(imgs.map((f, i) => new File([f], f.name && f.name !== "image.png" ? f.name : `pasted-image-${Date.now()}-${i}.png`, { type: f.type })));
        toast("Image added from clipboard.", "success");
      }
    });
    notesInput.addEventListener("input", () => {
      $("#notesCount").textContent = notesInput.value.length.toLocaleString() + " characters";
    });
  }

  // ---------------------------------------------------------------------------
  // AI: generate
  // ---------------------------------------------------------------------------
  let abortCtl = null;

  $("#aiForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const notes = notesInput.value.trim();
    if (!notes && !files.length) {
      toast("Add some notes or upload a file first.", "warn");
      notesInput.focus();
      return;
    }
    const outputs = $$('input[name="outputs"]:checked').map((c) => c.value);
    if (!outputs.length) {
      toast("Pick at least one thing to generate.", "warn");
      return;
    }
    const fd = new FormData();
    fd.append("action", "generate");
    fd.append("notes", notes);
    fd.append("title", $("#titleInput").value.trim());
    fd.append("outputs", outputs.join(","));
    fd.append("amount", $('input[name="amount"]:checked').value);
    fd.append("difficulty", $('input[name="difficulty"]:checked').value);
    fd.append("focus", $("#focusInput").value.trim());
    files.forEach((f) => fd.append("files[]", f, f.name));

    abortCtl = new AbortController();
    showOverlay(outputs, files.length > 0);
    try {
      const res = await api.upload("api/ai.php", fd, (p) => setUploadProgress(p), abortCtl.signal);
      hideOverlay();
      if (res.trial_left != null) {
        $("#quotaHint").textContent = res.trial_left
          ? `${res.trial_left} free AI deck${res.trial_left === 1 ? "" : "s"} left before you confirm your email`
          : "That was your last free AI deck. Confirm your email to keep making them.";
        if (!res.trial_left) $("#generateBtn").disabled = true;
      } else if (CTX.aiConfigured && res.remaining != null) $("#quotaHint").textContent = `${res.remaining} of ${CTX.limit} AI requests left today`;
      preview = { ...res.preview, color: COLORS[Math.floor(Math.random() * COLORS.length)], source: "ai" };
      saveDraft();
      showReview();
      window.PS.chime("done");
    } catch (err) {
      hideOverlay();
      if (err.status !== -1) toast(err.message, "error", { duration: 9000 });
    }
  });

  // ---- progress overlay ----
  const overlay = $("#genOverlay");
  let stepTimer = null;

  function showOverlay(outputs, hasFiles) {
    const labels = { flashcards: "Writing flashcards", quiz: "Building quiz questions", mindmap: "Mapping how ideas connect", cloze: "Creating fill-in-the-blanks" };
    const steps = [hasFiles ? "Reading your files" : "Reading your notes", "Finding the key ideas", ...outputs.map((o) => labels[o]), "Checking everything against your notes"];
    const list = $("#genSteps");
    list.innerHTML = "";
    steps.forEach((s) => list.appendChild(el("li", null, el("span", { class: "gen-dot" }), s)));
    $("#genUploadBar").hidden = !hasFiles;
    setUploadProgress(0);
    overlay.hidden = false;
    document.body.classList.add("modal-open");
    let i = 0;
    const tick = () => {
      $$("li", list).forEach((li, j) => {
        li.className = j < i ? "done" : j === i ? "active" : "";
      });
      $("#genStep").textContent = steps[i] + "…";
      if (i < steps.length - 1) i++;
    };
    tick();
    stepTimer = setInterval(tick, 5500);
  }

  function setUploadProgress(p) {
    const bar = $("#genUploadBar span");
    if (bar) bar.style.width = Math.round(p * 100) + "%";
    if (p >= 1) $("#genSub").textContent = "Files uploaded. The AI is building your deck. This usually takes 15 to 60 seconds.";
  }

  function hideOverlay() {
    clearInterval(stepTimer);
    overlay.hidden = true;
    document.body.classList.remove("modal-open");
  }

  $("#genCancel")?.addEventListener("click", () => {
    abortCtl && abortCtl.abort();
    hideOverlay();
    toast("Generation cancelled.");
  });

  // ---------------------------------------------------------------------------
  // Draft persistence
  // ---------------------------------------------------------------------------
  function saveDraft() {
    if (!preview) return;
    if (mm) preview.mindmap = mm.getData();
    store.set(DRAFT_KEY, { preview, savedAt: Date.now() });
  }
  const saveDraftSoon = window.PS.debounce(saveDraft, 600);

  function markDirty() {
    dirty = true;
    saveDraftSoon();
  }

  (function offerDraft() {
    // Content a guest created before signing up is kept under the guest key; adopt it.
    const guest = store.get("ps_ai_draft_0");
    if (guest && DRAFT_KEY !== "ps_ai_draft_0" && !store.get(DRAFT_KEY)) {
      store.set(DRAFT_KEY, guest);
      store.remove("ps_ai_draft_0");
    }
    const d = store.get(DRAFT_KEY);
    if (!d || !d.preview || Date.now() - d.savedAt > 3 * 86400000) return;
    const banner = $("#draftBanner");
    banner.classList.remove("hidden");
    if (d.preview.source !== "ai") banner.querySelector(".grow").firstChild.textContent = "You have unsaved study material from a session ";
    $("#draftWhen").textContent = "from " + window.PS.timeAgo(new Date(d.savedAt).toISOString().replace("T", " ").slice(0, 19));
    $("#draftRestore").onclick = () => {
      preview = d.preview;
      banner.classList.add("hidden");
      showReview();
    };
    $("#draftDiscard").onclick = () => {
      store.remove(DRAFT_KEY);
      banner.classList.add("hidden");
    };
  })();

  window.addEventListener("beforeunload", (e) => {
    if (preview && dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  // ---------------------------------------------------------------------------
  // Review stage (edit AI output before saving)
  // ---------------------------------------------------------------------------
  function autoGrow(t) {
    t.style.height = "auto";
    t.style.height = t.scrollHeight + 2 + "px";
  }

  function textarea(value, placeholder, onInput, cls = "") {
    const t = el("textarea", { class: "textarea auto " + cls, rows: "1", placeholder });
    t.value = value || "";
    t.addEventListener("input", () => {
      autoGrow(t);
      onInput(t.value);
      markDirty();
    });
    requestAnimationFrame(() => autoGrow(t));
    return t;
  }

  function showReview() {
    $("#createStage").hidden = true;
    $(".create-page > .page-head").hidden = true;
    $("#draftBanner").classList.add("hidden");
    const stage = $("#reviewStage");
    stage.hidden = false;
    stage.innerHTML = "";
    preview.cards = preview.cards || [];
    preview.quiz = preview.quiz || [];
    preview.cloze = preview.cloze || [];
    mm = null;

    // ---- header ----
    const title = el("input", { class: "input title-input", maxlength: "120", "aria-label": "Deck title" });
    title.value = preview.title || "";
    title.addEventListener("input", () => { preview.title = title.value; markDirty(); });
    const subject = el("input", { class: "input", maxlength: "80", placeholder: "Subject", "aria-label": "Subject", style: { maxWidth: "220px" } });
    subject.value = preview.subject || "";
    subject.addEventListener("input", () => { preview.subject = subject.value; markDirty(); });
    const swatches = el("div", { class: "swatches" }, COLORS.map((c) => {
      const input = el("input", { type: "radio", name: "pColor", value: c });
      input.checked = preview.color === c;
      input.addEventListener("change", () => { preview.color = c; markDirty(); });
      return el("label", { class: "swatch c-" + c, title: c }, input, el("span", { class: "sr-only" }, c));
    }));

    const summaryView = el("div", { class: "summary-view" }, window.PS.bulletList(preview.summary));
    stage.appendChild(el("div", { class: "panel pad review-head" },
      el("div", { class: "row between", style: { alignItems: "flex-start" } },
        el("div", { class: "grow stack", style: { gap: "8px" } },
          el("span", { class: "eyebrow" }, icon("sparkles"), " AI draft · review and edit before saving"),
          title,
          el("div", { class: "row" }, subject, swatches),
        ),
        el("div", { class: "row" },
          el("button", { type: "button", class: "ui-btn ghost", onclick: startOver }, icon("refresh"), "Start over"),
        ),
      ),
      preview.summary ? el("div", { class: "summary-box mt-4" }, el("div", { class: "label" }, "Key takeaways"), summaryView) : null,
    ));

    // ---- tabs ----
    const tabs = [
      ["cards", "Flashcards", "albums-outline", () => preview.cards.length],
      ["quiz", "Quiz", "help-circle-outline", () => preview.quiz.length],
      ["mindmap", "Mind map", "git-network-outline", () => (preview.mindmap ? "✓" : 0)],
      ["cloze", "Fill in the blanks", "create-outline", () => preview.cloze.length],
      ["notes", "Notes", "document-text-outline", () => null],
    ];
    const tabBar = el("div", { class: "tabs mt-5", role: "tablist" });
    const body = el("div", { class: "review-body" });
    let current = tabs.find((t) => { const c = t[3](); return c !== 0 && c !== null; })?.[0] || "notes";

    function renderTabs() {
      tabBar.innerHTML = "";
      tabs.forEach(([key, label, ic, count]) => {
        const c = count();
        tabBar.appendChild(el("button", { class: "tab", role: "tab", type: "button", "aria-selected": String(key === current), onclick: () => { current = key; renderTabs(); renderBody(); } },
          icon(ic), label, c !== null ? el("span", { class: "count" }, String(c)) : null));
      });
      updateSaveBar();
    }

    function renderBody() {
      if (mm && current !== "mindmap") {
        preview.mindmap = mm.getData();
        mm.destroy();
        mm = null;
      }
      body.innerHTML = "";
      ({ cards: renderCards, quiz: renderQuiz, mindmap: renderMindmap, cloze: renderCloze, notes: renderNotes })[current]();
    }

    // ---- flashcards ----
    function renderCards() {
      const list = el("div", { class: "edit-list" });
      preview.cards.forEach((c, i) => {
        list.appendChild(el("div", { class: "edit-row" },
          el("span", { class: "edit-num" }, String(i + 1)),
          el("div", { class: "edit-pair" },
            textarea(c.front, "Front (question / term)", (v) => (c.front = v), "front"),
            textarea(c.back, "Back (answer)", (v) => (c.back = v)),
          ),
          el("button", { type: "button", class: "ui-btn icon sm ghost", "aria-label": "Remove card", onclick: () => { preview.cards.splice(i, 1); markDirty(); renderTabs(); renderBody(); } }, icon("trash-outline")),
        ));
      });
      body.appendChild(list);
      body.appendChild(el("button", { type: "button", class: "ui-btn soft mt-3", onclick: () => { preview.cards.push({ front: "", back: "" }); markDirty(); renderTabs(); renderBody(); $$(".edit-row .front", body).pop()?.focus(); } }, icon("add"), "Add card"));
      if (!preview.cards.length) body.prepend(emptyNote("No flashcards. Add some, or they can be generated later from the deck page."));
    }

    // ---- quiz ----
    function renderQuiz() {
      const list = el("div", { class: "edit-list" });
      preview.quiz.forEach((q, i) => {
        const inner = el("div", { class: "stack grow", style: { gap: "8px" } },
          textarea(q.front, "Question", (v) => (q.front = v), "front"));
        if (q.choices && q.choices.length) {
          const name = "correct" + i + Math.random().toString(36).slice(2, 6);
          q.choices.forEach((ch, j) => {
            const radio = el("input", { type: "radio", name, "aria-label": "Mark as correct answer" });
            radio.checked = ch === q.back;
            const inp = el("input", { class: "input sm-input", value: ch });
            inp.value = ch;
            radio.addEventListener("change", () => { q.back = q.choices[j]; markDirty(); });
            inp.addEventListener("input", () => {
              const wasCorrect = q.back === q.choices[j];
              q.choices[j] = inp.value;
              if (wasCorrect) q.back = inp.value;
              markDirty();
            });
            inner.appendChild(el("label", { class: "choice-edit" + (radio.checked ? " correct" : "") }, radio, inp));
            radio.addEventListener("change", () => $$(".choice-edit", inner).forEach((l) => l.classList.toggle("correct", l.contains(radio))));
          });
        } else {
          const ans = el("input", { class: "input sm-input", placeholder: "Answer" });
          ans.value = q.back;
          ans.addEventListener("input", () => { q.back = ans.value; markDirty(); });
          inner.appendChild(el("div", { class: "row" }, el("span", { class: "badge info" }, "Short answer"), el("div", { class: "grow" }, ans)));
        }
        const exp = el("input", { class: "input sm-input muted-input", placeholder: "Explanation (optional)" });
        exp.value = q.extra || "";
        exp.addEventListener("input", () => { q.extra = exp.value; markDirty(); });
        inner.appendChild(exp);
        list.appendChild(el("div", { class: "edit-row" },
          el("span", { class: "edit-num" }, String(i + 1)), inner,
          el("button", { type: "button", class: "ui-btn icon sm ghost", "aria-label": "Remove question", onclick: () => { preview.quiz.splice(i, 1); markDirty(); renderTabs(); renderBody(); } }, icon("trash-outline")),
        ));
      });
      body.appendChild(list);
      if (!preview.quiz.length) body.appendChild(emptyNote("No quiz questions in this draft."));
    }

    // ---- mind map ----
    function renderMindmap() {
      if (!preview.mindmap) {
        body.appendChild(emptyNote("No mind map in this draft. You can build one on the deck page later."));
        return;
      }
      const host = el("div", { class: "mm-host" });
      body.appendChild(el("p", { class: "hint", style: { marginBottom: "8px" } }, "Drag to rearrange · double-click to edit · select a node and press Tab to add a child · right-click for more."));
      body.appendChild(host);
      requestAnimationFrame(() => {
        mm = Mindmap.create(host, { data: preview.mindmap, editable: true, onChange: (d) => { preview.mindmap = d; markDirty(); } });
      });
    }

    // ---- cloze ----
    function renderCloze() {
      const list = el("div", { class: "edit-list" });
      preview.cloze.forEach((c, i) => {
        const rendered = el("div", { class: "cloze-preview" });
        const draw = () => {
          rendered.innerHTML = "";
          parseCloze(c.text).forEach((p) => rendered.appendChild(p.blank ? el("span", { class: "cloze-chip" }, p.blank) : document.createTextNode(p.text)));
        };
        draw();
        list.appendChild(el("div", { class: "edit-row" },
          el("span", { class: "edit-num" }, String(i + 1)),
          el("div", { class: "stack grow", style: { gap: "6px" } },
            textarea(c.text, "Passage with {{blanks}}", (v) => { c.text = v; draw(); }),
            rendered),
          el("button", { type: "button", class: "ui-btn icon sm ghost", "aria-label": "Remove passage", onclick: () => { preview.cloze.splice(i, 1); markDirty(); renderTabs(); renderBody(); } }, icon("trash-outline")),
        ));
      });
      body.appendChild(el("p", { class: "hint", style: { marginBottom: "8px" } }, "Wrap the words to hide in double braces, e.g. The {{mitochondria}} produces {{ATP}}."));
      body.appendChild(list);
      body.appendChild(el("button", { type: "button", class: "ui-btn soft mt-3", onclick: () => { preview.cloze.push({ id: Math.random().toString(36).slice(2, 10), text: "" }); markDirty(); renderTabs(); renderBody(); } }, icon("add"), "Add passage"));
    }

    // ---- notes ----
    function renderNotes() {
      body.appendChild(el("p", { class: "hint", style: { marginBottom: "8px" } }, "These notes are saved with the deck and used by Speed Notes, the Feynman technique, and \"generate more\"."));
      const t = el("textarea", { class: "textarea notes-area", rows: "18" });
      t.value = preview.notes || "";
      t.addEventListener("input", () => { preview.notes = t.value; markDirty(); });
      body.appendChild(t);
    }

    function emptyNote(text) {
      return el("div", { class: "empty" }, icon("leaf-outline"), el("p", null, text));
    }

    // ---- save bar ----
    const saveInfo = el("span", { class: "soft small" });
    const saveBtn = el("button", { type: "button", class: "ui-btn", onclick: () => save(false) }, icon("save-outline"), "Save deck");
    const studyBtn = el("button", { type: "button", class: "ui-btn primary", onclick: () => save(true) }, icon("play"), "Save & study now");
    const saveBar = el("div", { class: "save-bar" }, el("div", { class: "container row between" }, saveInfo, el("div", { class: "row" }, saveBtn, studyBtn)));

    function updateSaveBar() {
      const parts = [];
      if (preview.cards.length) parts.push(plural(preview.cards.length, "flashcard"));
      if (preview.quiz.length) parts.push(plural(preview.quiz.length, "question"));
      if (preview.mindmap) parts.push("mind map");
      if (preview.cloze.length) parts.push(plural(preview.cloze.length, "passage"));
      saveInfo.textContent = parts.join(" · ") || "Nothing to save yet";
    }

    async function save(study) {
      if (mm) preview.mindmap = mm.getData();
      const cards = preview.cards.filter((c) => c.front.trim() && c.back.trim());
      const quiz = preview.quiz.filter((q) => q.front.trim() && q.back.trim());
      const cloze = preview.cloze.filter((c) => /\{\{[^{}]+\}\}/.test(c.text));
      if (!(preview.title || "").trim()) {
        toast("Give your deck a title.", "warn");
        title.focus();
        return;
      }
      [saveBtn, studyBtn].forEach((b) => b.classList.add("is-loading"));
      try {
        const res = await api.post("api/decks.php", {
          action: "create",
          title: preview.title, subject: preview.subject, color: preview.color,
          summary: preview.summary, notes: preview.notes,
          cards, quiz, cloze, mindmap: preview.mindmap, source: preview.source || "ai",
        });
        dirty = false;
        store.remove(DRAFT_KEY);
        location.href = study || CTX.then === "study" ? `prepSession.php?deck=${res.id}` : `deck.php?id=${res.id}&created=1`;
      } catch (err) {
        toast(err.message, "error");
        [saveBtn, studyBtn].forEach((b) => b.classList.remove("is-loading"));
      }
    }

    async function startOver() {
      if (dirty && !(await confirm({ title: "Discard this draft?", body: "Your generated deck hasn't been saved.", confirmText: "Discard", danger: true }))) return;
      dirty = false;
      preview = null;
      if (mm) { mm.destroy(); mm = null; }
      store.remove(DRAFT_KEY);
      stage.hidden = true;
      stage.innerHTML = "";
      $("#createStage").hidden = false;
      $(".create-page > .page-head").hidden = false;
      $$(".save-bar").forEach((b) => b.remove());
    }

    stage.appendChild(tabBar);
    stage.appendChild(body);
    $$(".save-bar").forEach((b) => b.remove());
    document.body.appendChild(saveBar);
    renderTabs();
    renderBody();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------------------------------------------------------------------------
  // Manual
  // ---------------------------------------------------------------------------
  $("#manualForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const titleVal = $("#mTitle").value.trim();
    if (!titleVal) {
      toast("Give your deck a title.", "warn");
      $("#mTitle").focus();
      return;
    }
    const btn = e.submitter || $('#manualForm button[type="submit"]');
    btn.classList.add("is-loading");
    try {
      const res = await api.post("api/decks.php", {
        action: "create", title: titleVal, subject: $("#mSubject").value.trim(),
        color: ($('input[name="mColor"]:checked') || {}).value, notes: $("#mNotes").value, source: "manual",
      });
      location.href = `deck.php?id=${res.id}&created=1`;
    } catch (err) {
      toast(err.message, "error");
      btn.classList.remove("is-loading");
    }
  });

  // ---------------------------------------------------------------------------
  // Import
  // ---------------------------------------------------------------------------
  const iText = $("#iText");

  function countImport(text) {
    return text.split(/\r?\n/).filter((l) => {
      l = l.trim();
      return l && (l.includes("\t") || /^.+?\s+[-\u2013\u2014]\s+.+$/.test(l) || /^[^:]{1,120}:\s+.+$/.test(l) || /^[^,]+,.+$/.test(l));
    }).length - (/^type,front,back/i.test(text.trim()) ? 1 : 0);
  }

  iText?.addEventListener("input", () => {
    const n = Math.max(0, countImport(iText.value));
    $("#iCount").textContent = plural(n, "card") + " detected";
  });

  $("#iFile")?.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const text = await f.text();
    if (f.name.toLowerCase().endsWith(".json")) {
      try {
        const data = JSON.parse(text);
        const d = data.deck || data;
        preview = {
          title: d.title || f.name.replace(/\.[^.]+$/, ""), subject: d.subject || "", color: d.color || "sage",
          summary: d.summary || "", notes: d.notes || "", mindmap: d.mindmap || null,
          cards: (d.cards || []).map((c) => ({ front: c.front, back: c.back, extra: c.extra || "" })),
          quiz: (d.quiz || []).map((q) => ({ front: q.front, back: q.back, extra: q.extra || "", choices: q.choices || [] })),
          cloze: d.cloze || [], source: "import",
        };
        showReview();
        toast("Backup loaded. Review it, then save.", "success");
      } catch (_) {
        toast("That JSON file isn't a PrepSession deck.", "error");
      }
    } else {
      iText.value = text;
      iText.dispatchEvent(new Event("input"));
      if (!$("#iTitle").value) $("#iTitle").value = f.name.replace(/\.[^.]+$/, "");
    }
    e.target.value = "";
  });

  $("#importForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!iText.value.trim()) {
      toast("Paste some cards first.", "warn");
      iText.focus();
      return;
    }
    const btn = e.submitter || $('#importForm button[type="submit"]');
    btn.classList.add("is-loading");
    try {
      const res = await api.post("api/decks.php", { action: "import", title: $("#iTitle").value.trim() || "Imported deck", text: iText.value });
      toast(`Imported ${plural(res.count, "card")}.`, "success");
      location.href = `deck.php?id=${res.id}&created=1`;
    } catch (err) {
      toast(err.message, "error");
      btn.classList.remove("is-loading");
    }
  });
})();
