/**
 * PrepSession client core, loaded on every page (in <head>, before page scripts).
 *
 * window.PS exposes:
 *   api.get/post/upload  JSON helpers that attach the CSRF token and surface errors
 *   el(tag, attrs, ...children)  DOM builder; strings become TEXT nodes (never HTML),
 *                                so AI output and user content can't inject markup
 *   toast, confirm, modal        lightweight UI feedback
 *   METHODS, fmt*, plural, chime, fuzzyGrade, srsPreview, store
 *   voice.speak/listen, readButton, dictateButton   read aloud + spoken answers
 */
(function () {
  "use strict";

  const PREP = window.PREP || { loggedIn: false, csrf: "" };

  // ---- DOM helpers ------------------------------------------------------
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === "class") node.className = v;
        else if (k === "dataset") Object.assign(node.dataset, v);
        else if (k === "style" && typeof v === "object") {
          for (const [prop, val] of Object.entries(v)) {
            // Custom properties (--x) must go through setProperty; Object.assign silently drops them.
            if (prop.startsWith("--")) node.style.setProperty(prop, val);
            else node.style[prop] = val;
          }
        }
        else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === "html") throw new Error("el(): raw html is not allowed");
        else if (v === true) node.setAttribute(k, "");
        else node.setAttribute(k, v);
      }
    }
    append(node, children);
    return node;
  }

  function append(node, children) {
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      node.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  /** Null-safe Element.append / replaceChildren (the DOM versions render null as "null"). */
  function add(node, ...children) {
    return append(node, children);
  }
  function fill(node, ...children) {
    node.textContent = "";
    return append(node, children);
  }

  function icon(name, cls) {
    return el("ion-icon", { name, class: cls, "aria-hidden": "true" });
  }

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // ---- API ----------------------------------------------------------------
  class ApiError extends Error {
    constructor(message, status, data) {
      super(message);
      this.status = status;
      this.data = data;
    }
  }

  /** A plain message for a failed request that came back without one of its own. */
  function failMessage(status) {
    if (status === 0) return "Couldn't connect. Check your internet connection and try again.";
    if (status === 413) return "That's too big to upload. Try a smaller file, or fewer files.";
    if (status === 504) return "That took too long to finish. Try again, maybe with less material.";
    if (status >= 500) return `Something went wrong on our side (error ${status}). Try again in a moment.`;
    return `Something went wrong (error ${status}). Refresh the page and try again.`;
  }

  /**
   * The message to show for a failed request. Our API sends a string; the host
   * (e.g. Vercel, when a request is too big or runs too long) sends an object.
   */
  function errorText(data, status) {
    const e = data && data.error;
    if (typeof e === "string" && e) return e;
    const detail = e && typeof e === "object" ? `${e.code || ""} ${e.message || ""}` : "";
    if (/TIMEOUT/i.test(detail) || status === 504) return "That took longer than the server allows. Try shorter notes, or split a big file into smaller parts.";
    if (/PAYLOAD_TOO_LARGE|TOO_LARGE/i.test(detail) || status === 413) return "That's too big to upload. Keep files under 4 MB in total, or split them into parts.";
    const code = (detail.match(/\b[A-Z][A-Z_]{5,}\b/) || [])[0];
    return failMessage(status) + (code ? ` (${code})` : "");
  }

  async function handle(res) {
    let data = {};
    try {
      data = await res.json();
    } catch (_) {
      /* non-JSON */
    }
    if (!res.ok || data.ok === false) {
      const msg = errorText(data, res.status);
      if (res.status === 401 && window.openAuthModal) window.openAuthModal(false);
      throw new ApiError(msg, res.status, data);
    }
    return data;
  }

  const api = {
    async get(url) {
      let res;
      try {
        res = await fetch(url, { headers: { Accept: "application/json" }, credentials: "same-origin" });
      } catch (e) {
        throw new ApiError("You appear to be offline. Check your connection.", 0);
      }
      return handle(res);
    },
    async post(url, payload = {}) {
      let res;
      try {
        res = await fetch(url, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ ...payload, csrf: PREP.csrf }),
        });
      } catch (e) {
        throw new ApiError("You appear to be offline. Check your connection.", 0);
      }
      return handle(res);
    },
    /** Multipart upload with progress (0..1), using XHR for upload events. */
    upload(url, formData, onProgress, signal) {
      formData.append("csrf", PREP.csrf);
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        if (signal) {
          signal.addEventListener("abort", () => {
            xhr.abort();
            reject(new ApiError("Cancelled.", -1));
          });
        }
        xhr.open("POST", url);
        xhr.setRequestHeader("Accept", "application/json");
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
        xhr.onload = () => {
          let data = {};
          try {
            data = JSON.parse(xhr.responseText);
          } catch (_) {
            /* ignore */
          }
          if (xhr.status >= 200 && xhr.status < 300 && data.ok !== false) resolve(data);
          else reject(new ApiError(errorText(data, xhr.status), xhr.status, data));
        };
        xhr.onerror = () => reject(new ApiError("Couldn't connect. Check your internet connection and try again.", 0));
        xhr.ontimeout = () => reject(new ApiError("The request timed out. Try again.", 0));
        xhr.timeout = 240000;
        xhr.send(formData);
      });
    },
    /** Fire-and-forget POST that survives page unload. */
    beacon(url, payload) {
      const body = JSON.stringify({ ...payload, csrf: PREP.csrf });
      if (navigator.sendBeacon) {
        return navigator.sendBeacon(url, new Blob([body], { type: "application/json" }));
      }
      fetch(url, { method: "POST", body, keepalive: true, headers: { "Content-Type": "application/json" } });
      return true;
    },
  };

  // ---- Toasts -------------------------------------------------------------
  function toast(message, type = "info", opts = {}) {
    let stack = $(".toast-stack");
    if (!stack) {
      stack = el("div", { class: "toast-stack", "aria-live": "polite" });
      document.body.appendChild(stack);
    }
    const icons = { info: "information-circle", success: "checkmark-circle", error: "alert-circle", warn: "warning" };
    const t = el("div", { class: `toast toast--${type}`, role: type === "error" ? "alert" : "status" },
      opts.img ? pxIcon(opts.img) : icon(icons[type] || icons.info),
      el("span", { class: "toast-msg" }, message),
      opts.action ? el("button", { class: "toast-action", type: "button", onclick: () => { opts.action.fn(); dismiss(); } }, opts.action.label) : null,
    );
    stack.appendChild(t);
    requestAnimationFrame(() => t.classList.add("show"));
    const dismiss = () => {
      t.classList.remove("show");
      setTimeout(() => t.remove(), 250);
    };
    setTimeout(dismiss, opts.duration || (type === "error" ? 6000 : 3200));
    return dismiss;
  }

  // ---- Modal / confirm ----------------------------------------------------
  let openModals = 0;

  function modal({ title, body, actions = [], size = "md", onClose, dismissable = true } = {}) {
    const previouslyFocused = document.activeElement;
    const backdrop = el("div", { class: "modal-backdrop" });
    const dialog = el("div", { class: `modal modal--${size}`, role: "dialog", "aria-modal": "true" });
    const close = (result) => {
      backdrop.classList.remove("show");
      document.removeEventListener("keydown", onKey, true);
      setTimeout(() => backdrop.remove(), 200);
      openModals = Math.max(0, openModals - 1);
      if (!openModals) document.body.classList.remove("modal-open");
      if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus();
      onClose && onClose(result);
    };
    const onKey = (e) => {
      if (e.key === "Escape" && dismissable) {
        e.stopPropagation();
        close(null);
      }
      if (e.key === "Tab") trapFocus(e, dialog);
    };

    if (title) {
      const titleId = "m" + Math.random().toString(36).slice(2);
      dialog.setAttribute("aria-labelledby", titleId);
      dialog.appendChild(el("div", { class: "modal-head" },
        el("h2", { id: titleId }, title),
        dismissable ? el("button", { class: "ui-btn icon ghost", type: "button", "aria-label": "Close", onclick: () => close(null) }, icon("close-outline")) : null,
      ));
    }
    const bodyEl = el("div", { class: "modal-body" });
    if (body instanceof Node) bodyEl.appendChild(body);
    else if (body != null) bodyEl.appendChild(el("p", null, body));
    dialog.appendChild(bodyEl);

    if (actions.length) {
      const foot = el("div", { class: "modal-foot" });
      actions.forEach((a) => {
        foot.appendChild(el("button", {
          class: `ui-btn ${a.variant || "ghost"}`, type: "button",
          onclick: async (e) => {
            if (a.onClick) {
              const r = await a.onClick(e, { close });
              if (r === false) return;
            }
            close(a.value);
          },
        }, a.label));
      });
      dialog.appendChild(foot);
    }

    backdrop.appendChild(dialog);
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop && dismissable) close(null);
    });
    document.body.appendChild(backdrop);
    document.body.classList.add("modal-open");
    openModals++;
    document.addEventListener("keydown", onKey, true);
    requestAnimationFrame(() => {
      backdrop.classList.add("show");
      const focusable = dialog.querySelector("[autofocus], input, textarea, select, .modal-foot .primary, .modal-foot .danger, button");
      focusable && focusable.focus();
    });
    return { close, dialog, body: bodyEl };
  }

  function trapFocus(e, root) {
    const items = $$('a[href], button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])', root)
      .filter((n) => n.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  /** A pixel-art icon from assets/img/icons (rendered crisp at any size). */
  function pxIcon(name, cls = "") {
    return el("img", { class: "px " + cls, src: `assets/img/icons/${name}.png`, alt: "" });
  }

  /**
   * Confirm dialog. Destructive actions show the pixel trash can by default;
   * pass pic: "recycle" for things that come back (resets), or pic: null.
   */
  function confirmDialog({ title = "Are you sure?", body = "", confirmText = "Confirm", danger = false, pic } = {}) {
    const picture = pic === undefined ? (danger ? "trash" : null) : pic;
    const content = picture
      ? el("div", { class: "modal-pic" }, pxIcon(picture, "halo"), el("div", null, body ? el("p", null, body) : el("p", { class: "soft" }, "This can't be undone.")))
      : body;
    return new Promise((resolve) => {
      modal({
        title, body: content, size: "sm",
        actions: [
          { label: "Cancel", variant: "ghost", value: false },
          { label: confirmText, variant: danger ? "danger" : "primary", value: true },
        ],
        onClose: (v) => resolve(v === true),
      });
    });
  }

  // ---- Formatting -----------------------------------------------------------
  const plural = (n, word, pl) => `${n} ${n === 1 ? word : pl || word + "s"}`;

  function fmtClock(sec) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const mm = String(m).padStart(h ? 2 : 1, "0");
    return h ? `${h}:${mm}:${String(s).padStart(2, "0")}` : `${mm}:${String(s).padStart(2, "0")}`;
  }

  function fmtMin(min) {
    min = Math.round(min);
    const h = Math.floor(min / 60);
    const m = min % 60;
    if (h && m) return `${h}h ${m}m`;
    if (h) return `${h}h`;
    return `${m}m`;
  }

  function fmtInterval(days) {
    if (days < 1 / 24) return `${Math.max(1, Math.round(days * 1440))}m`;
    if (days < 1) return `${Math.round(days * 24)}h`;
    if (days < 30) return `${Math.round(days)}d`;
    if (days < 365) return `${Math.round(days / 30)}mo`;
    return `${(days / 365).toFixed(1)}y`;
  }

  function timeAgo(utc) {
    if (!utc) return "never";
    const t = Date.parse(utc.replace(" ", "T") + "Z");
    const diff = (Date.now() - t) / 1000;
    if (diff < 60) return "just now";
    if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
    if (diff < 172800) return "yesterday";
    if (diff < 604800) return `${Math.floor(diff / 86400)} days ago`;
    return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ---- Study methods (keep in sync with study_methods() in helpers.php) ----
  const METHODS = {
    flashcards: { label: "Flashcards", icon: "albums-outline", color: "#4f7a4a", blurb: "Recall, flip, rate. Each card comes back right before you'd forget it." },
    quiz: { label: "Self-Quizzing", icon: "help-circle-outline", color: "#3d6e5f", blurb: "Answer, rate your confidence, then see. Mistakes come back until you get them." },
    mindmap: { label: "Mind Mapping", icon: "git-network-outline", color: "#6a4c93", blurb: "Map what you remember, then compare with the reference." },
    speednotes: { label: "Speed Notes", icon: "flash-outline", color: "#c98a1b", blurb: "Write down everything you remember, then find the gaps." },
    cloze: { label: "Fill in the Blanks", icon: "create-outline", color: "#3d8a7a", blurb: "Complete key passages from memory." },
    feynman: { label: "Feynman Technique", icon: "chatbubbles-outline", color: "#a5432f", blurb: "Explain a concept simply, then answer your student's questions." },
    elaborate: { label: "Why & How", icon: "bulb-outline", color: "#b0702a", blurb: "Explain why each fact is true or how two ideas connect, then check your reasoning." },
    contrast: { label: "Tell Them Apart", icon: "git-compare-outline", color: "#5d6b3a", blurb: "Sort examples between look-alike ideas until you can tell them apart." },
    spoterror: { label: "Spot the Error", icon: "search-outline", color: "#c4523b", blurb: "Find and fix the mistakes hidden in a short explanation." },
    sketch: { label: "Sketch It", icon: "brush-outline", color: "#a4508f", blurb: "Draw a diagram from memory, then compare it with the source." },
    worked: { label: "Worked Examples", icon: "footsteps-outline", color: "#7a5a30", blurb: "Study a solved problem, finish a half-solved one, then solve one yourself." },
    mockexam: { label: "Mock Exam", icon: "school-outline", color: "#3f4a45", blurb: "A timed, mixed test with no hints. Results and review at the end." },
  };

  // ---- Spaced repetition (FSRS-6, see assets/js/fsrs.js) --------------------
  let scheduler = null;
  function fsrs() {
    if (!scheduler && window.FSRS) {
      const r = PREP.settings && PREP.settings.desired_retention ? PREP.settings.desired_retention : 0.9;
      scheduler = window.FSRS.createScheduler({ desiredRetention: r });
    }
    return scheduler;
  }

  /** Next interval in days for each rating {1..4}, for labelling the buttons. */
  function srsPreview(card) {
    const s = fsrs();
    const state = card.fsrs || { state: 0, step: null, stability: null, difficulty: null, last_review: null };
    const out = s ? s.preview(state, Math.floor(Date.now() / 1000)) : { 1: 60, 2: 330, 3: 600, 4: 86400 * 8 };
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v / 86400]));
  }

  /** Schedule a card locally (guests): returns updated fsrs state + due. */
  function srsLocal(card, rating) {
    const now = Math.floor(Date.now() / 1000);
    const next = fsrs().review(card.fsrs || { state: 0 }, rating, now);
    return {
      fsrs: { state: next.state, step: next.step, stability: next.stability, difficulty: next.difficulty, last_review: next.last_review, due: next.due },
      due_at: new Date(next.due * 1000).toISOString().replace("T", " ").slice(0, 19),
      state: next.state === 2 && next.stability >= 21 ? "mastered" : "learning",
    };
  }

  // ---- Answer checking ------------------------------------------------------
  function normalizeAnswer(s) {
    return String(s || "")
      .replace(/\\(?:[dt]?frac|sqrt|left|right|cdot|times|mathrm|text)\b/g, " ") // LaTeX commands: "\\frac{1}{2}" matches "1/2"
      .replace(/\\[()[\]]/g, " ")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/\bsqrt\b|√/g, " ")
      .replace(/[^\p{L}\p{N}\s.]/gu, " ")
      .replace(/\b(the|a|an)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  /**
   * Lenient local grading: exact after normalisation, small typos, or all key
   * words present. Returns {correct, close}. "close" means worth an AI re-check.
   */
  function fuzzyGrade(given, expected) {
    const g = normalizeAnswer(given);
    const x = normalizeAnswer(expected);
    if (!g) return { correct: false, close: false };
    if (g === x) return { correct: true, close: false };
    const dist = levenshtein(g, x);
    const tol = x.length <= 4 ? 0 : x.length <= 8 ? 1 : Math.floor(x.length * 0.18);
    if (dist <= tol) return { correct: true, close: false };
    const keyWords = x.split(" ").filter((w) => w.length > 3);
    if (keyWords.length >= 2) {
      const gw = new Set(g.split(" "));
      const hit = keyWords.filter((w) => gw.has(w) || [...gw].some((v) => v.length > 3 && levenshtein(v, w) <= 1)).length;
      if (hit / keyWords.length >= 0.8) return { correct: true, close: false };
      if (hit / keyWords.length >= 0.4) return { correct: false, close: true };
    }
    return { correct: false, close: dist <= Math.max(3, x.length * 0.4) || g.split(" ").length >= 3 };
  }

  // ---- Math: LaTeX (KaTeX, loaded on demand) + tidier plain-text math ---------
  //
  // AI output writes math as LaTeX in \( … \) (inline) or \[ … \] (display); $$ … $$
  // works too. A MutationObserver typesets such text wherever it appears (cards,
  // quizzes, mind maps, tutor replies…) and only downloads KaTeX on pages that have
  // math. Plain-text math people type (x^2, sqrt(x), <=, !=) becomes superscripts
  // and symbols. Inputs, textareas and editable areas keep the source as typed.
  const math = (() => {
    const KATEX = "assets/vendor/katex-0.19.0/";
    const DELIM = /\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$/g;
    const HAS_DELIM = /\\\(|\\\[|\$\$/;
    const ASCII = /\^|sqrt\(|<=|>=|!=|->|\+\/-/;
    const SKIP = "script,style,textarea,input,select,option,code,pre,svg,[contenteditable],[data-no-math],.math,.katex";
    const SUP = /([\p{L}\p{N})\]])\^(\{[^{}]{1,24}\}|\([^()]{1,24}\)|[+-]?[\p{L}\p{N}.]{1,8})/gu;
    let katexP = null;

    function load() {
      if (window.katex) return Promise.resolve(window.katex);
      katexP = katexP || new Promise((resolve, reject) => {
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = KATEX + "katex.min.css";
        document.head.appendChild(css);
        const js = document.createElement("script");
        js.src = KATEX + "katex.min.js";
        js.onload = () => resolve(window.katex);
        js.onerror = () => { katexP = null; reject(new Error("KaTeX failed to load")); };
        document.head.appendChild(js);
      });
      return katexP;
    }

    // A JSON reply that under-escaped "\frac" or "\theta" arrives with a form feed or
    // tab in place of the backslash. Inside math those characters are never meant.
    const repair = (tex) => tex
      .replace(/\f/g, "\\f").replace(/\t/g, "\\t").replace(/\x08/g, "\\b").replace(/\r/g, "\\r")
      .replace(/\n(?=(?:eq|e|eg|abla|ot|otin|u|i|ewline|mid|leq|geq|exists|parallel|cong|sim|subseteq|supseteq|subset|supset)(?![a-zA-Z]))/g, "\\n")
      .trim();

    /** Plain text → nodes, with x^2 as a superscript and <=, !=, sqrt( … as symbols. */
    function tidy(text) {
      const t = text.replace(/<=>/g, "⇔").replace(/<=/g, "≤").replace(/>=/g, "≥").replace(/!=/g, "≠")
        .replace(/\+\/-/g, "±").replace(/->/g, "→").replace(/(^|[^\p{L}])sqrt\(/gu, "$1√(");
      const out = [];
      let last = 0;
      for (const m of t.matchAll(SUP)) {
        const at = m.index + m[1].length;
        out.push(document.createTextNode(t.slice(last, at)));
        const exp = /^[{(].*[})]$/.test(m[2]) ? m[2].slice(1, -1) : m[2];
        out.push(el("sup", { class: "math-sup" }, exp));
        last = m.index + m[0].length;
      }
      out.push(document.createTextNode(t.slice(last)));
      return out;
    }

    /** Replace one text node with typeset math + tidied text (if anything changes). */
    function handle(node) {
      const v = node.nodeValue;
      if (!v || !node.parentNode || !(HAS_DELIM.test(v) || ASCII.test(v))) return;
      const parts = [];
      const spans = [];
      let last = 0;
      for (const m of v.matchAll(DELIM)) {
        parts.push(...tidy(v.slice(last, m.index)));
        const display = m[2] !== undefined || m[3] !== undefined;
        const tex = repair(m[1] ?? m[2] ?? m[3]);
        const span = el("span", { class: "math" + (display ? " math-display" : ""), "data-tex": tex }, tex);
        spans.push(span);
        parts.push(span);
        last = m.index + m[0].length;
      }
      parts.push(...tidy(v.slice(last)));
      const before = v;
      const after = parts.map((p) => p.textContent).join("");
      if (!spans.length && after === before && !parts.some((p) => p.nodeName === "SUP")) return;
      const frag = document.createDocumentFragment();
      parts.filter((p) => p.nodeType !== 3 || p.nodeValue).forEach((p) => frag.appendChild(p));
      node.parentNode.replaceChild(frag, node);
      if (spans.length) {
        load().then((katex) => spans.forEach((span) => {
          try {
            katex.render(span.dataset.tex, span, { displayMode: span.classList.contains("math-display"), throwOnError: false, strict: "ignore", output: "htmlAndMathml" });
          } catch (_) { /* leave the source text */ }
        })).catch(() => {});
      }
    }

    function scan(root) {
      if (!root || !root.isConnected) return;
      if (root.nodeType === 3) {
        if (root.parentElement && !root.parentElement.closest(SKIP)) handle(root);
        return;
      }
      if (root.nodeType !== 1 || root.closest(SKIP)) return;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (t) => ((HAS_DELIM.test(t.nodeValue) || ASCII.test(t.nodeValue)) && !t.parentElement.closest(SKIP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
      });
      const found = [];
      while (walker.nextNode()) found.push(walker.currentNode);
      found.forEach(handle);
    }

    const queued = new Set();
    let pending = false;
    const flush = () => { pending = false; const nodes = [...queued]; queued.clear(); nodes.forEach(scan); };
    const queue = (n) => { queued.add(n); if (!pending) { pending = true; requestAnimationFrame(flush); } };
    const start = () => {
      scan(document.body);
      new MutationObserver((muts) => muts.forEach((m) => (m.type === "characterData" ? queue(m.target) : m.addedNodes.forEach(queue))))
        .observe(document.body, { childList: true, subtree: true, characterData: true });
    };
    if (document.body) start();
    else document.addEventListener("DOMContentLoaded", start, { once: true });

    // ---- Speech: say math in words instead of reading out symbols ----
    const GREEK = "alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega";
    const WORDS = {
      cdot: " times ", times: " times ", div: " divided by ", pm: " plus or minus ", mp: " minus or plus ",
      leq: " is less than or equal to ", le: " is less than or equal to ", geq: " is greater than or equal to ", ge: " is greater than or equal to ",
      neq: " is not equal to ", ne: " is not equal to ", approx: " is approximately ", equiv: " is equivalent to ", propto: " is proportional to ",
      to: " to ", rightarrow: " to ", Rightarrow: " implies ", implies: " implies ", infty: " infinity ", int: " the integral of ", iint: " the double integral of ",
      sum: " the sum of ", prod: " the product of ", lim: " the limit ", partial: " partial ", nabla: " del ", degree: " degrees ", circ: " degrees ",
      in: " in ", notin: " not in ", subset: " subset of ", cup: " union ", cap: " intersection ", forall: " for all ", exists: " there exists ",
      sin: " sine ", cos: " cosine ", tan: " tangent ", ln: " natural log of ", log: " log ", exp: " e to the ", dots: " and so on ", ldots: " and so on ", cdots: " and so on ",
    };
    function speakTex(tex) {
      let t = repair(String(tex || "")).replace(/\\[,;:! ]/g, " ");
      // Bounded integrals, sums and limits first, while their ^ and _ are intact.
      const bound = "\\{([^{}]*)\\}|([^\\s{}\\\\])";
      t = t.replace(new RegExp("\\\\(int|sum|prod)\\s*_\\s*(?:" + bound + ")\\s*\\^\\s*(?:" + bound + ")", "g"), (m, op, a1, a2, b1, b2) =>
          ` the ${op === "int" ? "integral" : op === "sum" ? "sum" : "product"} from ${a1 ?? a2} to ${b1 ?? b2} of `)
        .replace(/\\lim\s*_\s*\{([^{}]*)\}/g, (m, a) => " the limit as " + a.replace(/\\to|\\rightarrow/g, " approaches ") + " of ");
      // Innermost groups first: exponents/subscripts without nested braces, then fractions and roots.
      for (let i = 0; i < 4; i++) {
        t = t.replace(/\^\s*\{\s*2\s*\}|\^\s*2(?![\d])/g, " squared ").replace(/\^\s*\{\s*3\s*\}|\^\s*3(?![\d])/g, " cubed ")
          .replace(/\^\s*\{([^{}]*)\}/g, " to the power of $1 ").replace(/_\s*\{([^{}]*)\}/g, " sub $1 ")
          .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, " $1 over $2 ")
          .replace(/\\sqrt\s*\[([^\]]*)\]\s*\{([^{}]*)\}/g, " the $1-th root of $2 ")
          .replace(/\\sqrt\s*\{([^{}]*)\}/g, " the square root of $1 ")
          .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|vec|hat|bar|overline)\s*\{([^{}]*)\}/g, " $1 ");
      }
      t = t.replace(/\^\s*(-?\w)/g, " to the power of $1 ").replace(/_\s*(\w)/g, " sub $1 ")
        .replace(/\\(left|right|big|Big|bigg|Bigg)\b/g, " ")
        .replace(new RegExp("\\\\(" + GREEK + ")\\b", "g"), " $1 ")
        .replace(/\\([a-zA-Z]+)/g, (m, c) => WORDS[c] ?? " " + c + " ")
        .replace(/=/g, " equals ").replace(/\+/g, " plus ").replace(/(\S)\s*-\s*(\S)/g, "$1 minus $2").replace(/</g, " is less than ").replace(/>/g, " is greater than ")
        .replace(/[{}\\]/g, " ");
      return t.replace(/\s+/g, " ").trim();
    }
    /** Text with LaTeX and plain-text math turned into words (for read-aloud). */
    function speakable(text) {
      return String(text || "")
        .replace(DELIM, (m, a, b, c) => " " + speakTex(a ?? b ?? c) + " ")
        .replace(/([\p{L}\p{N})])\^\(?2\)?(?!\d)/gu, "$1 squared").replace(/([\p{L}\p{N})])\^\(?3\)?(?!\d)/gu, "$1 cubed")
        .replace(/([\p{L}\p{N})])\^\(?([+-]?[\p{L}\p{N}.]+)\)?/gu, "$1 to the power of $2")
        .replace(/(^|[^\p{L}])(?:sqrt|√)\(/gu, "$1 the square root of (").replace(/≤|<=/g, " is less than or equal to ").replace(/≥|>=/g, " is greater than or equal to ")
        .replace(/≠|!=/g, " is not equal to ").replace(/±|\+\/-/g, " plus or minus ");
    }
    /** Read-aloud text for a piece of the page: typeset math is spoken from its source. */
    function speakNode(node) {
      const clone = node.cloneNode(true);
      clone.querySelectorAll(".math[data-tex]").forEach((m) => m.replaceWith(" " + speakTex(m.dataset.tex) + " "));
      clone.querySelectorAll("sup.math-sup").forEach((m) => m.replaceWith(m.textContent === "2" ? " squared " : m.textContent === "3" ? " cubed " : " to the power of " + m.textContent + " "));
      return clone;
    }
    // ---- Plain text: for places that can't show typeset math (canvas exports, sizing) ----
    const SUBS = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋", a: "ₐ", e: "ₑ", i: "ᵢ", j: "ⱼ", n: "ₙ", o: "ₒ", x: "ₓ", k: "ₖ", m: "ₘ", t: "ₜ" };
    const SUPS = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", n: "ⁿ", i: "ⁱ" };
    const SYM = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", omega: "ω",
      Delta: "Δ", Sigma: "Σ", Omega: "Ω", Pi: "Π", Phi: "Φ", cdot: "·", times: "×", div: "÷", pm: "±", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈",
      to: "→", rightarrow: "→", Rightarrow: "⇒", infty: "∞", int: "∫", sum: "Σ", prod: "Π", partial: "∂", nabla: "∇", in: "∈", circ: "°", degree: "°", sqrt: "√" };
    function plainTex(tex) {
      let t = repair(String(tex || "")).replace(/\\lim\s*_\s*\{([^{}]*)\}/g, "lim($1)");
      const sup = (x) => ([...x].every((c) => SUPS[c]) ? [...x].map((c) => SUPS[c]).join("") : "^(" + x + ")");
      const sub = (x) => ([...x].every((c) => SUBS[c]) ? [...x].map((c) => SUBS[c]).join("") : "_(" + x + ")");
      const wrap = (x) => (x.length > 1 ? `(${x})` : x);
      for (let i = 0; i < 4; i++) {
        t = t.replace(/\^\s*\{([^{}]*)\}/g, (m, a) => sup(a)).replace(/_\s*\{([^{}]*)\}/g, (m, a) => sub(a))
          .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (m, a, b) => wrap(a) + "/" + wrap(b))
          .replace(/\\sqrt\s*\{([^{}]*)\}/g, (m, a) => "√" + wrap(a))
          .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, "$1");
      }
      return t.replace(/\^\s*([\w+-])/g, (m, a) => sup(a)).replace(/_\s*([\w+-])/g, (m, a) => sub(a))
        .replace(/\\(left|right)\b/g, "").replace(/\\[,;:! ]/g, " ")
        .replace(/\\([a-zA-Z]+)/g, (m, c) => SYM[c] ?? c).replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
    }
    /** Text with LaTeX turned into readable plain text (x², √x, (a)/(b), π). */
    const plain = (text) => String(text || "").replace(DELIM, (m, a, b, c) => plainTex(a ?? b ?? c));
    return { scan, load, speakTex, speakable, speakNode, plain };
  })();

  // ---- Voice: read aloud + spoken answers -------------------------------------
  //
  // speak() uses ElevenLabs (via api/voice.php, key stays on the server) when the
  // site has it configured and the student is logged in, and the browser's own
  // speechSynthesis otherwise. listen() records for ElevenLabs Scribe, or streams
  // through the browser's SpeechRecognition. Preferences live in "ps_voice" and
  // are edited from the Read-aloud tool in the dock.
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const voice = (() => {
    const synth = window.speechSynthesis || null;
    const DEFAULTS = { engine: "auto", voice: "", browserVoice: "", rate: 1, autoRead: false };
    const clips = new Map(); // text → object URL, so re-reading a card doesn't refetch
    let current = null;
    let warned = false;

    const prefs = () => ({ ...DEFAULTS, ...(store.get("ps_voice", {}) || {}) });
    const setPrefs = (patch) => { store.set("ps_voice", { ...prefs(), ...patch }); emit(); };
    const aiOut = (p) => !!PREP.voice && p.engine !== "browser";
    const aiIn = (p) => !!PREP.voice && p.engine !== "browser" && !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    const emit = () => document.dispatchEvent(new CustomEvent("ps:voice", { detail: { speaking: !!current, text: current ? current.text : "" } }));
    const clean = (t) => math.speakable(String(t || "").replace(/\{\{([^{}]+)\}\}/g, "$1")).replace(/[*_#`>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 2500);

    function stop() {
      if (!current) return;
      const c = current;
      current = null;
      if (c.audio) { c.audio.pause(); c.audio.src = ""; }
      if (synth) synth.cancel();
      c.done();
      emit();
    }

    async function fetchClip(text, p) {
      const key = `${p.voice}|${p.rate}|${text}`;
      if (clips.has(key)) return clips.get(key);
      const res = await fetch("api/voice.php", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "tts", text, voice: p.voice, speed: p.rate, csrf: PREP.csrf }),
      });
      if (!res.ok || !(res.headers.get("Content-Type") || "").startsWith("audio/")) {
        const data = await res.json().catch(() => ({}));
        throw new ApiError(typeof data.error === "string" ? data.error : "AI voice isn't available right now. Your browser's own voice still works.", res.status);
      }
      const url = URL.createObjectURL(await res.blob());
      clips.set(key, url);
      if (clips.size > 40) { const [k, u] = clips.entries().next().value; URL.revokeObjectURL(u); clips.delete(k); }
      return url;
    }

    function browserVoices() {
      return synth ? synth.getVoices() : [];
    }

    /** Read text aloud. Resolves when finished or stopped. */
    function speak(raw, opts = {}) {
      stop();
      const text = clean(raw);
      if (!text) return Promise.resolve();
      const p = { ...prefs(), ...opts };
      return new Promise((resolve) => {
        const me = { text, done: resolve };
        current = me;
        emit();
        const finish = () => { if (current === me) { current = null; emit(); } resolve(); };
        const viaBrowser = () => {
          if (current !== me) return;
          if (!synth) { finish(); return; }
          const u = new SpeechSynthesisUtterance(text);
          u.rate = p.rate;
          const v = browserVoices().find((x) => x.voiceURI === p.browserVoice);
          if (v) u.voice = v;
          u.onend = u.onerror = finish;
          synth.speak(u);
        };
        if (!aiOut(p)) { viaBrowser(); return; }
        fetchClip(text, p).then((url) => {
          if (current !== me) return;
          const audio = new Audio(url);
          me.audio = audio;
          audio.onended = finish;
          audio.onerror = viaBrowser;
          audio.play().catch(viaBrowser);
        }).catch((e) => {
          if (!warned && e.status !== 401) { warned = true; toast(e.message, "warn"); }
          viaBrowser();
        });
      });
    }

    function toggle(text, opts) {
      if (current && current.text === clean(text)) { stop(); return Promise.resolve(); }
      return speak(text, opts);
    }

    /**
     * Start listening. Returns { stop(), done: Promise<string> } or null when the
     * browser can do neither. onInterim(text) gets live text (browser engine only);
     * onState("recording" | "transcribing") lets buttons show progress.
     */
    function listen({ onInterim, onState, lang } = {}) {
      const p = prefs();
      if (aiIn(p)) return recordForScribe(onState, lang);
      if (SpeechRec) return streamBrowser(onInterim, onState, lang);
      return null;
    }

    function recordForScribe(onState, lang) {
      let rec = null, stream = null, started = 0, stopped = false;
      const done = (async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        } catch (_) {
          toast("Microphone access is blocked for this site.", "warn");
          return "";
        }
        const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || "";
        rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48000 } : undefined);
        const chunks = [];
        rec.ondataavailable = (e) => e.data && e.data.size && chunks.push(e.data);
        const ended = new Promise((r) => (rec.onstop = r));
        rec.start(1000);
        started = performance.now();
        onState && onState("recording");
        const limit = setTimeout(() => rec.state !== "inactive" && rec.stop(), 175000);
        if (stopped) rec.stop();
        await ended;
        clearTimeout(limit);
        stream.getTracks().forEach((t) => t.stop());
        const seconds = (performance.now() - started) / 1000;
        if (seconds < 0.6 || !chunks.length) return "";
        onState && onState("transcribing");
        const fd = new FormData();
        fd.append("action", "stt");
        fd.append("duration", seconds.toFixed(1));
        if (lang) fd.append("language", lang);
        fd.append("file", new Blob(chunks, { type: rec.mimeType || "audio/webm" }), "answer");
        try {
          const data = await api.upload("api/voice.php", fd);
          return String(data.text || "").trim();
        } catch (e) {
          toast(e.message, "warn");
          return "";
        }
      })();
      return { stop: () => { stopped = true; if (rec && rec.state !== "inactive") rec.stop(); }, done, live: false };
    }

    function streamBrowser(onInterim, onState, lang) {
      const rec = new SpeechRec();
      rec.lang = lang || navigator.language || "en-US";
      rec.continuous = true;
      rec.interimResults = true;
      let finalText = "";
      const done = new Promise((resolve) => {
        rec.onresult = (e) => {
          let interim = "";
          for (let i = e.resultIndex; i < e.results.length; i++) {
            if (e.results[i].isFinal) finalText += e.results[i][0].transcript.trim() + " ";
            else interim += e.results[i][0].transcript;
          }
          onInterim && onInterim((finalText + interim).trim());
        };
        rec.onerror = (e) => {
          if (e.error === "not-allowed" || e.error === "service-not-allowed") toast("Microphone access is blocked for this site.", "warn");
        };
        rec.onend = () => resolve(finalText.trim());
      });
      try {
        rec.start();
        onState && onState("recording");
      } catch (_) {
        return null;
      }
      return { stop: () => rec.stop(), done, live: true };
    }

    const canListen = () => aiIn(prefs()) || !!SpeechRec;
    if (synth && synth.onvoiceschanged !== undefined) synth.onvoiceschanged = () => emit();
    window.addEventListener("pagehide", stop);
    return { speak, toggle, stop, listen, canListen, prefs, setPrefs, browserVoices, speaking: () => !!current, usesAi: () => aiOut(prefs()) };
  })();

  /**
   * A "Dictate" button for a textarea: speak instead of typing (explaining out
   * loud is the heart of the Feynman technique). Returns null where the browser
   * can't record, so callers can just add() the result.
   */
  function dictateButton(textarea) {
    if (!textarea || !voice.canListen()) return null;
    let session = null, timer = 0;
    const label = el("span", null, "Dictate");
    const btn = el("button", { type: "button", class: "ui-btn sm ghost dictate-btn", title: "Speak instead of typing" }, pxIcon("mic", "halo"), label);
    const reset = () => {
      session = null;
      clearInterval(timer);
      btn.classList.remove("listening", "busy");
      btn.disabled = false;
      label.textContent = "Dictate";
    };
    const write = (base, text) => {
      textarea.value = base + text;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    };
    btn.addEventListener("click", () => {
      if (session) { session.stop(); return; }
      const base = textarea.value.trim() ? textarea.value.replace(/\s*$/, " ") : "";
      const t0 = Date.now();
      session = voice.listen({
        onInterim: (t) => write(base, t),
        onState: (st) => {
          if (st === "recording") {
            btn.classList.add("listening");
            const tick = () => (label.textContent = `Listening ${fmtClock(Math.round((Date.now() - t0) / 1000))} · click to stop`);
            tick();
            timer = setInterval(tick, 1000);
            textarea.focus();
          } else if (st === "transcribing") {
            clearInterval(timer);
            btn.classList.remove("listening");
            btn.classList.add("busy");
            btn.disabled = true;
            label.textContent = "Transcribing…";
          }
        },
      });
      if (!session) { reset(); return; }
      session.done.then((text) => { if (text) write(base, text); }).finally(reset);
    });
    return btn;
  }

  /** Speaker button that reads getText() aloud (and stops on a second click). */
  let readingBtn = null;
  document.addEventListener("ps:voice", (e) => {
    if (!readingBtn) return;
    const on = e.detail.speaking;
    readingBtn.classList.toggle("speaking", on);
    readingBtn.setAttribute("aria-pressed", on ? "true" : "false");
    if (!on) readingBtn = null;
  });
  function readButton(getText, { label = "Read aloud", cls = "", compact = true } = {}) {
    const btn = el("button", { type: "button", class: `ui-btn sm ghost read-btn ${cls}`.trim(), title: label, "aria-label": label, "aria-pressed": "false" },
      icon("volume-high-outline"), compact ? null : el("span", null, label));
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const wasMine = readingBtn === btn && voice.speaking();
      voice.stop();
      if (wasMine) return;
      readingBtn = btn;
      voice.speak(typeof getText === "function" ? getText() : getText);
    });
    return btn;
  }

  // ---- Sound cues (Web Audio, no files) -----------------------------------
  let audioCtx = null;
  function soundOn() {
    const s = PREP.settings;
    if (s && typeof s.sound === "boolean") return s.sound;
    return store.get("ps_sound", true) !== false;
  }
  function setSound(on) {
    if (PREP.settings) PREP.settings.sound = on;
    store.set("ps_sound", on);
    if (PREP.loggedIn) api.post("api/settings.php", { sound: on }).catch(() => {});
  }
  function chime(kind = "next") {
    if (!soundOn()) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const notes = { next: [660, 880], break: [523, 659, 784], done: [523, 659, 784, 1047], warn: [440] }[kind] || [660];
      notes.forEach((f, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = "sine";
        o.frequency.value = f;
        const t = audioCtx.currentTime + i * 0.14;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        o.connect(g).connect(audioCtx.destination);
        o.start(t);
        o.stop(t + 0.4);
      });
    } catch (_) {
      /* audio unavailable */
    }
  }

  // ---- Safe localStorage ------------------------------------------------------
  const store = {
    get(key, fallback = null) {
      try {
        const v = localStorage.getItem(key);
        return v == null ? fallback : JSON.parse(v);
      } catch (_) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch (_) {
        /* storage full / disabled */
      }
    },
    remove(key) {
      try {
        localStorage.removeItem(key);
      } catch (_) {
        /* ignore */
      }
    },
  };

  /** Render "- bullet" summary text as a list (text-only, no HTML). */
  function bulletList(text) {
    const lines = String(text || "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const items = lines.map((l) => l.replace(/^[-*•]\s*/, ""));
    return el("ul", { class: "bullets" }, items.map((i) => el("li", null, i)));
  }

  /** Split "The {{x}} is {{y}}" into [{text}, {blank:'x'}, ...]. */
  function parseCloze(text) {
    const out = [];
    const re = /\{\{([^{}]+)\}\}/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push({ text: text.slice(last, m.index) });
      out.push({ blank: m[1].trim() });
      last = re.lastIndex;
    }
    if (last < text.length) out.push({ text: text.slice(last) });
    return out;
  }

  // Detect and save the browser time zone so streaks roll over at local midnight.
  if (PREP.loggedIn && PREP.settings) {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz && !store.get("ps_tz_saved_" + tz)) {
        document.addEventListener("DOMContentLoaded", () => {
          api.post("api/settings.php", { timezone: tz }).then(() => store.set("ps_tz_saved_" + tz, 1)).catch(() => {});
        });
      }
    } catch (_) {
      /* ignore */
    }
  }

  window.PS = {
    state: PREP, el, append, add, fill, icon, $, $$, api, ApiError, toast, modal, confirm: confirmDialog,
    plural, fmtClock, fmtMin, fmtInterval, timeAgo, debounce, shuffle, pxIcon,
    METHODS, srsPreview, srsLocal, fsrs, fuzzyGrade, normalizeAnswer, levenshtein, chime, soundOn, setSound, dictateButton, readButton, voice, store, bulletList, parseCloze, math,
  };
  // Back-compat for older scripts.
  window.prepApi = { post: api.post, get: api.get, state: PREP };
})();
