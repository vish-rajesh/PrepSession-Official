/**
 * friends.php: friends, requests, invite link, and starting a study room.
 */
(function () {
  "use strict";
  const { el, icon, toast, api, $, modal } = PS;
  let data = null;

  const avatar = (name) => el("span", { class: "avatar" }, (name || "?").slice(0, 1).toUpperCase());

  async function load() {
    try {
      data = await api.post("api/social.php", { action: "overview" });
    } catch (err) {
      PS.fill($("#friendList"), el("p", { class: "soft" }, err.message));
      return;
    }
    render();
  }

  function render() {
    $("#myCode").textContent = data.code;
    $("#shareLink").hidden = !navigator.share;
    if (data.invited) {
      $("#referralNote").textContent = `${PS.plural(data.invited, "person has", "people have")} joined through your link` +
        (data.bonus ? `, and you've earned ${data.bonus} extra AI requests a day.` : ". You'll both get extra AI requests once they confirm their email.");
    }

    // You're in a room right now.
    PS.fill($("#roomNow"), data.room ? el("div", { class: "callout ok room-now" }, icon("people-outline"),
      el("div", { class: "grow" }, el("strong", null, `You're in "${data.room.name}".`), " The timer and chat are waiting for you."),
      el("a", { class: "ui-btn sm primary", href: "room.php?c=" + encodeURIComponent(data.room.code) }, "Back to the room")) : null);

    // Friends
    $("#friendCount").textContent = data.friends.length ? PS.plural(data.friends.length, "friend") : "";
    const list = $("#friendList");
    if (!data.friends.length) {
      PS.fill(list, el("div", { class: "empty compact" }, icon("people-outline"), el("h3", null, "No friends yet"),
        el("p", null, "Copy your invite link and send it to a classmate. As soon as they open it, they'll show up here.")));
    } else {
      PS.fill(list, el("ul", { class: "friend-list" }, data.friends.map(friendRow)));
    }

    // Requests
    const reqs = [...data.incoming.map((p) => ({ ...p, dir: "in" })), ...data.outgoing.map((p) => ({ ...p, dir: "out" }))];
    $("#requestsPanel").hidden = !reqs.length;
    PS.fill($("#requests"), el("ul", { class: "friend-list" }, reqs.map((p) => el("li", { class: "friend-row" }, avatar(p.username),
      el("div", { class: "grow" }, el("strong", null, p.username), el("span", { class: "tiny muted" }, p.dir === "in" ? "wants to be friends" : "request sent")),
      p.dir === "in"
        ? el("div", { class: "row" }, el("button", { type: "button", class: "ui-btn sm primary", onclick: () => act("accept", p.id, `You and ${p.username} are now friends.`) }, "Accept"),
            el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => act("decline", p.id) }, "Decline"))
        : el("button", { type: "button", class: "ui-btn sm ghost", onclick: () => act("cancel", p.id) }, "Cancel")))));
  }

  function friendRow(f) {
    const status = f.room ? `In a study room: ${f.room.name}` : f.online ? "Online" : "Offline";
    return el("li", { class: "friend-row" },
      el("span", { class: "avatar-wrap" }, avatar(f.username), el("i", { class: "presence " + (f.room ? "room" : f.online ? "on" : "off"), "aria-hidden": "true" })),
      el("div", { class: "grow" }, el("strong", null, f.username), el("span", { class: "tiny muted" }, status)),
      f.room && !(data.room && data.room.code === f.room.code)
        ? el("a", { class: "ui-btn sm primary", href: "room.php?c=" + encodeURIComponent(f.room.code) }, icon("enter-outline"), "Join")
        : el("button", { type: "button", class: "ui-btn sm", onclick: () => newRoom([f.id]) }, icon("people-outline"), data.room ? "Invite" : "Study together"),
      el("button", { type: "button", class: "ui-btn icon ghost sm", title: `Remove ${f.username}`, "aria-label": `Remove ${f.username}`, onclick: async () => {
        if (await PS.confirm({ title: `Remove ${f.username}?`, body: "You'll stop seeing each other online. You can add each other again any time.", confirmText: "Remove", danger: true, pic: null })) act("remove", f.id);
      } }, icon("close-outline")));
  }

  async function act(action, id, done) {
    try {
      await api.post("api/social.php", { action, id });
      if (done) toast(done, "success");
      load();
    } catch (err) {
      toast(err.message, "error");
    }
  }

  /** Start a room (or, if you're already in one, invite people to it). */
  function newRoom(preselect = [], { fresh = false } = {}) {
    if (data && data.room && !fresh) {
      if (preselect.length) {
        api.post("api/rooms.php", { action: "invite", code: data.room.code, ids: preselect })
          .then(() => toast("Invite sent. They'll see it on any PrepSession page.", "success"))
          .catch((err) => toast(err.message, "error"));
        return;
      }
      const current = data.room;
      modal({
        title: "You're already in a room",
        body: el("p", null, `You're in "${current.name}". Go back to it, or leave it and start a new one.`),
        actions: [
          { label: "Leave it and start new", onClick: async () => {
            await api.post("api/rooms.php", { action: "leave", code: current.code }).catch(() => {});
            data.room = null;
            setTimeout(() => newRoom(preselect, { fresh: true }), 250);
          } },
          { label: "Back to the room", variant: "primary", onClick: () => { location.href = "room.php?c=" + encodeURIComponent(current.code); } },
        ],
      });
      return;
    }
    const name = el("input", { class: "input", maxlength: "60", value: `${PS.state.user.username}'s study room`, "aria-label": "Room name" });
    const picks = (data ? data.friends : []).map((f) => {
      const box = el("input", { type: "checkbox", value: String(f.id) });
      box.checked = preselect.includes(f.id);
      return [box, el("label", { class: "chip" }, box, " ", f.username, f.online || f.room ? el("i", { class: "presence on inline" }) : null)];
    });
    modal({
      title: "Start a study room",
      body: el("div", { class: "stack" },
        el("div", { class: "field" }, el("label", null, "Room name"), name),
        picks.length ? el("div", { class: "field" }, el("label", null, "Invite friends"), el("div", { class: "row wrap" }, picks.map((p) => p[1]))) : null,
        el("p", { class: "hint" }, picks.length
          ? "Invited friends get a notice with a Join button. You'll also get a link to send anyone else."
          : "You'll get a link to send to anyone you want to study with.")),
      actions: [
        { label: "Cancel" },
        { label: "Start room", variant: "primary", onClick: async (e) => {
          e.currentTarget.classList.add("is-loading");
          try {
            const r = await api.post("api/rooms.php", { action: "create", name: name.value, invite: picks.filter((p) => p[0].checked).map((p) => Number(p[0].value)) });
            location.href = "room.php?c=" + encodeURIComponent(r.code);
          } catch (err) {
            toast(err.message, "error");
            e.currentTarget.classList.remove("is-loading");
            return false;
          }
        } },
      ],
    });
    setTimeout(() => name.select(), 50);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch (_) {
      const t = el("textarea", { style: { position: "fixed", opacity: "0" } }, text);
      document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove();
    }
  }

  $("#copyLink").addEventListener("click", async () => {
    if (!data) return;
    await copy(data.link);
    toast("Invite link copied. Paste it in a group chat or message.", "success");
  });
  $("#shareLink").addEventListener("click", () => {
    if (data && navigator.share) navigator.share({ title: "Study with me on PrepSession", text: "Join me on PrepSession so we can study together:", url: data.link }).catch(() => {});
  });
  $("#addForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = $("#addCode").value.trim();
    if (!code) return toast("Type your friend's code first.", "warn");
    try {
      const r = await api.post("api/social.php", { action: "add", code });
      toast(r.status === "friends" ? `You and ${r.username} are now friends.` : `Request sent to ${r.username}. They'll see it on their Friends page.`, "success");
      $("#addCode").value = "";
      load();
    } catch (err) {
      toast(err.message, "error");
    }
  });
  document.querySelector("[data-new-room]").addEventListener("click", () => newRoom());

  // Room invites waiting for you.
  const invites = (PS.state.social && PS.state.social.invites) || [];
  PS.fill($("#invites"), invites.map((inv) => el("div", { class: "callout room-now" }, icon("mail-outline"),
    el("div", { class: "grow" }, el("strong", null, inv.from), ` invited you to "${inv.name}".`),
    el("a", { class: "ui-btn sm primary", href: "room.php?c=" + encodeURIComponent(inv.code) }, "Join"))));

  load();
  setInterval(() => { if (!document.hidden) load(); }, 30000);
})();
