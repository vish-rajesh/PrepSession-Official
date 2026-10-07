/**
 * prepSession.php: session setup + the guided session runner.
 *
 * Plan (sources: includes/science.php):
 *  - Time is split across methods by weight; retrieval-heavy methods get more.
 *  - A short pre-test opens sessions on mostly-new material (pretesting effect).
 *  - Long blocks are cut into rounds so methods alternate, spacing repeated
 *    exposures to the same material within the session.
 *  - Several related decks can be mixed (interleaving: helps with similar,
 *    confusable topics; not recommended for vocabulary lists).
 *  - Breaks follow a fixed rhythm (12+3, 25+5 or 50+10): planned breaks beat
 *    "when I feel like it" breaks for fatigue and focus.
 *
 * Timer: timestamp-based, so it stays accurate when the tab is in the
 * background. Time studied is logged when the session ends, or via sendBeacon
 * if the tab closes, and an in-progress session can be resumed after a refresh.
 *
 * Method UIs live in session-methods.js (PS.Workspaces).
 */
(function () {
  "use strict";
  const PS = window.PS;
  const { el, icon, $, $$, api, toast, confirm, modal, plural, fmtClock, fmtMin, METHODS, store, chime } = PS;
  const CTX = window.SESSION_CTX;
  const PREP = window.PREP;
  const app = $("#sessionApp");
  const RESUME_KEY = "ps_active_session_" + (PREP.user ? PREP.user.id : 0);
  // Retrieval-heavy methods get more time; building mind maps is the weakest of these.
  const WEIGHTS = { flashcards: 3, quiz: 2.5, speednotes: 2.5, cloze: 2, feynman: 2, mindmap: 1.5, elaborate: 2, contrast: 1.5, spoterror: 1.5, sketch: 1.5, worked: 2.5, mockexam: 4 };
  // Matching methods to the kind of knowledge (Koedinger, Corbett & Perfetti's KLI framework;
  // see "subject_fit" in includes/science.php). Each method's time weight is scaled by how well it
  // fits the deck's mix of [facts, concepts, procedures], as read by Gemini (ai_study_profile):
  // facts → retrieval + spacing; concepts → explaining, comparing, drawing; procedures → worked
  // examples, error-spotting, mixed problem practice.
  const FIT = {
    flashcards: [0.5, 0, -0.3], cloze: [0.4, 0.1, -0.2], quiz: [0.2, 0.3, 0.1], speednotes: [0.2, 0.3, -0.2], mockexam: [0.1, 0.1, 0.3],
    elaborate: [-0.2, 0.6, 0], contrast: [0, 0.3, 0.2], spoterror: [0, 0.2, 0.5], feynman: [-0.2, 0.5, 0.1], worked: [-0.5, 0, 1],
    sketch: [-0.1, 0.3, 0], mindmap: [0, 0.3, -0.2],
  };
  const ORDER = ["worked", "flashcards", "quiz", "cloze", "speednotes", "mockexam", "elaborate", "contrast", "spoterror", "sketch", "mindmap", "feynman"];
  const GROUPS = [
    ["Recall", "Pull it out of memory", ["flashcards", "quiz", "cloze", "speednotes", "mockexam"]],
    ["Understand", "Explain, compare, find mistakes", ["elaborate", "contrast", "spoterror", "feynman", "worked"]],
    ["Visualise", "Map and draw it", ["mindmap", "sketch"]],
  ];
  const RHYTHMS = { none: [0, 0], 12: [12, 3], 25: [25, 5], 50: [50, 10] };
  const SCIENCE = CTX.science || { principles: {}, methods: {} };
  const PROCEDURAL = /math|calc|algebra|geometr|trig|statist|probab|physic|chem|account|econ|financ|program|coding|comput|engineer|equation|formula/i;

  // A session runs in phases (warm up → learn → practise → deepen → wrap up), after
  // Rosenshine's principles: start by recalling previous learning, new material in
  // small steps with practice, close by pulling out the main ideas.
  const PHASES = {
    warmup: "Warm-up", learn: "Learn", test: "Test", practice: "Practice", fix: "Fix mistakes", deepen: "Deepen", wrap: "Wrap-up",
  };
  const PHASE_ORDER = ["warmup", "learn", "test", "practice", "fix", "deepen", "wrap"];

  /** Research-designed session types. Each picks methods that fit the deck. */
  const SESSION_TYPES = {
    learn: { label: "Learn something new", icon: "leaf-outline", blurb: "Guess first, learn in small steps, then practise recalling it." },
    review: { label: "Review & remember", icon: "repeat-outline", blurb: "Recall what you've studied: due cards, a quiz, then spot the error." },
    deepen: { label: "Understand deeply", icon: "bulb-outline", blurb: "Explain why, tell look-alikes apart, sketch it, teach it." },
    exam: { label: "Exam practice", icon: "school-outline", blurb: "A timed mock exam under test conditions, then fix what you missed." },
    custom: { label: "Custom", icon: "options-outline", blurb: "Pick your own methods." },
  };

  // Tasks that aren't a study method of their own.
  const TASK_META = {
    pretest: { icon: "help-buoy-outline", color: "#3d6e5f", label: "Pre-test" },
    warmup: { icon: "sunny-outline", color: "#c98a1b", label: "Warm-up" },
    exit: { icon: "flag-outline", color: "#4f7a4a", label: "Wrap-up" },
    break: { icon: "cafe-outline", color: "#b08d57", label: "Break" },
  };
  const taskMeta = (t) => TASK_META[t.kind] || METHODS[t.method] || TASK_META.break;
  const whyKey = (t) => (TASK_META[t.kind] ? t.kind : t.method);
  const aiOn = () => !!(CTX.aiConfigured && CTX.loggedIn);

  // ===========================================================================
  // Plan
  // ===========================================================================
  function blankDeck() {
    return { id: null, title: "Quick session", subject: "", color: "sage", cards: [], quiz: [], mindmap: null, cloze: [], notes: "", summary: "" };
  }

  const hasMap = (d) => !!(d && d.mindmap && ((d.mindmap.nodes && d.mindmap.nodes.length) || d.mindmap.tree));

  /** Planning "shape" of one or more decks (summary rows or full decks). */
  function deckInfo(decks) {
    const info = { cards: 0, quiz: 0, map: false, cloze: 0, notes: false, fresh: 0, due: 0, mixed: decks.length > 1, studied: false, procedural: false, profile: null };
    decks.filter(Boolean).forEach((d) => {
      info.procedural = info.procedural || PROCEDURAL.test(`${d.subject || ""} ${d.title || ""}`);
      if (Array.isArray(d.cards)) {
        info.cards += d.cards.length;
        info.quiz += d.quiz.length;
        info.cloze += d.cloze.length;
        info.map = info.map || hasMap(d);
        info.notes = info.notes || !!(d.notes || "").trim();
        info.fresh += d.cards.filter((c) => c.state === "new").length + d.quiz.filter((c) => c.state === "new").length;
        info.studied = info.studied || !!d.last_studied_at || [...d.cards, ...d.quiz].some((c) => c.reps > 0);
      } else {
        info.cards += d.flash_count;
        info.quiz += d.quiz_count;
        info.cloze += d.cloze_count;
        info.map = info.map || !!d.has_mindmap;
        info.notes = info.notes || !!d.has_notes;
        info.fresh += d.new_count;
        info.due += d.due_count;
        info.studied = info.studied || !!d.last_studied_at || d.flash_count > d.new_count;
      }
    });
    info.freshRatio = info.cards + info.quiz ? info.fresh / (info.cards + info.quiz) : 0;
    // What kind of knowledge: Gemini's read of each deck, weighted by size when decks are mixed.
    const profs = decks.filter((d) => d && d.profile);
    if (profs.length) {
      const size = (d) => Math.max(1, Array.isArray(d.cards) ? d.cards.length + d.quiz.length : d.flash_count + d.quiz_count);
      const total = profs.reduce((n, d) => n + size(d), 0);
      const avg = (k) => Math.round(profs.reduce((n, d) => n + (d.profile[k] || 0) * size(d), 0) / total);
      const main = profs.slice().sort((a, b) => size(b) - size(a))[0].profile;
      info.profile = {
        facts: avg("facts"), concepts: avg("concepts"), procedures: avg("procedures"), domain: main.domain,
        topic: [...new Set(profs.map((d) => d.profile.topic).filter(Boolean))].slice(0, 2).join(" + "),
        problemSolving: profs.some((d) => d.profile.problem_solving), confusables: profs.some((d) => d.profile.confusables),
        visual: profs.some((d) => d.profile.visual), vocabulary: profs.every((d) => d.profile.vocabulary),
      };
      info.procedural = info.profile.procedures >= 35 || info.profile.problemSolving;
    }
    const p = info.profile;
    info.factual = !!p && (p.facts >= 55 || p.vocabulary);
    info.conceptual = !!p && p.concepts >= 40;
    return info;
  }

  /** A method's share of the session: evidence weight × how well it fits the kind of knowledge. */
  function methodWeight(m, info) {
    const p = info.profile;
    if (!p || !FIT[m]) return WEIGHTS[m];
    const [f, c, pr] = FIT[m];
    let fit = 1 + f * (p.facts / 100) + c * (p.concepts / 100) + pr * (p.procedures / 100);
    if (m === "contrast" && p.confusables) fit += 0.3; // comparison helps most with look-alike ideas
    if ((m === "sketch" || m === "mindmap") && p.visual) fit += 0.3;
    if ((m === "flashcards" || m === "cloze") && p.vocabulary) fit += 0.3;
    return WEIGHTS[m] * Math.min(1.8, Math.max(0.5, fit));
  }

  function chunk(totalMin, maxMin) {
    const n = Math.max(1, Math.ceil(totalMin / maxMin));
    return Array.from({ length: n }, () => totalMin / n);
  }

  function methodTasks(m, mins, info) {
    const t = (kind, title, desc, min, extra = {}) => ({ kind, method: m, title, desc, sec: Math.max(60, Math.round(min * 2) * 30), ...extra });
    const rounds = (kind, title, desc, total, max) => chunk(total, max).map((min, i, arr) => t(kind, arr.length > 1 ? `${title} · round ${i + 1}` : title, desc, min));
    const canCreate = !info.mixed; // with several decks mixed, creation would be ambiguous
    const out = [];
    switch (m) {
      case "flashcards": {
        let left = mins;
        if (info.cards < 5 && canCreate) {
          const c = Math.min(6, Math.max(2, mins * 0.4));
          out.push(t("flashCreate", "Make flashcards", "Turn the key facts into question → answer cards. One idea per card.", c));
          left -= c;
        }
        if (left > 0.5) out.push(...rounds("flashReview", "Review flashcards", "Answer in your head (or type it) before you flip, then rate honestly. Cards you struggle with come back sooner.", left, 12));
        break;
      }
      case "quiz": {
        let left = mins;
        if (!info.quiz && canCreate) {
          const c = Math.min(6, Math.max(2, mins * 0.4));
          out.push(t("quizCreate", "Write quiz questions", "Write questions an examiner might ask, including some why and how questions.", c));
          left -= c;
        }
        if (left > 0.5) out.push(...rounds("quizRun", "Quiz yourself", "Answer from memory and say how sure you are. Missed questions come back later in the round.", left, 10));
        break;
      }
      case "mindmap": {
        if (info.map) {
          const free = Math.min(8, Math.max(2, mins * 0.5));
          out.push(t("mindFree", "Map it from memory", "Build the mind map from memory on a blank canvas, then compare it with the reference map.", free));
          if (mins - free > 0.5) out.push(t("mindRecall", "Recall the mind map", "Labels are hidden. Say each one out loud before you click to reveal it.", Math.min(10, mins - free)));
        } else {
          out.push(...rounds("mindFree", "Map it from memory", "Sketch everything you know as a mind map without looking, then check it against your notes.", mins, 10));
        }
        break;
      }
      case "speednotes": {
        const cycles = mins > 24 ? 2 : 1;
        for (let i = 0; i < cycles; i++) {
          const per = mins / cycles;
          const suffix = cycles > 1 ? ` · round ${i + 1}` : "";
          out.push(t("blurtRecall", "Speed Notes: write it all down" + suffix, "Without looking, write down everything you remember. Fast and messy is fine.", per * 0.6));
          out.push(t("blurtCompare", "Speed Notes: find the gaps" + suffix, "Compare with your notes. What did you miss or get wrong?", per * 0.4));
        }
        break;
      }
      case "cloze": {
        let left = mins;
        if (!info.cloze && canCreate) {
          const c = Math.min(6, Math.max(2, mins * 0.4));
          out.push(t("clozeCreate", "Make fill-in-the-blanks", "Pick key sentences from your notes and blank out the important words.", c));
          left -= c;
        }
        if (left > 0.5 && (info.cloze || canCreate)) out.push(...rounds("clozeRun", "Fill in the blanks", "Complete each passage from memory, then check.", left, 10));
        break;
      }
      case "feynman":
        out.push(...rounds("feynman", "Feynman technique", "Explain one concept in plain words, as if to a 12-year-old. Then answer your student's questions.", mins, 10));
        break;
      case "elaborate":
        out.push(...rounds("elaborate", "Why & How", "For each fact: why is it true, or how does it connect to another? Write a sentence or two, then check your reasoning.", mins, 10));
        break;
      case "contrast":
        out.push(...rounds("contrast", "Tell them apart", aiOn() ? "Sort examples between ideas that are easy to mix up. Notice the feature that gives each one away." : "Match each answer to the right card among its look-alikes.", mins, 8));
        break;
      case "spoterror":
        out.push(...rounds("spotError", "Spot the error", aiOn() ? "Each passage hides one or two mistakes. Find them and say what's right." : "True or false? Find the statements with a swapped answer and fix them.", mins, 8));
        break;
      case "sketch":
        out.push(...rounds("sketch", "Sketch it from memory", "Draw the idea as a labelled diagram without looking, then compare it with your material.", mins, 12));
        break;
      case "worked":
        out.push(...rounds("worked", "Worked examples", "Study a solved problem, finish a half-solved one, then solve one yourself.", mins, 15));
        break;
      case "mockexam":
        out.push(t("mockExam", "Mock exam", "Timed and mixed, like the real thing. No feedback until you submit.", Math.min(60, mins)));
        break;
    }
    return out;
  }

  function phaseOf(m, info, type) {
    if (type === "exam") return m === "mockexam" ? "test" : "fix";
    if (m === "worked") return "learn";
    if (m === "flashcards") return info.freshRatio >= 0.5 ? "learn" : "practice";
    if (["quiz", "cloze", "speednotes", "mockexam"].includes(m)) return "practice";
    return "deepen";
  }

  function buildPlan({ methods, minutes, rhythm, interleave, info, type = "custom", bookends = true }) {
    methods = methods.filter((m) => WEIGHTS[m]);
    if (!methods.length) return [];
    methods = methods.slice().sort((a, b) => PHASE_ORDER.indexOf(phaseOf(a, info, type)) - PHASE_ORDER.indexOf(phaseOf(b, info, type)) || ORDER.indexOf(a) - ORDER.indexOf(b));
    let budget = minutes;
    const pre = [], post = [];
    const useBookends = (type !== "custom" || bookends) && minutes >= 10;
    if (useBookends && type !== "exam") {
      if (info.quiz >= 3 && info.freshRatio >= 0.6) {
        // Pretesting: on mostly-new material, guessing first improves later learning.
        const p = Math.min(5, Math.max(2, minutes * 0.1));
        pre.push({ kind: "pretest", method: "quiz", phase: "warmup", title: "Warm-up: pre-test", desc: "Guess before you study. Wrong answers are expected; trying first makes the real answers stick.", sec: Math.round(p * 2) * 30 });
        budget -= p;
      } else if (info.studied && minutes >= 15) {
        // Daily review: recall what you studied last time before adding more.
        const w = Math.min(3, Math.max(2, minutes * 0.08));
        pre.push({ kind: "warmup", method: "speednotes", phase: "warmup", title: "Warm-up: what do you remember?", desc: "Write down everything you remember from last time, without looking. Then see which key ideas came back.", sec: Math.round(w * 2) * 30 });
        budget -= w;
      }
    }
    if (useBookends) {
      const e = minutes >= 20 ? 3 : 2;
      post.push({ kind: "exit", method: "speednotes", phase: "wrap", title: "Wrap-up", desc: "From memory: the main things you learned today, and what's still fuzzy.", sec: e * 60 });
      budget -= e;
    }
    const totalW = methods.reduce((s, m) => s + methodWeight(m, info), 0);
    const lists = methods.map((m) => {
      const phase = phaseOf(m, info, type);
      return methodTasks(m, Math.max(2, (budget * methodWeight(m, info)) / totalW), info).map((t) => {
        t.phase = phase;
        if (phase === "fix") {
          t.title = t.title.replace(/^Review flashcards|^Quiz yourself/, (x) => (x.startsWith("Quiz") ? "Fix: missed questions" : "Fix: missed cards"));
          if (t.kind === "flashReview") t.desc = "Cards you missed in the mock exam come back first, then anything else that's due.";
          if (t.kind === "quizRun") t.desc = "Questions you missed come first. Get each one right before moving on.";
        }
        return t;
      });
    }).filter((l) => l.length);

    let tasks = [];
    if (interleave && lists.length > 1) {
      const idx = lists.map(() => 0);
      let added = true;
      while (added) {
        added = false;
        lists.forEach((l, i) => {
          if (idx[i] < l.length) {
            tasks.push(l[idx[i]++]);
            added = true;
          }
        });
      }
    } else {
      tasks = lists.flat();
    }
    tasks = [...pre, ...tasks, ...post];
    // Phases only move forward: when alternating methods brings a "learn" task
    // back after practice has started, that round is spaced practice.
    let maxPhase = 0;
    tasks.forEach((t) => {
      const i = PHASE_ORDER.indexOf(t.phase);
      if (i < maxPhase && t.phase === "learn") t.phase = "practice";
      maxPhase = Math.max(maxPhase, PHASE_ORDER.indexOf(t.phase));
    });

    const [block, brk] = RHYTHMS[rhythm] || RHYTHMS[25];
    if (brk > 0) {
      const out = [];
      let acc = 0;
      tasks.forEach((t, i) => {
        out.push(t);
        acc += t.sec;
        const next = tasks[i + 1];
        if (acc >= block * 60 && next && next.kind !== "exit") {
          out.push({ kind: "break", method: "break", phase: "break", title: "Break", desc: "Step away from the screen. Stand up, move, drink some water.", sec: brk * 60 });
          acc = 0;
        }
      });
      tasks = out;
    }
    return tasks;
  }

  /**
   * Methods for a session type, adapted to what's in the deck, the time available and
   * (when Gemini has read the deck) the kind of knowledge it holds:
   *  - procedures (maths, physics problems, coding): worked examples first while learning,
   *    then error-spotting and practice problems; mock exams include problem practice.
   *  - facts / vocabulary: retrieval (flashcards, fill-in-the-blanks, quizzes), spaced.
   *  - concepts: retrieval plus explaining why/how, comparing look-alikes, sketching.
   */
  function typeMethods(type, info, minutes) {
    const ai = aiOn();
    const ready = (m) => availability(m, info)[1];
    const cap = minutes < 20 ? 2 : minutes < 40 ? 3 : 4;
    const p = info.profile;
    const quizOr = info.quiz ? "quiz" : info.cloze ? "cloze" : null;
    let list, fallback;
    switch (type) {
      case "learn":
        fallback = ["flashcards", "quiz"];
        if (p && info.procedural) list = [ai ? "worked" : null, "flashcards", quizOr, info.cloze ? "cloze" : null];
        else if (p && info.factual) list = ["flashcards", info.cloze ? "cloze" : null, info.quiz ? "quiz" : null, !info.quiz && !info.cloze && info.notes ? "speednotes" : null];
        else if (p && info.conceptual) list = ["flashcards", quizOr, ready("elaborate") ? "elaborate" : null, info.cloze ? "cloze" : null];
        else list = [ai && info.procedural ? "worked" : null, "flashcards", info.quiz ? "quiz" : null, info.cloze ? "cloze" : null, !info.quiz && !info.cloze && info.notes ? "speednotes" : null];
        break;
      case "review":
        // Errors are for review, once the basics are in place (not first learning).
        fallback = ["flashcards", "quiz"];
        if (p && info.procedural) list = [ai ? "worked" : null, "flashcards", ready("spoterror") ? "spoterror" : null, quizOr];
        else if (p && info.factual) list = ["flashcards", info.cloze ? "cloze" : null, info.quiz ? "quiz" : null, !p.vocabulary && ready("contrast") ? "contrast" : null];
        else if (p && info.conceptual) list = ["flashcards", quizOr, p.confusables && ready("contrast") ? "contrast" : null, ready("spoterror") ? "spoterror" : null];
        else list = ["flashcards", quizOr, ready("spoterror") ? "spoterror" : null, ready("contrast") ? "contrast" : null];
        break;
      case "deepen":
        fallback = ["sketch", "speednotes"];
        if (p && info.procedural) list = [ai ? "worked" : null, ready("spoterror") ? "spoterror" : null, ai ? "feynman" : null, p.confusables && ready("contrast") ? "contrast" : null];
        // Word lists: telling look-alike words apart and using them in context, not "why" questions.
        else if (p && p.vocabulary) list = [ready("contrast") ? "contrast" : null, info.cloze ? "cloze" : null, "flashcards"];
        else if (p && info.factual) list = [ready("elaborate") ? "elaborate" : null, ready("contrast") ? "contrast" : null, info.map || p.visual ? "mindmap" : null, ai ? "feynman" : null];
        else if (p) list = [ready("elaborate") ? "elaborate" : null, p.confusables && ready("contrast") ? "contrast" : null, p.visual || minutes >= 25 ? "sketch" : null, ai ? "feynman" : null];
        else list = [ready("elaborate") ? "elaborate" : null, ready("contrast") ? "contrast" : null, minutes >= 25 ? "sketch" : null, ai ? "feynman" : null, ai && info.procedural ? "worked" : null];
        break;
      case "exam":
        fallback = ["quiz", "flashcards"];
        list = [ready("mockexam") ? "mockexam" : null, p && info.procedural && ai ? "worked" : null, info.quiz ? "quiz" : null, info.cards ? "flashcards" : null];
        break;
      default:
        return null;
    }
    list = [...new Set(list.filter(Boolean))];
    return (list.length ? list : fallback).slice(0, cap);
  }

  /** The session type that best fits the deck right now. */
  function recommendType(info) {
    if (!info.cards && !info.quiz) return "learn";
    if (info.freshRatio >= 0.5) return "learn";
    if (info.due >= 5 || !info.studied) return "review";
    return "deepen";
  }

  /** A sensible custom plan from what's in the deck(s), ordered by strength of evidence. */
  function recommendMethods(info) {
    if (info.profile) {
      // Retrieval practice first (it suits every kind of material), then the best fits for this one.
      const core = info.cards ? ["flashcards"] : info.quiz ? ["quiz"] : [];
      const rest = ORDER.filter((m) => !core.includes(m) && m !== "mockexam" && availability(m, info)[1])
        .sort((a, b) => methodWeight(b, info) / WEIGHTS[b] - methodWeight(a, info) / WEIGHTS[a]);
      const out = [...core, ...rest].slice(0, 4);
      return out.length ? out : ["flashcards", "quiz"];
    }
    const out = [];
    if (info.cards) out.push("flashcards");
    if (info.quiz) out.push("quiz");
    if (info.notes) out.push("speednotes");
    if (info.cloze && out.length < 4) out.push("cloze");
    if (info.cards >= 4 && out.length < 4) out.push("elaborate");
    if (aiOn() && info.notes && out.length < 4) out.push("feynman");
    if (info.map && out.length < 4) out.push("mindmap");
    if (!out.length) out.push("flashcards", "quiz");
    return out.slice(0, 4);
  }

  // ===========================================================================
  // "Why this works"
  // ===========================================================================
  function showWhy(methodKey) {
    const keys = SCIENCE.methods[methodKey] || [];
    if (!keys.length) return;
    const body = el("div", { class: "stack" });
    keys.forEach((k) => {
      const p = SCIENCE.principles[k];
      if (!p) return;
      PS.add(body, el("div", { class: "why-block" },
        el("h3", null, icon(p.icon), " ", p.title),
        el("p", null, p.summary),
        el("p", { class: "small soft" }, el("strong", null, "Evidence: "), p.numbers)));
    });
    if (keys.some((k) => SCIENCE.principles[k] && /\b[gd] [=≈]/.test(SCIENCE.principles[k].numbers))) {
      PS.add(body, el("p", { class: "tiny muted" }, "Reading the numbers: g and d show how big a difference a method makes. Roughly, 0.2 is small, 0.5 is medium and 0.8 is large."));
    }
    const sources = keys.flatMap((k) => (SCIENCE.principles[k] && SCIENCE.principles[k].sources) || []).slice(0, 4);
    if (sources.length) PS.add(body, el("details", { class: "why-sources" }, el("summary", { class: "small" }, "Sources"),
      el("ul", { class: "small" }, sources.map(([label, url]) => el("li", null, el("a", { href: url, target: "_blank", rel: "noopener" }, label))))));
    modal({ title: "Why this works", body, size: "lg", actions: [{ label: "Got it", variant: "primary" }] });
  }

  function whyBtn(methodKey, label = "Why?") {
    return el("button", { type: "button", class: "why-btn", title: "Why this works", onclick: (e) => { e.preventDefault(); e.stopPropagation(); showWhy(methodKey); } }, icon("flask-outline"), label);
  }

  // ===========================================================================
  // Setup screen
  // ===========================================================================
  const exam = CTX.exam || null;
  const todayPlan = exam && exam.plan ? exam.plan.find((p) => p.offset === 0) || exam.plan[0] : null;
  const prefs = CTX.prefs || {};
  const setup = {
    deckIds: exam ? exam.deck_ids.slice() : CTX.deck ? [CTX.deck.id] : CTX.decks[0] ? [CTX.decks[0].id] : [],
    mix: exam ? exam.deck_ids.length > 1 : false,
    methods: (todayPlan ? todayPlan.methods : prefs.methods || ["flashcards", "quiz"]).slice(),
    minutes: CTX.minutes || (exam ? exam.minutes_per_day : null) || prefs.session_minutes || 25,
    rhythm: !prefs.break_min ? "none" : String([12, 25, 50].includes(prefs.focus_block_min) ? prefs.focus_block_min : 25),
    interleave: prefs.interleave !== false,
    goal: "",
    type: "custom",
    bookends: store.get("ps_bookends", true) !== false,
  };

  const selectedSummaries = () => CTX.decks.filter((d) => setup.deckIds.includes(d.id));

  // Gemini reads each deck once to tell what kind of knowledge it holds (saved on the deck);
  // fetched in the background and the plan re-tailors when it arrives.
  const profileJobs = new Map();
  function ensureProfiles(onChange) {
    if (!aiOn()) return;
    selectedSummaries()
      .filter((d) => (!d.profile || d.profile.stale) && !profileJobs.has(d.id) && (d.flash_count + d.quiz_count > 0 || d.has_notes))
      .forEach((d) => {
        const job = { done: false };
        profileJobs.set(d.id, job);
        api.post("api/ai.php", { action: "profile", deck_id: d.id })
          .then((r) => { if (r.profile) d.profile = r.profile; })
          .catch(() => {})
          .finally(() => { job.done = true; onChange(); });
      });
  }
  const DOMAIN_ICON = {
    math: "calculator-outline", physical_science: "flask-outline", life_science: "leaf-outline", computing: "code-slash-outline", engineering: "construct-outline",
    language: "language-outline", humanities: "library-outline", social_science: "people-outline", business: "briefcase-outline", health: "medkit-outline",
    law: "scale-outline", arts: "color-palette-outline", other: "school-outline",
  };
  const listJoin = (xs) => (xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]);

  // Session type: the exam plan's choice, else the type that fits the deck (or Custom if that's what you use).
  (function initType() {
    const info = deckInfo(selectedSummaries());
    setup.type = todayPlan && todayPlan.type ? todayPlan.type : store.get("ps_session_type") === "custom" ? "custom" : recommendType(info);
    if (setup.type !== "custom") setup.methods = typeMethods(setup.type, info, setup.minutes);
  })();

  function availability(m, info) {
    const ai = aiOn();
    switch (m) {
      case "flashcards": return info.cards ? [plural(info.cards, "card") + (info.due ? ` · ${info.due} due` : ""), true] : [info.mixed ? "No cards in these decks" : "You'll write cards first", false];
      case "quiz": return info.quiz ? [plural(info.quiz, "question"), true] : [info.mixed ? "No questions yet" : "You'll write questions first", false];
      case "mindmap": return info.map ? ["From memory, then compare", true] : ["Map from memory vs. notes", false];
      case "speednotes": return info.notes ? ["Uses your notes", true] : ["Paste notes to compare", false];
      case "cloze": return info.cloze ? [plural(info.cloze, "passage"), true] : [info.mixed ? "No passages yet" : "You'll make some first", false];
      case "feynman": return [ai ? "AI feedback + follow-up questions" : "Self-check", ai];
      case "elaborate": return info.cards ? [ai ? "AI checks your reasoning" : "Uses your cards", true] : ["Needs flashcards", false];
      case "contrast": return ai && (info.cards || info.notes) ? ["AI finds look-alike ideas", true] : info.cards >= 4 ? ["Your most similar cards", true] : ["Needs 4+ cards", false];
      case "spoterror": return ai && (info.cards || info.notes) ? ["AI writes passages to check", true] : info.cards + info.quiz >= 4 ? ["True or false from your cards", true] : ["Needs 4+ cards", false];
      case "sketch": return [ai ? "Canvas + AI feedback on your drawing" : "Canvas, then compare", true];
      case "worked": return ai ? [info.procedural ? "AI problems from your material" : "Best for problem-solving topics", true] : [CTX.loggedIn ? "Needs AI (not set up)" : "Needs AI (log in)", false];
      case "mockexam": return info.cards + info.quiz >= 3 ? [`${plural(Math.min(40, info.cards + info.quiz), "question")} available`, true] : ["Needs 3+ cards or questions", false];
    }
    return ["", false];
  }

  function renderSetup() {
    app.innerHTML = "";
    const wrap = el("div", { class: "container page setup" });
    app.appendChild(wrap);
    PS.add(wrap, el("div", { class: "page-head" },
      el("div", null, el("span", { class: "eyebrow" }, "Study session"), el("h1", null, exam ? "Today's exam session" : "Plan your session"),
        el("p", null, "Pick what to study and what kind of session you need. PrepSession builds the plan from learning research and keeps time, so you just focus.")),
    ));
    if (exam && todayPlan) {
      PS.add(wrap, el("div", { class: "callout ok exam-banner" }, icon("school-outline"),
        el("div", { class: "grow" },
          el("strong", null, `${exam.title}: ${exam.days_left === 0 ? "today" : exam.days_left === 1 ? "tomorrow" : "in " + exam.days_left + " days"}. `),
          todayPlan.focus),
        el("a", { class: "ui-btn sm", href: "exam.php?id=" + exam.id }, "View plan")));
    }

    const left = el("div", { class: "stack lg" });
    const right = el("aside", { class: "plan-panel panel" });
    PS.add(wrap, el("div", { class: "setup-grid" }, left, right));

    /** Re-pick a session type's methods when the deck, time or topic profile changes. */
    const refresh = () => {
      ensureProfiles(refresh);
      if (setup.type !== "custom") setup.methods = typeMethods(setup.type, deckInfo(selectedSummaries()), setup.minutes);
      drawTopic();
      drawTypes();
      drawMethods();
      drawGoalHint();
      drawPlan();
    };

    // ---- 1. Deck(s) ----
    const deckGrid = el("div", { class: "deck-pick" });
    const mixToggle = el("input", { type: "checkbox" });
    mixToggle.checked = setup.mix;
    const mixHint = el("p", { class: "hint mix-hint" });
    const drawDecks = () => {
      deckGrid.innerHTML = "";
      mixHint.textContent = setup.mix ? "Tick several related decks: cards and questions from all of them are shuffled together. Mixing works best for similar topics you might confuse; for vocabulary lists, study one deck at a time." : "";
      const option = (id, title, sub, color, badges) => {
        const input = el("input", { type: setup.mix ? "checkbox" : "radio", name: "deck", value: id ?? "" });
        input.checked = id === null ? !setup.deckIds.length : setup.deckIds.includes(id);
        input.addEventListener("change", () => {
          if (id === null) setup.deckIds = [];
          else if (setup.mix) setup.deckIds = input.checked ? [...new Set([...setup.deckIds, id])] : setup.deckIds.filter((x) => x !== id);
          else setup.deckIds = [id];
          drawDecks();
          refresh();
        });
        return el("label", { class: `deck-option c-${color}` }, input, el("span", { class: "deck-dot" }),
          el("span", { class: "grow" }, el("strong", { class: "truncate" }, title), el("span", { class: "tiny muted" }, sub)), badges);
      };
      CTX.decks.forEach((d) => PS.add(deckGrid, option(d.id, d.title,
        [plural(d.flash_count, "card"), d.quiz_count ? plural(d.quiz_count, "question") : null].filter(Boolean).join(" · "),
        d.color, d.due_count ? el("span", { class: "badge warn" }, d.due_count + " due") : null)));
      if (!setup.mix) PS.add(deckGrid, option(null, "Quick session", "No deck: create as you go", "slate", null));
    };
    mixToggle.addEventListener("change", () => {
      setup.mix = mixToggle.checked;
      if (!setup.mix && setup.deckIds.length > 1) setup.deckIds = setup.deckIds.slice(0, 1);
      drawDecks();
      refresh();
    });
    drawDecks();
    PS.add(left, el("section", { class: "panel pad" },
      el("div", { class: "row between" },
        el("h2", { class: "section-title" }, el("span", { class: "step-num" }, "1"), "What are you studying?"),
        el("div", { class: "row" },
          CTX.decks.length > 1 ? el("label", { class: "switch small", title: "Mix related decks" }, mixToggle, el("span", { class: "track" }), "Mix decks", whyBtn("mix", "")) : null,
          CTX.loggedIn ? el("a", { class: "ui-btn sm ghost", href: "create.php?then=study" }, icon("add"), "New deck") : null)),
      CTX.loggedIn ? null : el("div", { class: "callout mt-2", style: { marginBottom: "12px" } }, icon("person-circle-outline"),
        el("div", { class: "grow" }, el("strong", null, "Studying as a guest."), CTX.shared
          ? ` Try "${CTX.shared.title}" now. Sign up free to keep it in your library with your progress.`
          : " Log in to use saved decks, AI generation and spaced repetition."),
        el("button", { type: "button", class: "ui-btn sm primary", onclick: () => window.openAuthModal(false) }, "Log in")),
      mixHint, deckGrid));

    // ---- 2. Session type (+ methods) ----
    const topicNote = el("div", { class: "topic-note", "aria-live": "polite" });
    const drawTopic = () => {
      topicNote.innerHTML = "";
      const sel = selectedSummaries();
      if (!aiOn() || !sel.length) return;
      const info = deckInfo(sel);
      const p = info.profile;
      if (!p) {
        if (sel.some((d) => profileJobs.has(d.id) && !profileJobs.get(d.id).done)) {
          PS.add(topicNote, el("div", { class: "topic-card is-reading" }, icon("sparkles-outline"), el("span", { class: "small soft" }, "Reading your topic to tailor the session…")));
        }
        return;
      }
      const kind = p.procedures >= Math.max(p.facts, p.concepts) ? "procedures" : p.facts >= p.concepts ? "facts" : "concepts";
      const label = { procedures: "problem-solving steps", facts: "facts to remember", concepts: "ideas and how they connect" }[kind];
      const tips = [];
      if (info.procedural) tips.push("worked examples that fade the help", "spotting errors in solutions");
      if (info.factual) tips.push(p.vocabulary ? "flashcards and fill-in-the-blanks, spaced out" : "recall practice: flashcards, fill-in-the-blanks and quizzes");
      if (info.conceptual) tips.push("explaining why and how", ...(p.confusables ? ["comparing look-alike ideas"] : []), ...(p.visual ? ["sketching it from memory"] : []));
      if (!tips.length) tips.push("a mix of recall and explaining");
      PS.add(topicNote, el("div", { class: "topic-card" }, el("span", { class: "topic-icon" }, icon(DOMAIN_ICON[p.domain] || "school-outline")),
        el("div", { class: "grow" },
          el("div", null, el("strong", null, "Tailored to " + (p.topic || "your topic")), el("span", { class: "small soft" }, ` · mostly ${label} (${p[kind]}%)`)),
          el("p", { class: "small soft" }, "So sessions lean on " + listJoin(tips) + "."),
          p.vocabulary && info.mixed ? el("p", { class: "small soft" }, "Tip: study vocabulary decks one at a time. Mixing word lists doesn't help.") : null,
          info.procedural && sel.length > 1 && !setup.interleave ? el("p", { class: "small soft" }, "Tip: turn on Alternate methods so problem types are mixed.") : null),
        whyBtn("subject", "Why?")));
    };
    const typeGrid = el("div", { class: "type-grid", role: "radiogroup", "aria-label": "Session type" });
    const typeDetail = el("div", { class: "type-detail" });
    const methodBox = el("div", { class: "method-groups" });
    const drawTypes = () => {
      typeGrid.innerHTML = "";
      const rec = recommendType(deckInfo(selectedSummaries()));
      Object.entries(SESSION_TYPES).forEach(([key, tt]) => {
        const input = el("input", { type: "radio", name: "stype", value: key });
        input.checked = setup.type === key;
        input.addEventListener("change", () => {
          setup.type = key;
          store.set("ps_session_type", key);
          refresh();
        });
        PS.add(typeGrid, el("label", { class: "type-tile" + (key === "custom" ? " is-custom" : "") }, input,
          el("span", { class: "type-icon" }, icon(tt.icon)),
          el("span", { class: "type-copy" }, el("strong", null, tt.label), el("span", { class: "small soft" }, tt.blurb)),
          key === rec && !exam ? el("span", { class: "badge ok type-rec" }, "Suggested") : null));
      });
      typeDetail.innerHTML = "";
      if (setup.type !== "custom") {
        PS.add(typeDetail, el("div", { class: "row between" },
          el("div", { class: "type-methods" }, el("span", { class: "small soft" }, "This session uses"),
            setup.methods.map((m) => el("span", { class: "method-chip", style: { "--m": METHODS[m].color } }, icon(METHODS[m].icon), METHODS[m].label, whyBtn(m, "")))),
          el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => { setup.type = "custom"; store.set("ps_session_type", "custom"); refresh(); } }, icon("options-outline"), "Customise")),
          el("p", { class: "hint mt-2" }, "Every session starts with a warm-up and ends with a short wrap-up. ", whyBtn("types", "How sessions are built")));
      }
    };
    const bookends = el("input", { type: "checkbox" });
    bookends.checked = setup.bookends;
    bookends.addEventListener("change", () => { setup.bookends = bookends.checked; store.set("ps_bookends", setup.bookends); drawPlan(); });
    const drawMethods = () => {
      methodBox.innerHTML = "";
      methodBox.hidden = setup.type !== "custom";
      if (methodBox.hidden) return;
      const info = deckInfo(selectedSummaries());
      GROUPS.forEach(([name, sub, keys]) => {
        const grid = el("div", { class: "method-grid" });
        keys.forEach((m) => {
          const meta = METHODS[m];
          const [avail, ready] = availability(m, info);
          const input = el("input", { type: "checkbox", value: m });
          input.checked = setup.methods.includes(m);
          input.addEventListener("change", () => {
            setup.methods = input.checked ? [...setup.methods, m] : setup.methods.filter((x) => x !== m);
            drawPlan();
          });
          PS.add(grid, el("label", { class: "method-tile", style: { "--m": meta.color } }, input,
            el("span", { class: "method-icon" }, icon(meta.icon)),
            el("span", { class: "method-copy" }, el("strong", null, meta.label), el("span", { class: "small soft" }, meta.blurb),
              el("span", { class: "row", style: { gap: "10px" } },
                el("span", { class: "method-avail" + (ready ? " ready" : "") }, icon(ready ? "checkmark-circle" : "ellipse-outline"), avail),
                whyBtn(m))),
            el("span", { class: "method-check" }, icon("checkmark"))));
        });
        PS.add(methodBox, el("div", { class: "method-group" }, el("div", { class: "group-head" }, el("strong", null, name), el("span", { class: "small soft" }, sub)), grid));
      });
      PS.add(methodBox, el("div", { class: "row between mt-2" },
        el("label", { class: "switch small" }, bookends, el("span", { class: "track" }), "Warm-up and wrap-up", whyBtn("types", "")),
        el("button", { type: "button", class: "ui-btn sm soft", onclick: () => {
          setup.methods = recommendMethods(deckInfo(selectedSummaries()));
          drawMethods();
          drawPlan();
          toast("Picked methods that fit what's in your deck.", "success");
        } }, icon("sparkles-outline"), "Recommend for me")));
    };
    drawTypes();
    drawMethods();
    PS.add(left, el("section", { class: "panel pad stack" },
      el("h2", { class: "section-title" }, el("span", { class: "step-num" }, "2"), "What kind of session?"),
      topicNote, typeGrid, typeDetail, methodBox));
    drawTopic();
    ensureProfiles(refresh);

    // ---- 3. Time + goal ----
    const custom = el("input", { type: "number", class: "input", min: "5", max: "240", step: "5", "aria-label": "Custom minutes", style: { width: "92px" } });
    const durChips = el("div", { class: "chips" });
    const presets = [15, 25, 45, 60, 90];
    const drawDur = () => {
      durChips.innerHTML = "";
      presets.forEach((n) => PS.add(durChips, el("button", { type: "button", class: "chip" + (setup.minutes === n ? " on" : ""), onclick: () => { setup.minutes = n; custom.value = ""; drawDur(); refresh(); } }, fmtMin(n))));
      PS.add(durChips, el("label", { class: "row tiny muted", style: { gap: "6px" } }, custom, "min"));
      if (!presets.includes(setup.minutes)) custom.value = setup.minutes;
    };
    custom.addEventListener("input", () => {
      const v = parseInt(custom.value, 10);
      if (v >= 5 && v <= 240) { setup.minutes = v; $$(".chip", durChips).forEach((c) => c.classList.remove("on")); refresh(); }
    });
    drawDur();
    const rhythm = el("div", { class: "seg", role: "radiogroup", "aria-label": "Break rhythm" });
    const drawRhythm = () => {
      rhythm.innerHTML = "";
      [["none", "No breaks"], ["12", "12 + 3"], ["25", "25 + 5"], ["50", "50 + 10"]].forEach(([v, l]) =>
        PS.add(rhythm, el("button", { type: "button", class: setup.rhythm === v ? "on" : "", "aria-pressed": String(setup.rhythm === v), onclick: () => { setup.rhythm = v; drawRhythm(); drawPlan(); } }, l)));
    };
    drawRhythm();
    const inter = el("input", { type: "checkbox" });
    inter.checked = setup.interleave;
    inter.addEventListener("change", () => { setup.interleave = inter.checked; drawPlan(); });
    const goal = el("input", { class: "input", maxlength: "300", placeholder: "e.g. Explain the causes of WW1 without notes" });
    goal.addEventListener("input", () => (setup.goal = goal.value.trim()));
    // Last session's exit ticket: "what's still fuzzy" becomes a goal suggestion.
    const goalHint = el("div");
    const drawGoalHint = () => {
      goalHint.innerHTML = "";
      const last = setup.deckIds.map((id) => (CTX.lastFuzzy || {})[id]).find(Boolean);
      if (!last || goal.value.trim() === last.fuzzy) return;
      PS.add(goalHint, el("div", { class: "fuzzy-hint" }, icon("flag-outline"),
        el("span", { class: "grow" }, "Last time you said this was still fuzzy: ", el("strong", null, `“${last.fuzzy}”`)),
        el("button", { type: "button", class: "ui-btn sm soft", onclick: () => { goal.value = "Get clear on: " + last.fuzzy; setup.goal = goal.value; goalHint.innerHTML = ""; } }, "Make it today's goal")));
    };
    drawGoalHint();
    PS.add(left, el("section", { class: "panel pad stack" },
      el("h2", { class: "section-title" }, el("span", { class: "step-num" }, "3"), "How long, and what for?"),
      el("div", { class: "field" }, el("span", { class: "label" }, "Focus time"), durChips),
      el("div", { class: "row", style: { gap: "28px", alignItems: "flex-end" } },
        el("div", { class: "field" }, el("span", { class: "row label", style: { gap: "6px" } }, "Breaks (minutes of study + minutes of break)", whyBtn("break", "")), rhythm),
        el("label", { class: "switch", title: "Alternate between methods so the same material comes back after a gap" }, inter, el("span", { class: "track" }), "Alternate methods")),
      el("div", { class: "field" }, el("label", null, "Session goal ", el("span", { class: "muted" }, "(optional)")), goalHint, goal,
        el("span", { class: "hint" }, "A specific goal helps you focus. At the end you'll check whether you got there."))));

    // ---- Plan preview ----
    const planBody = el("div");
    const startBtn = el("button", { type: "button", class: "ui-btn primary xl block", onclick: startFromSetup }, icon("play"), "Start session");
    PS.add(right, el("div", { class: "panel-head" }, el("h2", null, icon("list-outline"), "Your plan")), planBody,
      el("div", { class: "plan-foot" }, startBtn, el("p", { class: "hint center mt-2" }, "Shortcuts during the session: ", el("span", { class: "kbd" }, "?"))));

    function drawPlan() {
      const plan = buildPlan({ ...setup, info: deckInfo(selectedSummaries()) });
      planBody.innerHTML = "";
      startBtn.disabled = !plan.length || (setup.mix && setup.deckIds.length < 1);
      if (!plan.length) {
        PS.add(planBody, el("div", { class: "empty" }, icon("hand-left-outline"), el("p", null, "Pick at least one study method.")));
        return;
      }
      const focus = plan.filter((t) => t.kind !== "break").reduce((s, t) => s + t.sec, 0) / 60;
      const breaks = plan.filter((t) => t.kind === "break");
      PS.add(planBody, el("div", { class: "plan-summary" },
        el("div", null, el("strong", null, fmtMin(focus)), el("span", null, "focus")),
        el("div", null, el("strong", null, String(plan.length - breaks.length)), el("span", null, "tasks")),
        el("div", null, el("strong", null, fmtMin(focus + breaks.reduce((s, b) => s + b.sec, 0) / 60)), el("span", null, breaks.length ? "with breaks" : "no breaks"))));
      const list = el("ol", { class: "plan-list" });
      let shown = -1;
      plan.forEach((t) => {
        const pi = PHASE_ORDER.indexOf(t.phase);
        if (t.kind !== "break" && pi > shown) {
          shown = pi;
          PS.add(list, el("li", { class: "phase-head" }, PHASES[t.phase] || t.phase));
        }
        const meta = taskMeta(t);
        PS.add(list, el("li", { class: t.kind === "break" ? "is-break" : "", style: { "--m": meta.color } },
          el("span", { class: "plan-icon" }, icon(meta.icon)),
          el("span", { class: "grow truncate" }, t.title),
          el("span", { class: "plan-time" }, fmtClock(t.sec))));
      });
      PS.add(planBody, list);
    }
    drawPlan();
  }

  async function startFromSetup(e) {
    const btn = e.currentTarget;
    btn.classList.add("is-loading");
    let decks = [];
    try {
      decks = await Promise.all(setup.deckIds.map((id) => (CTX.shared && id === CTX.shared.id ? Promise.resolve(CTX.shared)
        : api.get(`api/decks.php?action=get&id=${id}`).then((r) => r.deck))));
    } catch (err) {
      toast(err.message, "error");
      btn.classList.remove("is-loading");
      return;
    }
    const deck = decks.length === 0 ? blankDeck() : decks.length === 1 ? decks[0] : mergeDecks(decks);
    const plan = buildPlan({ ...setup, info: deckInfo(decks.length ? decks : [deck]) });
    if (CTX.loggedIn) {
      const [block, brk] = RHYTHMS[setup.rhythm] || RHYTHMS[25];
      const save = { session_minutes: setup.minutes, break_min: brk, focus_block_min: block || 25, interleave: setup.interleave };
      if (setup.type === "custom") save.methods = setup.methods; // presets don't overwrite your custom picks
      api.post("api/settings.php", save).catch(() => {});
    }
    startRunner({ deck, plan, mode: "session", methods: setup.methods, plannedMin: setup.minutes, deckIds: setup.deckIds, examId: exam ? exam.id : null, goal: setup.goal, type: setup.type });
  }

  /** Several decks → one in-memory deck. Edits (notes, maps, new cards) go to the first deck. */
  function mergeDecks(decks) {
    const tag = (list, d) => list.map((c) => ({ ...c, deck_id: d.id, deck_title: d.title }));
    return {
      id: decks[0].id,
      primaryId: decks[0].id,
      mixed: true,
      title: decks.map((d) => d.title).join(" + "),
      subject: decks[0].subject,
      color: decks[0].color,
      cards: PS.shuffle(decks.flatMap((d) => tag(d.cards, d))),
      quiz: PS.shuffle(decks.flatMap((d) => tag(d.quiz, d))),
      cloze: decks.flatMap((d) => d.cloze),
      mindmap: (decks.find((d) => hasMap(d)) || {}).mindmap || null,
      notes: decks.filter((d) => (d.notes || "").trim()).map((d) => `## ${d.title}\n\n${d.notes}`).join("\n\n"),
      summary: decks.map((d) => d.summary).filter(Boolean).join("\n"),
    };
  }

  // ===========================================================================
  // Runner
  // ===========================================================================
  let R = null;

  function freshStats() {
    return {
      cardsReviewed: 0, correct: 0, incorrect: 0, again: 0,
      created: { flash: 0, quiz: 0, cloze: 0 }, methods: {}, recall: [], feynman: [], distractions: 0, revealed: 0,
      calibration: { guess: { n: 0, c: 0 }, unsure: { n: 0, c: 0 }, sure: { n: 0, c: 0 } }, hypercorrect: 0,
      pretest: { n: 0, c: 0 }, parked: [],
    };
  }

  async function startRunner({ deck, plan, mode, methods, plannedMin, resume, deckIds = [], examId = null, goal = "", type = "custom" }) {
    R = {
      deck, plan, mode, methods, deckIds, examId, goal, type,
      idx: resume ? resume.idx : 0,
      sessionId: resume ? resume.sessionId : null,
      activeSec: resume ? resume.activeSec : 0,
      stats: resume ? { ...freshStats(), ...resume.stats } : freshStats(),
      paused: false,
      remaining: resume ? resume.remaining : plan[0].sec,
      deadline: 0,
      lastTick: Date.now(),
      timeUpAt: 0,
      workspace: null,
      plannedMin: plannedMin || 0,
      startedAt: resume ? resume.startedAt : Date.now(),
      finished: false,
    };
    document.body.classList.add("in-session");
    renderRunner();

    if (CTX.loggedIn && !R.sessionId) {
      try {
        const res = await api.post("api/sessions.php", {
          action: "start", deck_ids: deckIds.length ? deckIds : deck.id ? [deck.id] : [], exam_id: examId, goal, mode, methods,
          planned_min: plannedMin, tasks_total: plan.filter((t) => t.kind !== "break").length,
        });
        R.sessionId = res.id;
      } catch (err) {
        toast("Couldn't start logging this session: " + err.message, "warn");
      }
    }
    runTask(R.idx, !!resume);
    R.timer = setInterval(tick, 250);
    requestWakeLock();
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("keydown", onKey);
    saveSnapshot();
  }

  const ui = {};

  function renderRunner() {
    app.innerHTML = "";
    const deck = R.deck;
    ui.segments = el("div", { class: "seg-track", "aria-hidden": "true" },
      R.plan.map((t) => el("span", { class: "seg-piece" + (t.kind === "break" ? " brk" : ""), title: t.title, style: { flexGrow: String(t.sec || 1), "--m": t.kind === "break" ? "#c9c3a3" : taskMeta(t).color } }, el("i"))));
    ui.totalClock = el("span", { class: "run-total", title: "Time left in session" });
    ui.pauseBtn = el("button", { type: "button", class: "ui-btn icon ghost", "aria-label": "Pause (P)", title: "Pause (P)", onclick: togglePause }, icon("pause"));
    ui.focusBtn = el("button", { type: "button", class: "ui-btn icon ghost", "aria-label": "Focus mode (F)", title: "Focus mode (F)", onclick: toggleFocus }, icon("expand-outline"));
    const endBtn = el("button", { type: "button", class: "ui-btn sm ghost", onclick: endEarly }, icon("stop-circle-outline"), "End");
    const soundImg = () => PS.pxIcon(PS.soundOn() ? "sound-on" : "sound-off", "halo");
    ui.soundBtn = el("button", { type: "button", class: "ui-btn icon ghost sound-btn", "aria-label": "Sound cues", "aria-pressed": String(PS.soundOn()), title: "Sound cues between tasks", onclick: () => {
      PS.setSound(!PS.soundOn());
      ui.soundBtn.setAttribute("aria-pressed", String(PS.soundOn()));
      PS.fill(ui.soundBtn, soundImg());
      toast(PS.soundOn() ? "Sound cues on." : "Sound cues off.");
    } }, soundImg());
    ui.tutorBtn = el("button", { type: "button", class: "ui-btn sm tutor-toggle", "aria-pressed": "false", "aria-controls": "tutorPanel",
      title: "Ask the tutor about this material (A)", onclick: () => toggleTutor() }, icon("chatbubbles-outline"), el("span", { class: "tutor-toggle-label" }, "Tutor"));
    ui.tutorPanel = el("aside", { class: "tutor-panel", id: "tutorPanel", "aria-label": "Tutor", hidden: true });
    ui.parkBtn = el("button", { type: "button", class: "ui-btn icon ghost park-btn", "aria-label": "Park a thought (T)", title: "Park a distracting thought for later (T)", onclick: parkThought }, icon("file-tray-outline"), el("span", { class: "park-count", hidden: true }));

    const topbar = el("div", { class: "run-top" },
      el("div", { class: "run-top-inner" },
        el("div", { class: "run-deck" }, el("span", { class: `deck-dot c-${deck.color || "sage"}` }), el("span", { class: "truncate" }, deck.title)),
        el("div", { class: "run-progress" }, ui.segments),
        el("div", { class: "run-controls" }, ui.tutorBtn, ui.totalClock, ui.soundBtn, ui.parkBtn, ui.pauseBtn, ui.focusBtn,
          el("button", { type: "button", class: "ui-btn icon ghost", "aria-label": "Keyboard shortcuts (?)", title: "Shortcuts (?)", onclick: showHelp }, icon("help-circle-outline")),
          endBtn)));

    ui.taskIcon = el("span", { class: "task-icon" });
    ui.taskEyebrow = el("span", { class: "eyebrow" });
    ui.taskTitle = el("h1", { class: "task-title" });
    ui.taskDesc = el("p", { class: "task-desc" });
    ui.taskWhy = el("span");
    ui.ringFill = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 120 120");
    const track = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    [track, ui.ringFill].forEach((c) => { c.setAttribute("cx", "60"); c.setAttribute("cy", "60"); c.setAttribute("r", "52"); svg.appendChild(c); });
    track.setAttribute("class", "ring-track");
    ui.ringFill.setAttribute("class", "ring-fill");
    ui.ringFill.setAttribute("stroke-dasharray", "326.7");
    ui.clock = el("strong");
    ui.clockSub = el("span");
    ui.ring = el("div", { class: "ring task-ring", style: { "--size": "104px", "--stroke": "9px" } }, svg, el("div", { class: "ring-label" }, ui.clock, ui.clockSub));
    ui.plusBtn = el("button", { type: "button", class: "ui-btn sm ghost", title: "Add 2 minutes", onclick: () => extend(120) }, icon("add"), "2 min");
    ui.nextBtn = el("button", { type: "button", class: "ui-btn sm", title: "Next task (N)", onclick: () => nextTask() }, "Next task", icon("arrow-forward"));
    ui.timeUp = el("div", { class: "time-up", hidden: true });

    ui.header = el("section", { class: "task-head panel" },
      ui.taskIcon,
      el("div", { class: "task-copy" }, el("div", { class: "row", style: { gap: "10px" } }, ui.taskEyebrow, ui.taskWhy), ui.taskTitle, ui.taskDesc),
      el("div", { class: "task-timer" }, ui.ring, el("div", { class: "row", style: { justifyContent: "center", gap: "4px" } }, ui.plusBtn, ui.nextBtn)));

    // "Have a question?" bar next to the task: type or tap a prompt and the tutor opens with it.
    ui.askInput = el("input", { class: "ask-input", type: "text", maxlength: "500", "aria-label": "Ask the tutor a question about this task",
      placeholder: "Have a question? Ask the tutor…" });
    ui.askInput.addEventListener("keydown", (e) => e.stopPropagation()); // typing here must not trigger session shortcuts
    ui.askChips = el("div", { class: "ask-chips" });
    ui.askBar = el("form", { class: "ask-bar", hidden: true, onsubmit: (e) => { e.preventDefault(); askTutor(ui.askInput.value.trim()); ui.askInput.value = ""; } },
      el("span", { class: "ask-icon", "aria-hidden": "true" }, icon("chatbubbles-outline")), ui.askInput, ui.askChips,
      el("button", { type: "submit", class: "ui-btn sm primary ask-send" }, "Ask"));

    ui.workspace = el("section", { class: "workspace" });
    ui.upNext = el("ol", { class: "upnext-list" });
    ui.liveStats = el("div", { class: "live-stats" });
    const side = el("aside", { class: "run-side" },
      R.goal ? el("div", { class: "panel goal-card" }, el("div", { class: "panel-head" }, el("h3", null, icon("flag-outline"), "Your goal")), el("p", { class: "panel-body small" }, R.goal)) : null,
      el("div", { class: "panel" }, el("div", { class: "panel-head" }, el("h3", null, icon("list-outline"), "Up next")), ui.upNext),
      el("div", { class: "panel" }, el("div", { class: "panel-head" }, el("h3", null, icon("stats-chart-outline"), "This session")), ui.liveStats));

    ui.pausedVeil = el("div", { class: "paused-veil", hidden: true },
      el("div", { class: "paused-card" }, icon("pause-circle"), el("h2", null, "Paused"), el("p", { class: "soft" }, "Take your time. The clock is stopped."),
        el("button", { type: "button", class: "ui-btn primary lg", onclick: togglePause }, icon("play"), "Resume")));

    PS.add(app, topbar, el("div", { class: "container run-grid" }, el("div", { class: "run-main" }, ui.header, ui.askBar, ui.timeUp, ui.workspace), side), ui.tutorPanel, ui.pausedVeil);
    ui.topbar = topbar;
    if (store.get("ps_tutor_open", false) && window.matchMedia("(min-width: 1100px)").matches) toggleTutor(true);
  }

  // ===========================================================================
  // Tutor: a side panel next to the task, grounded in this session's material
  // ===========================================================================
  let tutorApi = null;
  function placeTutor() {
    if (!ui.tutorPanel || ui.tutorPanel.hidden || !ui.topbar) return;
    ui.tutorPanel.style.top = Math.max(0, ui.topbar.getBoundingClientRect().bottom) + "px";
  }
  window.addEventListener("resize", placeTutor, { passive: true });
  window.addEventListener("scroll", placeTutor, { passive: true });

  function toggleTutor(force) {
    if (!ui.tutorPanel) return;
    const open = typeof force === "boolean" ? force : ui.tutorPanel.hidden;
    ui.tutorPanel.hidden = !open;
    document.body.classList.toggle("tutor-open", open);
    ui.tutorBtn.setAttribute("aria-pressed", String(open));
    store.set("ps_tutor_open", open);
    if (!open) { if (PS.voice) PS.voice.stop(); return; }
    buildTutor();
    placeTutor();
    if (tutorApi && tutorApi.shown) tutorApi.shown();
  }

  /** Open the tutor and, if there's a question, send it. */
  function askTutor(text) {
    toggleTutor(true);
    if (text && tutorApi && tutorApi.ask) tutorApi.ask(text);
  }

  // Tasks where a tutor would do the work for you (recall from memory, tests, teaching) don't offer the bar.
  const NO_ASK = new Set(["break", "exit", "warmup", "pretest", "mockExam", "blurtRecall", "mindRecall", "mindFree", "feynman", "sketch"]);
  function drawAskBar(t) {
    if (!ui.askBar) return;
    ui.askBar.hidden = NO_ASK.has(t.kind);
    if (ui.askBar.hidden) return;
    const onCards = ["flashReview", "quizRun", "clozeRun"].includes(t.kind);
    const making = ["flashCreate", "quizCreate", "clozeCreate"].includes(t.kind);
    const prompts = onCards
      ? [["Explain this card", "I don't get the card I'm on. Can you help me understand it?"], ["Give me an example", "Can you give me a concrete example of this?"]]
      : making
        ? [["What's most important?", "Which ideas in this material matter most for my exam?"], ["Explain a tricky part", "What's the trickiest idea in this material? Explain it simply."]]
        : [["Explain it simply", "Explain the main idea of this topic in simple words."], ["Quiz me", "Ask me a question to check I really understand this topic."]];
    PS.fill(ui.askChips, prompts.map(([label, text]) => el("button", { type: "button", class: "chip", onclick: () => askTutor(text) }, label)));
  }

  function buildTutor() {
    if (ui.tutorPanel.firstChild) return;
    const body = el("div", { class: "tutor-panel-body" });
    PS.add(ui.tutorPanel,
      el("div", { class: "tutor-panel-head" },
        el("div", { class: "grow" }, el("strong", null, icon("chatbubbles-outline"), " Tutor"),
          el("span", { class: "tiny muted" }, "Ask anything about this material. It knows your notes and the card you're on.")),
        el("button", { type: "button", class: "ui-btn icon ghost sm", "aria-label": "Close the tutor", title: "Close (A)", onclick: () => toggleTutor(false) }, icon("close-outline"))),
      body);
    if (!aiOn() || !window.PSTutor) {
      PS.add(body, el("div", { class: "empty compact" }, icon("chatbubbles-outline"),
        el("h3", null, CTX.loggedIn ? "Confirm your email to use the tutor" : "Log in to use the tutor"),
        el("p", null, "The tutor answers questions about your notes while you study: explaining a card, giving an example, or quizzing you."),
        CTX.loggedIn ? null : el("button", { type: "button", class: "ui-btn primary", onclick: () => window.openAuthModal(false) }, "Log in")));
      return;
    }
    tutorApi = window.PSTutor.tool({
      context: () => ({ card: R.focus, title: R.deck && R.deck.title }),
      ai: (payload) => api.post("api/ai.php", { action: "tutor", deck_id: R.deck.primaryId || R.deck.id, deck_ids: R.deckIds, ...payload }),
      addCard: (card) => addCards("flash", [card]),
    }).build(body);
  }

  function runTask(i, resuming = false) {
    if (R.workspace && R.workspace.destroy) {
      try { R.workspace.destroy(); } catch (_) { /* ignore */ }
    }
    R.idx = i;
    const t = R.plan[i];
    if (!resuming) R.remaining = t.sec;
    R.deadline = t.sec ? Date.now() + R.remaining * 1000 : 0;
    R.timeUpAt = 0;
    R.paused = false;
    ui.pausedVeil.hidden = true;
    ui.timeUp.hidden = true;
    PS.fill(ui.pauseBtn, icon("pause"));

    const meta = taskMeta(t);
    ui.header.style.setProperty("--m", meta.color);
    PS.fill(ui.taskIcon, icon(meta.icon));
    const focusTasks = R.plan.filter((x) => x.kind !== "break");
    const n = focusTasks.indexOf(t) + 1;
    const phase = t.phase && PHASES[t.phase] && !["warmup", "wrap"].includes(t.phase) ? PHASES[t.phase] + " · " : "";
    ui.taskEyebrow.textContent = t.kind === "break" ? "Break" : R.mode === "review" ? "Spaced review" : `Task ${n} of ${focusTasks.length} · ${phase}${meta.label}`;
    PS.fill(ui.taskWhy, whyBtn(whyKey(t), "Why this works"));
    ui.taskTitle.textContent = t.title;
    drawAskBar(t);
    window.PSRoomActivity = () => (R && !R.finished ? "session:" + (t.kind === "break" ? "on a break" : meta.label) : "browsing");
    ui.taskDesc.textContent = t.desc || "";
    ui.ring.hidden = !t.sec;
    ui.plusBtn.hidden = !t.sec || t.kind === "break";
    PS.fill(ui.nextBtn, ...(i === R.plan.length - 1 ? ["Finish", icon("checkmark")] : t.kind === "break" ? ["Skip break", icon("play-skip-forward")] : ["Next task", icon("arrow-forward")]));

    ui.lastShown = ui.lastRest = null;
    Array.from(ui.segments.children).forEach((s, j) => {
      s.classList.toggle("done", j < i);
      s.classList.toggle("current", j === i);
      s.firstChild.style.transform = j < i ? "scaleX(1)" : "scaleX(0)";
    });
    drawUpNext();
    drawLiveStats();

    const factory = PS.Workspaces[t.kind] || (t.kind === "mindBuild" ? PS.Workspaces.mindFree : null);
    ui.workspace.innerHTML = "";
    ui.workspace.className = "workspace ws-" + t.kind;
    if (factory) {
      R.focus = null;
      R.workspace = factory(workspaceCtx(t)) || {};
      if (R.workspace.el) ui.workspace.appendChild(R.workspace.el);
    } else {
      R.workspace = {};
      PS.add(ui.workspace, el("div", { class: "panel empty" }, el("p", null, "This step couldn't load. Skip to the next one.")));
    }
    if (!resuming && i > 0) chime(t.kind === "break" ? "break" : "next");
    saveSnapshot();
  }

  function workspaceCtx(task) {
    return {
      task, deck: R.deck, stats: R.stats, mode: R.mode,
      loggedIn: CTX.loggedIn,
      aiOn: !!(CTX.aiConfigured && CTX.loggedIn),
      confidenceCheck: prefs.confidence_check !== false,
      sessionId: () => R.sessionId,
      next: () => nextTask(),
      changed: () => { drawLiveStats(); saveSnapshotSoon(); },
      review: reviewCard,
      answerQuiz,
      tally: (correct) => { R.stats[correct ? "correct" : "incorrect"]++; drawLiveStats(); },
      addCards,
      saveDeck,
      ai: (action, payload) => api.post("api/ai.php", { action, deck_id: R.deck.primaryId || R.deck.id, deck_ids: R.deckIds, ...payload }),
      remainingSec: () => (R.plan[R.idx].sec ? Math.max(0, (R.deadline - Date.now()) / 1000) : null),
      showWhy,
      // What the student is looking at, for the Tutor (answers stay hidden until revealed).
      setFocus: (f) => { R.focus = f || null; },
    };
  }

  // ---- data operations used by workspaces ----
  async function reviewCard(card, rating) {
    R.stats.cardsReviewed++;
    if (rating === 1) R.stats.again++;
    drawLiveStats();
    if (!CTX.loggedIn || !card.id) {
      Object.assign(card, PS.srsLocal(card, rating));
      return card;
    }
    try {
      const res = await api.post("api/cards.php", { action: "review", id: card.id, rating, session_id: R.sessionId });
      Object.assign(card, res.card);
      if (res.exam_capped) R.stats.examCapped = (R.stats.examCapped || 0) + 1;
    } catch (err) {
      toast("Review not saved: " + err.message, "warn");
    }
    return card;
  }

  async function answerQuiz(card, correct, confidence = null) {
    R.stats[correct ? "correct" : "incorrect"]++;
    if (confidence && R.stats.calibration[confidence]) {
      R.stats.calibration[confidence].n++;
      if (correct) R.stats.calibration[confidence].c++;
      if (confidence === "sure" && !correct) R.stats.hypercorrect++;
    }
    drawLiveStats();
    if (!CTX.loggedIn || !card.id) return card;
    try {
      const res = await api.post("api/cards.php", { action: "review", id: card.id, correct, confidence, session_id: R.sessionId });
      Object.assign(card, res.card);
    } catch (err) {
      toast("Answer not saved: " + err.message, "warn");
    }
    return card;
  }

  let deckCreating = null;
  /** Quick sessions get a real deck the first time the user creates something. */
  async function ensureDeck() {
    if (R.deck.id || !CTX.loggedIn) return R.deck.primaryId || R.deck.id;
    if (!deckCreating) {
      const title = "Quick session · " + new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
      deckCreating = api.post("api/decks.php", { action: "create", title, source: "manual" }).then((res) => {
        R.deck.id = res.id;
        R.deck.title = title;
        $(".run-deck .truncate").textContent = title;
        toast(`Saving what you create to a new deck: "${title}".`, "success");
        return res.id;
      }).finally(() => (deckCreating = null));
    }
    return deckCreating;
  }

  async function addCards(kind, items) {
    const list = kind === "quiz" ? R.deck.quiz : R.deck.cards;
    R.stats.created[kind === "quiz" ? "quiz" : "flash"] += items.length;
    drawLiveStats();
    if (!CTX.loggedIn) {
      const local = items.map((it) => ({ ...it, id: null, state: "new", fsrs: { state: 0 }, reps: 0, choices: it.choices || [], extra: it.extra || "" }));
      list.push(...local);
      saveSnapshotSoon();
      return local;
    }
    const deckId = await ensureDeck();
    const res = await api.post("api/cards.php", { action: "add", deck_id: deckId, kind, items });
    list.push(...res.cards);
    if (R.deck.mixed) toast(`Added to "${(R.deck.title || "").split(" + ")[0]}".`);
    return res.cards;
  }

  const pendingDeck = {};
  async function flushDeckNow() {
    const fields = { ...pendingDeck };
    Object.keys(pendingDeck).forEach((k) => delete pendingDeck[k]);
    if (!Object.keys(fields).length || !CTX.loggedIn) return;
    try {
      const id = await ensureDeck();
      await api.post("api/decks.php", { action: "update", id, fields });
    } catch (err) {
      toast("Couldn't save: " + err.message, "warn");
    }
  }
  const flushDeck = PS.debounce(flushDeckNow, 800);

  function saveDeck(fields) {
    Object.assign(R.deck, fields);
    // In a mixed session the combined notes/passages aren't one deck's; only save maps/notes to a single deck.
    if (R.deck.mixed) return;
    Object.assign(pendingDeck, fields);
    flushDeck();
    saveSnapshotSoon();
  }

  // ---- timer ----
  function tick() {
    if (!R || R.finished) return;
    const now = Date.now();
    const dt = (now - R.lastTick) / 1000;
    R.lastTick = now;
    const t = R.plan[R.idx];
    if (R.paused) return;
    if (dt > 0 && dt < 30 && t.kind !== "break") {
      R.activeSec += dt;
      const key = t.kind === "pretest" ? "quiz" : t.method;
      R.stats.methods[key] = (R.stats.methods[key] || 0) + dt;
    }
    // Timing runs every 250 ms for accuracy, but the DOM is only touched when the
    // displayed second changes (keeps an idle session near 0% CPU).
    if (t.sec) {
      R.remaining = Math.max(0, (R.deadline - now) / 1000);
      const shown = Math.ceil(R.remaining);
      if (shown !== ui.lastShown) {
        ui.lastShown = shown;
        ui.clock.textContent = fmtClock(shown);
        ui.clockSub.textContent = R.remaining <= 0 ? "time's up" : "left";
        const done = 1 - R.remaining / t.sec;
        ui.ringFill.setAttribute("stroke-dashoffset", String(326.7 * done));
        ui.ring.classList.toggle("low", R.remaining <= 30 && R.remaining > 0);
        const seg = ui.segments.children[R.idx];
        if (seg) seg.firstChild.style.transform = `scaleX(${Math.min(1, done).toFixed(3)})`;
      }
      if (R.remaining <= 0) onTimeUp();
    }
    const rest = Math.ceil(R.mode === "review" ? R.activeSec : R.plan.slice(R.idx + 1).reduce((s, x) => s + (x.sec || 0), 0) + (t.sec ? R.remaining : 0));
    if (rest !== ui.lastRest) {
      ui.lastRest = rest;
      ui.totalClock.textContent = fmtClock(rest);
    }
    if (Math.floor(now / 1000) % 15 === 0 && dt < 1) saveSnapshotSoon();
  }

  function onTimeUp() {
    const t = R.plan[R.idx];
    if (R.timeUpAt) {
      const left = 15 - Math.floor((Date.now() - R.timeUpAt) / 1000);
      const c = ui.timeUp.querySelector(".tu-count");
      if (c) c.textContent = String(Math.max(0, left));
      if (left <= 0) nextTask();
      return;
    }
    R.timeUpAt = Date.now();
    if (t.kind === "break") {
      chime("next");
      nextTask();
      return;
    }
    chime("warn");
    if (R.workspace && R.workspace.onTimeUp) R.workspace.onTimeUp();
    const last = R.idx === R.plan.length - 1;
    PS.fill(ui.timeUp, icon("alarm-outline"),
      el("span", { class: "grow" }, el("strong", null, "Time's up. "), last ? "Finishing in " : "Moving on in ", el("span", { class: "tu-count" }, "15"), "s."),
      el("button", { type: "button", class: "ui-btn sm", onclick: () => extend(120) }, icon("add"), "2 more min"),
      el("button", { type: "button", class: "ui-btn sm primary", onclick: () => nextTask() }, last ? "Finish now" : "Next task"));
    ui.timeUp.hidden = false;
  }

  function extend(sec) {
    const t = R.plan[R.idx];
    if (!t.sec) return;
    if (R.remaining <= 0) R.deadline = Date.now();
    R.deadline += sec * 1000;
    t.sec += sec;
    R.timeUpAt = 0;
    ui.timeUp.hidden = true;
    const seg = $$(".seg-piece", ui.segments)[R.idx];
    if (seg) seg.style.flexGrow = String(t.sec);
    ui.lastShown = null;
    toast(`Added ${Math.round(sec / 60)} minutes.`);
  }

  function togglePause() {
    if (!R) return;
    R.paused = !R.paused;
    const t = R.plan[R.idx];
    if (R.paused) {
      R.remaining = t.sec ? Math.max(0, (R.deadline - Date.now()) / 1000) : 0;
    } else {
      R.deadline = Date.now() + R.remaining * 1000;
      R.lastTick = Date.now();
    }
    ui.pausedVeil.hidden = !R.paused;
    PS.fill(ui.pauseBtn, icon(R.paused ? "play" : "pause"));
    if (!R.paused) ui.pauseBtn.focus();
    saveSnapshot();
  }

  function nextTask() {
    if (!R || R.finished) return;
    R.stats.tasksDone = (R.stats.tasksDone || 0) + (R.plan[R.idx].kind !== "break" ? 1 : 0);
    if (R.idx >= R.plan.length - 1) {
      finish("completed");
      return;
    }
    runTask(R.idx + 1);
  }

  async function endEarly() {
    const ok = await confirm({ title: "End this session?", body: "Everything you've done so far is saved, and the time counts toward your stats.", confirmText: "End session" });
    if (ok) finish("ended");
  }

  /**
   * "Park a thought": write down an unrelated to-do that pops up and deal with
   * it after the session. Making a plan for an unfinished task stops it from
   * intruding (Masicampo & Baumeister, 2011).
   */
  function parkThought() {
    if (!R || R.finished) return;
    const input = el("input", { class: "input", maxlength: "200", placeholder: "e.g. Reply to Sam about Saturday" });
    const list = el("ul", { class: "bullets small soft" }, R.stats.parked.map((p) => el("li", null, p)));
    const m = modal({
      title: "Park a thought", size: "sm",
      body: el("div", { class: "stack" },
        el("p", { class: "soft small" }, "Something on your mind that isn't this? Write it down and let it go: you'll see it on your recap."),
        input, R.stats.parked.length ? list : null),
      actions: [
        { label: "Cancel", value: null },
        { label: "Park it", variant: "primary", onClick: () => save() },
      ],
    });
    const save = () => {
      const v = input.value.trim();
      if (!v) return false;
      R.stats.parked = [...R.stats.parked, v].slice(-20);
      const c = ui.parkBtn.querySelector(".park-count");
      c.hidden = false;
      c.textContent = String(R.stats.parked.length);
      drawLiveStats();
      saveSnapshotSoon();
      toast("Parked. Back to it.", "success");
      return true;
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (save() !== false) m.close(true);
      }
    });
  }

  // ---- focus mode, help, keys ----
  function toggleFocus() {
    const on = !document.body.classList.contains("focus-mode");
    document.body.classList.toggle("focus-mode", on);
    PS.fill(ui.focusBtn, icon(on ? "contract-outline" : "expand-outline"));
    try {
      if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
      if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } catch (_) { /* ignore */ }
  }

  function showHelp() {
    const rows = [
      ["Space", "Flip card / reveal"], ["1 to 4", "Rate a card (Again · Hard · Good · Easy) or pick an answer"],
      ["1 to 3", "After answering a quiz: how sure were you (Guess · Unsure · Sure)"],
      ["1 to 4", "Tell Them Apart: sort into a column · Spot the Error (cards): True / False"], ["← →", "Mock exam: previous / next question"],
      ["Enter", "Submit / continue"], ["N", "Next task"], ["P", "Pause / resume"], ["F", "Focus mode"], ["T", "Park a distracting thought for later"], ["E", "Explain this card (AI)"], ["A", "Open or close the tutor"], ["?", "This help"],
    ];
    modal({ title: "Keyboard shortcuts", size: "sm", body: el("table", { class: "keys" }, rows.map(([k, d]) => el("tr", null, el("td", null, el("span", { class: "kbd" }, k)), el("td", null, d)))), actions: [{ label: "Got it", variant: "primary" }] });
  }

  function onKey(e) {
    if (!R || R.finished || document.body.classList.contains("modal-open")) return;
    const typing = e.target.closest("input, textarea, select, [contenteditable=true]");
    if (R.workspace && R.workspace.onKey && R.workspace.onKey(e, typing)) return;
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "p") { e.preventDefault(); togglePause(); }
    else if (k === "n") { e.preventDefault(); nextTask(); }
    else if (k === "f") { e.preventDefault(); toggleFocus(); }
    else if (k === "t") { e.preventDefault(); parkThought(); }
    else if (k === "a") { e.preventDefault(); toggleTutor(); }
    else if (e.key === "?") { e.preventDefault(); showHelp(); }
    else if (e.key === "Escape" && document.body.classList.contains("focus-mode")) toggleFocus();
  }

  // ---- side panels ----
  function drawUpNext() {
    ui.upNext.innerHTML = "";
    const rest = R.plan.slice(R.idx + 1, R.idx + 6);
    if (!rest.length) {
      PS.add(ui.upNext, el("li", { class: "muted" }, icon("flag-outline"), "Last task, finish strong"));
      return;
    }
    rest.forEach((t) => {
      const meta = taskMeta(t);
      PS.add(ui.upNext, el("li", { style: { "--m": meta.color } }, el("span", { class: "plan-icon" }, icon(meta.icon)), el("span", { class: "grow truncate" }, t.title), el("span", { class: "muted tiny" }, t.sec ? fmtClock(t.sec) : "")));
    });
    if (R.plan.length - R.idx - 1 > 5) PS.add(ui.upNext, el("li", { class: "muted tiny" }, `+ ${R.plan.length - R.idx - 6} more`));
  }

  function drawLiveStats() {
    if (!ui.liveStats) return;
    const s = R.stats;
    const answered = s.correct + s.incorrect;
    const sure = s.calibration && s.calibration.sure;
    const items = [
      ["time-outline", "Studied", fmtMin(R.activeSec / 60)],
      s.cardsReviewed ? ["albums-outline", "Cards reviewed", String(s.cardsReviewed)] : null,
      answered ? ["checkmark-done-outline", "Accuracy", Math.round((s.correct / answered) * 100) + "%"] : null,
      sure && sure.n >= 3 ? ["speedometer-outline", "When sure, right", Math.round((sure.c / sure.n) * 100) + "%"] : null,
      s.created.flash + s.created.quiz ? ["add-circle-outline", "Created", plural(s.created.flash + s.created.quiz, "card")] : null,
      s.recall.length ? ["flash-outline", "Recall score", s.recall[s.recall.length - 1] + "%"] : null,
      s.mock ? ["school-outline", "Mock exam", s.mock.pct + "%"] : null,
      s.elaborate && s.elaborate.n ? ["bulb-outline", "Ideas explained", String(s.elaborate.n)] : null,
      s.contrast && s.contrast.n ? ["git-compare-outline", "Told apart", `${s.contrast.c}/${s.contrast.n}`] : null,
      s.spoterror && s.spoterror.total ? ["search-outline", "Errors found", `${s.spoterror.found}/${s.spoterror.total}`] : null,
      s.parked && s.parked.length ? ["file-tray-outline", "Parked thoughts", String(s.parked.length)] : null,
    ].filter(Boolean);
    PS.fill(ui.liveStats, ...items.map(([ic, l, v]) => el("div", { class: "live-row" }, icon(ic), el("span", { class: "grow" }, l), el("strong", null, v))));
  }
  setInterval(() => R && !R.finished && !R.paused && drawLiveStats(), 15000);

  // ---- persistence: resume + logging ----
  function snapshot() {
    return {
      v: 2, savedAt: Date.now(), mode: R.mode, methods: R.methods, plan: R.plan, idx: R.idx,
      remaining: R.plan[R.idx].sec ? Math.max(0, R.paused ? R.remaining : (R.deadline - Date.now()) / 1000) : 0,
      activeSec: R.activeSec, stats: R.stats, sessionId: R.sessionId, startedAt: R.startedAt, plannedMin: R.plannedMin,
      deckIds: R.deckIds, examId: R.examId, goal: R.goal, type: R.type,
      deck: R.deck.id && !R.deck.mixed ? null : R.deck, deckId: R.deck.mixed ? null : R.deck.id,
    };
  }
  function saveSnapshot() {
    if (R && !R.finished) store.set(RESUME_KEY, snapshot());
  }
  const saveSnapshotSoon = PS.debounce(saveSnapshot, 1000);

  function finishPayload(status) {
    return {
      action: "finish", id: R.sessionId, status, deck_id: R.deck.primaryId || R.deck.id,
      active_sec: Math.round(R.activeSec),
      tasks_done: R.stats.tasksDone || 0,
      tasks_total: R.plan.filter((t) => t.kind !== "break").length,
      cards_reviewed: R.stats.cardsReviewed,
      correct: R.stats.correct,
      incorrect: R.stats.incorrect,
      stats: {
        methods: Object.fromEntries(Object.entries(R.stats.methods).map(([k, v]) => [k, Math.round(v)])),
        again: R.stats.again, created: R.stats.created, recall: R.stats.recall, feynman: R.stats.feynman,
        distractions: R.stats.distractions, planned_min: R.plannedMin, mode: R.mode,
        calibration: R.stats.calibration, hypercorrect: R.stats.hypercorrect, pretest: R.stats.pretest,
        exam_capped: R.stats.examCapped || 0, type: R.type,
        warmup: R.stats.warmup, exit: R.stats.exit, parked: R.stats.parked, typed: R.stats.typed, mock: R.stats.mock,
        elaborate: R.stats.elaborate, contrast: R.stats.contrast, spoterror: R.stats.spoterror, sketch: R.stats.sketch, worked: R.stats.worked,
      },
    };
  }

  function onPageHide() {
    if (!R || R.finished) return;
    saveSnapshot();
    if (Object.keys(pendingDeck).length && R.deck.id) api.beacon("api/decks.php", { action: "update", id: R.deck.id, fields: pendingDeck });
    if (R.sessionId) api.beacon("api/sessions.php", finishPayload("ended"));
  }

  function onVisibility() {
    if (document.hidden && R && !R.finished && !R.paused) R.stats.distractions++;
  }

  let wakeLock = null;
  async function requestWakeLock() {
    try {
      if ("wakeLock" in navigator) {
        wakeLock = await navigator.wakeLock.request("screen");
        document.addEventListener("visibilitychange", async () => {
          if (wakeLock !== null && document.visibilityState === "visible" && R && !R.finished) wakeLock = await navigator.wakeLock.request("screen");
        });
      }
    } catch (_) { /* not supported / denied */ }
  }

  async function finish(status) {
    if (!R || R.finished) return;
    R.finished = true;
    clearInterval(R.timer);
    if (R.workspace && R.workspace.destroy) { try { R.workspace.destroy(); } catch (_) { /* ignore */ } }
    window.removeEventListener("pagehide", onPageHide);
    document.removeEventListener("keydown", onKey);
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    store.remove(RESUME_KEY);
    chime("done");

    app.innerHTML = "";
    PS.add(app, el("div", { class: "container page" }, el("div", { class: "panel empty" }, el("div", { class: "spinner", style: { margin: "0 auto" } }), el("p", { class: "mt-3" }, "Wrapping up your session…"))));

    const payload = finishPayload(status);
    if (CTX.loggedIn && R.sessionId) {
      try {
        await flushDeckNow();
        await api.post("api/sessions.php", payload);
        location.href = `studyRecap.php?id=${R.sessionId}&fresh=1`;
        return;
      } catch (err) {
        toast("Couldn't save the session: " + err.message, "error");
      }
    }
    store.set("ps_last_local_session", { ...payload, deckTitle: R.deck.title, goal: R.goal, summary: R.deck.summary, finishedAt: Date.now() });
    const d = R.deck;
    // A guest's own material is kept as a draft to save after signing up (a shared deck is added to their library then anyway).
    if (!CTX.loggedIn && !d.shared && (d.cards.length || d.quiz.length || d.cloze.length || hasMap(d))) {
      store.set("ps_ai_draft_0", { savedAt: Date.now(), preview: { title: d.title === "Quick session" ? "My study session" : d.title, subject: d.subject, color: "sage", summary: d.summary, notes: d.notes, cards: d.cards, quiz: d.quiz, cloze: d.cloze, mindmap: d.mindmap, source: "manual" } });
    }
    location.href = "studyRecap.php?local=1";
  }

  // ===========================================================================
  // Spaced review mode
  // ===========================================================================
  async function startReview() {
    app.innerHTML = "";
    PS.add(app, el("div", { class: "container page" }, el("div", { class: "skeleton", style: { height: "320px" } })));
    try {
      const deckId = CTX.deck ? CTX.deck.id : null;
      const q = await api.get("api/cards.php?action=queue" + (deckId ? "&deck_id=" + deckId : ""));
      const queue = [...q.due, ...q.new];
      if (!queue.length) {
        app.innerHTML = "";
        PS.add(app, el("div", { class: "container page narrow" }, el("div", { class: "panel empty", style: { padding: "48px 24px" } },
          icon("checkmark-done-circle-outline"), el("h3", null, "All caught up"),
          el("p", null, deckId ? "Nothing in this deck is due for review. Cards come back automatically right before you'd forget them." : "Nothing is due and there are no new cards waiting. Create a deck or add cards to keep learning."),
          el("div", { class: "row", style: { justifyContent: "center" } },
            el("a", { class: "ui-btn primary", href: "prepSession.php" + (deckId ? "?deck=" + deckId : "") }, icon("play"), "Start a full session"),
            el("a", { class: "ui-btn", href: "dashboard.php" }, "Dashboard")))));
        return;
      }
      const deck = CTX.deck ? { ...CTX.deck, cards: queue } : { ...blankDeck(), title: "Spaced review · all decks", cards: queue };
      const plan = [{ kind: "flashReview", method: "flashcards", title: `${plural(q.due.length, "card")} due${q.new.length ? ` + ${q.new.length} new` : ""}`, desc: "Answer in your head before flipping, then rate how well you knew it. The schedule adapts to you.", sec: 0, queue: true }];
      startRunner({ deck, plan, mode: "review", methods: ["flashcards"], plannedMin: 0, deckIds: deckId ? [deckId] : [] });
    } catch (err) {
      app.innerHTML = "";
      PS.add(app, el("div", { class: "container page" }, el("div", { class: "callout bad" }, icon("alert-circle-outline"), el("div", null, err.message))));
    }
  }

  // ===========================================================================
  // Boot
  // ===========================================================================
  async function boot() {
    const snap = store.get(RESUME_KEY);
    if (snap && (snap.v === 1 || snap.v === 2) && Date.now() - snap.savedAt < 4 * 3600 * 1000 && snap.plan && snap.plan[snap.idx]) {
      const resume = await new Promise((resolve) => {
        modal({
          title: "Resume your session?",
          body: el("div", null, el("p", null, `You were ${Math.round(snap.activeSec / 60)} min into a session (task ${snap.idx + 1} of ${snap.plan.length}: ${snap.plan[snap.idx].title}).`),
            el("p", { class: "muted small" }, "Saved " + PS.timeAgo(new Date(snap.savedAt).toISOString().replace("T", " ").slice(0, 19)) + ".")),
          dismissable: false,
          actions: [{ label: "Start fresh", value: false }, { label: "Resume", variant: "primary", value: true }],
          onClose: (v) => resolve(v === true),
        });
      });
      if (resume) {
        let deck = snap.deck || blankDeck();
        if (snap.deckId) {
          try {
            deck = (await api.get(`api/decks.php?action=get&id=${snap.deckId}`)).deck;
          } catch (_) {
            deck = blankDeck();
          }
        }
        if (snap.mode === "review") deck.cards = deck.cards.filter((c) => c.state === "new" || (c.due_at && c.due_at <= new Date().toISOString().replace("T", " ").slice(0, 19)));
        startRunner({ deck, plan: snap.plan, mode: snap.mode, methods: snap.methods, plannedMin: snap.plannedMin, resume: snap, deckIds: snap.deckIds || [], examId: snap.examId || null, goal: snap.goal || "", type: snap.type || "custom" });
        return;
      }
      store.remove(RESUME_KEY);
    }
    if (CTX.review) startReview();
    else renderSetup();
  }

  boot();
})();
