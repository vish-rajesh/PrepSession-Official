<?php
/** Password reset landing page: reset.php?token=... (link from the reset email). */
require_once __DIR__ . '/includes/config.php';

$token = (string) ($_GET['token'] ?? '');
$page_title = 'Reset password · PrepSession';
$body_class = 'app';
$extra_css  = ['assets/css/pages.css'];
$extra_head = '<meta name="robots" content="noindex" />';
require __DIR__ . '/includes/header.php';
?>
<div class="container page" style="max-width:460px">
  <form class="panel pad stack lg mt-5" id="resetForm" novalidate>
    <div>
      <span class="eyebrow">Account</span>
      <h1 style="font-size:1.6rem">Choose a new password</h1>
    </div>
    <?php if (!preg_match('/^[a-f0-9]{64}$/', $token)): ?>
      <div class="callout bad"><ion-icon name="alert-circle-outline"></ion-icon><div>This reset link is incomplete. Request a new one from the log-in screen.</div></div>
    <?php else: ?>
      <div class="field"><label for="pw1">New password</label><input id="pw1" type="password" class="input lg" minlength="8" autocomplete="new-password" required /></div>
      <div class="field"><label for="pw2">Confirm password</label><input id="pw2" type="password" class="input lg" minlength="8" autocomplete="new-password" required /></div>
      <button class="ui-btn primary lg block" type="submit">Reset password &amp; log in</button>
    <?php endif; ?>
  </form>
</div>
<script>
  (function () {
    const form = document.getElementById("resetForm");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const a = document.getElementById("pw1").value, b = document.getElementById("pw2").value;
      if (a.length < 8) return window.PS.toast("Use at least 8 characters.", "warn");
      if (a !== b) return window.PS.toast("The passwords don't match.", "warn");
      const btn = form.querySelector("button");
      btn.classList.add("is-loading");
      try {
        await window.PS.api.post("api/auth.php", { action: "reset", token: <?= json_encode($token) ?>, password: a });
        location.href = "dashboard.php";
      } catch (err) {
        window.PS.toast(err.message, "error");
        btn.classList.remove("is-loading");
      }
    });
  })();
</script>
<?php
$hide_footer = true;
require __DIR__ . '/includes/footer.php';
