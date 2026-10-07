/**
 * Auth modal (log in / sign up / forgot password), logout, and the header
 * user menu. Uses window.PS from assets/js/core.js.
 *
 * Other scripts can open the modal with window.openAuthModal(showRegister, { message, next }):
 * message explains why an account is needed; next is where to land afterwards.
 * Pages can open it via the query string: ?auth=login | ?auth=register,
 * optionally with &next=<path> to return there after logging in.
 */
(function () {
  const { api, $, $$ } = window.PS;

  document.addEventListener("DOMContentLoaded", () => {
    wireUserMenu();
    wireLogout();
    wireModal();
    wireVerifyBanner();
  });

  function wireVerifyBanner() {
    $$("[data-resend-verify]").forEach((btn) => btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const res = await api.post("api/auth.php", { action: "resend_verification" });
        window.PS.toast(res.already ? "Your email is already confirmed." : res.message, "success");
        if (res.dev_link) { const a = $(".verify-dev"); if (a) a.href = res.dev_link; }
      } catch (err) {
        window.PS.toast(err.message, "error");
      } finally {
        setTimeout(() => (btn.disabled = false), 4000);
      }
    }));
  }

  function wireModal() {
    const wrapper = $(".wrapper");
    const backdrop = $("[data-auth-backdrop]");
    if (!wrapper) {
      // Logged in: nothing to open, but keep the hook harmless.
      window.openAuthModal = () => {};
      return;
    }
    const boxes = {
      login: $(".form-box.login", wrapper),
      register: $(".form-box.register", wrapper),
      forgot: $(".form-box.forgot", wrapper),
    };
    const params = new URLSearchParams(location.search);
    let next = params.get("next") || "";
    let lastFocus = null;
    const reasons = $$(".auth-reason", wrapper);

    function show(view) {
      Object.entries(boxes).forEach(([k, box]) => box && box.classList.toggle("active", k === view));
      const input = boxes[view] && boxes[view].querySelector("input");
      setTimeout(() => input && input.focus(), 50);
    }

    function open(showRegister, opts = {}) {
      lastFocus = document.activeElement;
      if (opts.next) next = opts.next;
      reasons.forEach((r) => { r.textContent = opts.message || ""; r.hidden = !opts.message; });
      wrapper.classList.remove("hidden");
      backdrop && backdrop.classList.remove("hidden");
      requestAnimationFrame(() => wrapper.classList.add("active-popup"));
      show(showRegister ? "register" : "login");
      document.addEventListener("keydown", onKey);
    }

    function close() {
      wrapper.classList.remove("active-popup");
      wrapper.classList.add("hidden");
      backdrop && backdrop.classList.add("hidden");
      document.removeEventListener("keydown", onKey);
      lastFocus && lastFocus.focus && lastFocus.focus();
    }

    function onKey(e) {
      if (e.key === "Escape") close();
    }

    window.openAuthModal = open;
    $$(".btnLogin-popup, [data-open-login]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); open(false, { message: b.dataset.authReason, next: b.dataset.authNext }); }));
    $$(".btnSignup-popup, [data-open-signup]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); open(true, { message: b.dataset.authReason, next: b.dataset.authNext }); }));
    $(".icon-close", wrapper).addEventListener("click", close);
    backdrop && backdrop.addEventListener("click", close);
    $$(".login-link", wrapper).forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); show("login"); }));
    $$(".register-link", wrapper).forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); show("register"); }));
    $$(".forgot-link", wrapper).forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); show("forgot"); }));

    handleSubmit($("#loginForm"), "login", () => next);
    handleSubmit($("#registerForm"), "register", () => next);
    handleForgot($("#forgotForm"));

    if (params.get("auth") === "login") open(false);
    if (params.get("auth") === "register") open(true);
  }

  function showMessage(form, message, ok) {
    const err = form.querySelector("[data-auth-error]");
    const good = form.querySelector("[data-auth-ok]");
    if (err) {
      err.textContent = ok ? "" : message;
      err.style.display = !ok && message ? "block" : "none";
    }
    if (good) {
      good.textContent = ok ? message : "";
      good.style.display = ok && message ? "block" : "none";
    }
  }

  function handleSubmit(form, action, getNext) {
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      showMessage(form, "");
      const fd = new FormData(form);
      const next = getNext();
      const payload = { action, next };
      fd.forEach((value, key) => (payload[key] = value));

      if (action === "register" && !fd.get("terms")) {
        showMessage(form, "Tick the box to accept the terms, then continue.");
        return;
      }
      if (!payload.email || (action !== "login" && String(payload.password || "").length < 8)) {
        showMessage(form, action === "login" ? "Enter your email and password." : "Use a valid email and a password of at least 8 characters.");
        return;
      }

      const btn = form.querySelector('button[type="submit"]');
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = action === "login" ? "Logging in…" : "Creating account…";
      try {
        const res = await api.post("api/auth.php", payload);
        // Stay on content pages (e.g. a shared deck); otherwise go to the dashboard.
        const stay = /shared\.php|prepSession\.php/.test(location.pathname) && !next;
        if (stay) location.reload();
        else location.href = res.redirect || "dashboard.php";
      } catch (err) {
        showMessage(form, err.message);
        btn.disabled = false;
        btn.textContent = label;
      }
    });
  }

  function handleForgot(form) {
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      showMessage(form, "");
      const email = new FormData(form).get("email");
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const res = await api.post("api/auth.php", { action: "forgot", email });
        showMessage(form, res.message, true);
        if (res.dev_link) {
          // Development only: there's no mail server, so show the link directly.
          const good = form.querySelector("[data-auth-ok]");
          good.appendChild(document.createElement("br"));
          const a = document.createElement("a");
          a.href = res.dev_link;
          a.textContent = "Dev mode: open reset link";
          good.appendChild(a);
        }
      } catch (err) {
        showMessage(form, err.message);
      } finally {
        btn.disabled = false;
      }
    });
  }

  function wireLogout() {
    $$(".btnLogout").forEach((btn) =>
      btn.addEventListener("click", async () => {
        try {
          await api.post("api/auth.php", { action: "logout" });
        } catch (_) {
          /* ignore: we're leaving anyway */
        }
        location.href = "home.php";
      }),
    );
  }

  function wireUserMenu() {
    const wrap = $(".user-menu");
    if (!wrap) return;
    const btn = $(".avatar-btn", wrap);
    const menu = $(".menu", wrap);
    const setOpen = (open) => {
      menu.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      if (open) {
        const first = menu.querySelector("[role=menuitem]");
        first && first.focus();
      }
    };
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      setOpen(menu.hidden);
    });
    document.addEventListener("click", (e) => {
      if (!wrap.contains(e.target)) setOpen(false);
    });
    wrap.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        btn.focus();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const items = $$("[role=menuitem]", menu);
        const i = items.indexOf(document.activeElement);
        const n = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        items[n].focus();
      }
    });
  }
})();
