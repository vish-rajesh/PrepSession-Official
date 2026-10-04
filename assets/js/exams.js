/**
 * Exam create/edit dialog, shared by the dashboard and exam.php.
 *   PS.openExamDialog({ decks, exam? }) → resolves with the saved exam (or null)
 */
(function () {
  "use strict";
  const PS = window.PS;
  const { el, icon, api, toast, modal } = PS;

  function openExamDialog({ decks, exam = null }) {
    return new Promise((resolve) => {
      const today = new Date();
      const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const title = el("input", { class: "input", maxlength: "120", placeholder: "e.g. Biology midterm" });
      title.value = exam ? exam.title : "";
      const date = el("input", { class: "input", type: "date", min: iso(today) });
      date.value = exam ? exam.exam_date : iso(new Date(today.getTime() + 14 * 86400000));
      const minutes = el("select", { class: "select" }, [15, 20, 30, 45, 60, 90, 120].map((m) => el("option", { value: String(m) }, `${m} min a session`)));
      minutes.value = String(exam ? exam.minutes_per_day : 30);
      const time = el("input", { class: "input", type: "time", step: "900" });
      time.value = exam ? exam.study_time : "18:00";
      const place = el("input", { class: "input", maxlength: "80", placeholder: "e.g. library, my desk" });
      place.value = exam ? exam.study_place : "";
      const chosen = new Set(exam ? exam.deck_ids : decks.length === 1 ? [decks[0].id] : []);
      const deckList = el("div", { class: "exam-decks" }, decks.length
        ? decks.map((d) => {
            const cb = el("input", { type: "checkbox", value: String(d.id) });
            cb.checked = chosen.has(d.id);
            cb.addEventListener("change", () => (cb.checked ? chosen.add(d.id) : chosen.delete(d.id)));
            return el("label", { class: `pick-row c-${d.color}` }, cb, el("span", { class: "deck-dot" }), el("span", { class: "grow" }, d.title), el("span", { class: "muted tiny" }, PS.plural(d.flash_count + d.quiz_count, "card")));
          })
        : [el("p", { class: "muted small" }, "You don't have any decks yet. Create one first, then add your exam.")]);
      const preview = el("p", { class: "hint" });
      const updatePreview = () => {
        const days = Math.round((new Date(date.value + "T00:00") - new Date(iso(today) + "T00:00")) / 86400000);
        preview.textContent = isNaN(days) ? "" : days <= 0 ? "That's today: a light review is best." :
          `${days} day${days === 1 ? "" : "s"} away. PrepSession will space your sessions out and end with a review the day before.`;
      };
      date.addEventListener("input", updatePreview);
      updatePreview();

      modal({
        title: exam ? "Edit exam" : "Add an exam", size: "lg",
        body: el("div", { class: "stack" },
          el("div", { class: "grid cols-2" },
            el("div", { class: "field" }, el("label", null, "Exam"), title),
            el("div", { class: "field" }, el("label", null, "Date"), date)),
          preview,
          el("div", { class: "field" }, el("span", { class: "label" }, "Which decks does it cover?"), deckList),
          el("div", { class: "if-then" },
            el("span", { class: "label" }, icon("alarm-outline"), " Your if-then plan"),
            el("p", { class: "hint" }, "People who decide when and where they'll act are far more likely to follow through."),
            el("div", { class: "if-then-sentence" },
              el("span", null, "When it's"), time, el("span", null, "and I'm at"), place, el("span", null, ", I'll study for"), minutes))),
        actions: [
          { label: "Cancel", value: null },
          { label: exam ? "Save" : "Create study plan", variant: "primary", onClick: async (e, { close }) => {
            if (!title.value.trim()) { toast("Name the exam.", "warn"); title.focus(); return false; }
            if (!chosen.size) { toast("Pick at least one deck.", "warn"); return false; }
            const fields = { title: title.value.trim(), exam_date: date.value, deck_ids: [...chosen], minutes_per_day: Number(minutes.value), study_time: time.value || "18:00", study_place: place.value.trim() };
            const btn = e.currentTarget;
            btn.classList.add("is-loading");
            try {
              const res = exam
                ? await api.post("api/exams.php", { action: "update", id: exam.id, fields })
                : await api.post("api/exams.php", { action: "create", ...fields });
              close(res.exam);
              resolve(res.exam);
            } catch (err) {
              toast(err.message, "error");
              btn.classList.remove("is-loading");
            }
            return false;
          } },
        ],
        onClose: (v) => { if (v === null || v === undefined) resolve(null); },
      });
    });
  }

  PS.openExamDialog = openExamDialog;
})();
