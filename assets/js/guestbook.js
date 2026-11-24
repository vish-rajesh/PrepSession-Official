/**
 * Guestbook form (review.php): submit for checking, show the outcome, and if
 * something needs changing, highlight the exact words in a preview so the
 * writer can fix them. Admins also get the approval queue and can remove
 * published reviews.
 */
(function () {
  "use strict";
  const { el, icon, api, toast } = PS;
  const form = document.getElementById("reviewForm");
  if (!form) return;
  const name = document.getElementById("gbName");
  const text = document.getElementById("gbText");
  const count = document.getElementById("gbCount");
  const submit = document.getElementById("gbSubmit");
  const result = document.getElementById("gbResult");
  const MAX = (window.GB && window.GB.maxWords) || 100;
  const rating = () => Number((form.querySelector("input[name=rating]:checked") || {}).value || 0);
  const words = () => (text.value.trim().match(/\S+/g) || []).length;

  function sync() {
    const n = words();
    count.textContent = `${n} / ${MAX} words`;
    count.classList.toggle("over", n > MAX);
    submit.disabled = !(text.value.trim().length >= 12 && rating() && name.value.trim() && n <= MAX);
  }
  [text, name].forEach((x) => x.addEventListener("input", sync));
  form.querySelectorAll("input[name=rating]").forEach((r) => r.addEventListener("change", sync));
  text.addEventListener("keydown", (e) => e.stopPropagation());

  /** The review with each flagged passage marked (text nodes only, never HTML). */
  function highlighted(body, flags) {
    const quotes = flags.map((f) => f.quote).filter(Boolean);
    if (!quotes.length) return null;
    const lower = body.toLowerCase();
    const spans = [];
    quotes.forEach((q) => {
      let i = lower.indexOf(q.toLowerCase());
      while (i >= 0) { spans.push([i, i + q.length]); i = lower.indexOf(q.toLowerCase(), i + q.length); }
    });
    if (!spans.length) return null;
    spans.sort((a, b) => a[0] - b[0]);
    const out = el("p", { class: "gb-preview" });
    let at = 0;
    spans.forEach(([s, e]) => {
      if (s < at) return;
      if (s > at) out.appendChild(document.createTextNode(body.slice(at, s)));
      out.appendChild(el("mark", null, body.slice(s, e)));
      at = e;
    });
    if (at < body.length) out.appendChild(document.createTextNode(body.slice(at)));
    return out;
  }

  function show(res, body) {
    result.hidden = false;
    if (res.status === "published") {
      form.querySelector(".win-body").replaceChildren(
        el("div", { class: "gb-done" }, el("img", { class: "px", src: "assets/img/icons/notepad.png", alt: "" }),
          el("h2", { class: "review-title" }, "You're in the guestbook"),
          el("p", null, "Thanks for signing. Your review is live on the home page."),
          el("div", { class: "row" }, el("a", { class: "cta-start sm", href: "home.php#guestbook" }, el("span", null, "See it"), el("img", { class: "px cta-arrow", src: "assets/img/icons/arrow.png", alt: "" })))));
      return;
    }
    if (res.status === "pending") {
      PS.fill(result, el("div", { class: "callout" }, icon("time-outline"), el("div", null, el("strong", null, "Thanks! "), res.summary || "Your review will appear once it's been checked.")));
      submit.disabled = true;
      return;
    }
    const reject = res.status === "rejected";
    PS.fill(result,
      el("div", { class: "callout " + (reject ? "bad" : "warn") }, icon(reject ? "close-circle-outline" : "create-outline"),
        el("div", null, el("strong", null, reject ? "This review can't be published. " : "Almost there: please change a few things. "), res.summary || "")),
      highlighted(body, res.flags || []),
      el("ul", { class: "gb-flags" }, (res.flags || []).map((f) => el("li", null,
        el("span", { class: "badge " + (reject ? "bad" : "warn") }, f.label),
        f.quote ? el("q", null, f.quote) : null,
        el("span", { class: "soft" }, f.reason)))),
      el("p", { class: "soft small" }, "Edit your review above and send it again."));
    text.focus();
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const body = text.value.trim();
    submit.classList.add("is-loading");
    submit.disabled = true;
    PS.fill(result, el("p", { class: "soft small" }, el("span", { class: "spinner" }), " Checking your review…"));
    result.hidden = false;
    try {
      show(await api.post("api/guestbook.php", { action: "submit", name: name.value.trim(), rating: rating(), text: body }), body);
    } catch (err) {
      PS.fill(result, el("div", { class: "callout bad" }, icon("alert-circle-outline"), el("div", null, err.message)));
    } finally {
      submit.classList.remove("is-loading");
      if (document.body.contains(submit)) sync();
    }
  });
  sync();

  // ---- Admin: approve or reject reviews that are waiting ----
  const adminBox = document.querySelector("#gbAdmin .win-body");
  if (!adminBox) return;
  async function loadQueue() {
    try {
      const { items } = await api.get("api/guestbook.php?action=pending");
      PS.fill(adminBox, items.length ? items.map((r) => {
        const row = el("article", { class: "gb-queue-item" },
          el("div", { class: "row between" }, el("strong", null, `${r.name} · ${"★".repeat(r.rating)}`), el("span", { class: "soft small" }, r.created_at)),
          el("p", null, r.body),
          el("div", { class: "row" },
            el("button", { type: "button", class: "ui-btn sm primary", onclick: () => decide(r.id, "approve", row) }, icon("checkmark"), "Publish"),
            el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => decide(r.id, "reject", row) }, icon("close"), "Reject")));
        return row;
      }) : el("p", { class: "soft small" }, "Nothing waiting. Reviews that Gemini approves go straight up; these appear when AI isn't available."));
    } catch (err) { PS.fill(adminBox, el("p", { class: "soft small" }, err.message)); }
  }
  async function decide(id, action, row) {
    try { await api.post("api/guestbook.php", { action, id }); row.remove(); toast({ approve: "Published.", reject: "Rejected.", remove: "Removed from the guestbook." }[action], "success"); }
    catch (err) { toast(err.message, "error"); }
  }
  loadQueue();

  // ---- Admin: take down a review that's already public ----
  const liveBox = document.querySelector("#gbPublished .win-body");
  async function loadPublished() {
    try {
      const { items } = await api.get("api/guestbook.php?action=list");
      PS.fill(liveBox, items.length ? items.map((r) => {
        const row = el("article", { class: "gb-queue-item" },
          el("div", { class: "row between" }, el("strong", null, `${r.name} · ${"★".repeat(r.rating)}`), el("span", { class: "soft small" }, r.published_at)),
          el("p", null, r.body),
          el("div", { class: "row" },
            el("button", { type: "button", class: "ui-btn sm ghost", onclick: async () => {
              if (await PS.confirm({ title: "Remove this review?", body: `"${r.body}" will no longer show on the home page.`, confirmText: "Remove", danger: true })) decide(r.id, "remove", row);
            } }, icon("trash-outline"), "Remove")));
        return row;
      }) : el("p", { class: "soft small" }, "No published reviews yet."));
    } catch (err) { PS.fill(liveBox, el("p", { class: "soft small" }, err.message)); }
  }
  if (liveBox) loadPublished();
})();
