/**
 * Tutor: a chat window in the dock during study sessions, grounded in the
 * session's notes and cards (Gemini, via api/ai.php "tutor").
 *
 * "Guide me" (default) is Socratic: hints and leading questions, and it won't
 * hand over the answer to the card on screen until the student has seen it.
 * "Just explain" answers directly. Questions can be spoken (Dictate) and
 * replies read aloud; anything worth keeping can be saved as a flashcard.
 */
(function () {
  "use strict";
  const { el, icon, toast } = PS;

  function tool({ context, ai, addCard }) {
    return {
      id: "tutor", label: "Tutor", title: "ask_a_tutor.exe", icon: "chat", width: 360,
      build(body) {
        const history = [];
        let mode = PS.store.get("ps_tutor_mode", "socratic");
        let speak = !!PS.store.get("ps_tutor_speak", false);
        const log = el("div", { class: "tutor-log", role: "log", "aria-live": "polite" });
        const input = el("textarea", { class: "textarea", rows: "2", placeholder: "Ask about this topic, or say what's confusing…", "aria-label": "Message the tutor" });
        const send = el("button", { type: "button", class: "ui-btn sm primary", onclick: () => ask() }, icon("send"), "Ask");
        const seg = el("div", { class: "dock-seg", role: "group", "aria-label": "Tutor style" });
        const drawSeg = () => PS.fill(seg, [["socratic", "Guide me"], ["explain", "Just explain"]].map(([k, label]) =>
          el("button", { type: "button", "aria-pressed": String(mode === k), onclick: () => { mode = k; PS.store.set("ps_tutor_mode", k); drawSeg(); } }, label)));
        drawSeg();
        const speakBox = el("input", { type: "checkbox" });
        speakBox.checked = speak;
        speakBox.addEventListener("change", () => { speak = speakBox.checked; PS.store.set("ps_tutor_speak", speak); if (!speak) PS.voice.stop(); });
        const chips = el("div", { class: "tutor-chips" },
          [["I don't get this card", "I don't understand the card I'm on. Can you help me get it?"],
           ["Give me an example", "Can you give me a concrete example of this?"],
           ["Quiz me", "Ask me a question to check I really understand this topic."],
           ["Why does it matter?", "Why does this matter, and how does it connect to the rest of the topic?"]]
            .map(([label, text]) => el("button", { type: "button", class: "chip", onclick: () => { input.value = text; ask(); } }, label)));

        function bubble(role, text, extra) {
          const b = el("div", { class: "tutor-msg " + role },
            el("div", { class: "tutor-text" }, text),
            role === "tutor" ? el("div", { class: "tutor-tools" }, PS.readButton(() => text, { label: "Read aloud" }), extra) : null);
          log.appendChild(b);
          log.scrollTop = log.scrollHeight;
          return b;
        }
        async function ask() {
          const message = input.value.trim();
          if (!message || send.disabled) return;
          input.value = "";
          bubble("student", message);
          const thinking = el("div", { class: "tutor-msg tutor thinking" }, el("span", { class: "spinner" }), " Thinking…");
          log.appendChild(thinking);
          log.scrollTop = log.scrollHeight;
          send.disabled = true;
          try {
            const ctx = context() || {};
            const res = await ai({ mode, message, history: history.slice(-8), card: ctx.card || null });
            const r = res.result;
            thinking.remove();
            history.push({ role: "student", text: message }, { role: "tutor", text: r.reply + (r.check_question ? " " + r.check_question : "") });
            const save = r.card ? el("button", { type: "button", class: "ui-btn sm ghost", title: `${r.card.front} → ${r.card.back}`, onclick: async (e) => {
              const btn = e.currentTarget;
              btn.disabled = true;
              try { await addCard(r.card); PS.fill(btn, icon("checkmark"), "Card saved"); }
              catch (err) { toast(err.message, "error"); btn.disabled = false; }
            } }, icon("add-circle-outline"), "Save as card") : null;
            bubble("tutor", r.reply + (r.check_question ? "\n\n" + r.check_question : ""), save);
            if (speak) PS.voice.speak(r.reply + (r.check_question ? " " + r.check_question : ""));
          } catch (err) {
            thinking.remove();
            bubble("tutor error", err.message);
          } finally {
            send.disabled = false;
            input.focus({ preventScroll: true });
          }
        }
        input.addEventListener("keydown", (e) => {
          e.stopPropagation(); // typing here must not trigger session shortcuts
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); }
        });

        bubble("tutor", "Hi! I've read your notes for this session. Ask me anything you're unsure about. In \"Guide me\" mode I'll help you work it out rather than just telling you.");
        PS.add(body,
          el("div", { class: "dock-row between" }, el("span", { class: "dock-label" }, "Style"), seg),
          log, chips,
          input,
          el("div", { class: "dock-row between" },
            el("div", { class: "dock-row" }, PS.dictateButton(input), el("label", { class: "switch small" }, speakBox, el("span", { class: "track" }), "Speak replies")),
            send));
        return {
          shown: () => setTimeout(() => input.focus({ preventScroll: true }), 30),
          destroy: () => PS.voice.stop(),
          /** Send a question from outside the window (the "Have a question?" bar next to the task). */
          ask: (text) => { input.value = text; ask(); },
        };
      },
    };
  }

  window.PSTutor = { tool };
})();
