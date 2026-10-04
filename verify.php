<?php
/**
 * Email verification link (from the sign-up email). Verifies the address and,
 * if nobody is logged in on this browser, signs the owner in.
 */
require_once __DIR__ . '/includes/config.php';

$token  = (string) ($_GET['token'] ?? '');
$result = preg_match('/^[a-f0-9]{64}$/', $token) ? verify_email_token($token) : ['ok' => false, 'error' => 'This verification link is incomplete. Copy the whole link from the email.'];
if ($result['ok'] && !current_user()) {
    start_user_session((int) $result['user_id']);
}
$verified_user = current_user(true);

$page_title  = ($result['ok'] ? 'Email verified' : 'Verification link problem') . ' · PrepSession';
$body_class  = 'app';
$hide_footer = true;
require __DIR__ . '/includes/header.php';
?>
<div class="container narrow page" style="max-width: 560px; padding-block: 64px;">
  <section class="win">
    <div class="win-bar"><img src="assets/img/brand/icon-32.png" alt="" width="16" height="16" /><span class="win-title">verify.exe</span></div>
    <div class="win-body stack">
      <?php if ($result['ok']): ?>
        <h1 class="page-title" style="font: 700 1.8rem/1.2 var(--font-display); margin: 0;">You're verified<?= $verified_user ? ', ' . e($verified_user['username']) : '' ?>.</h1>
        <p class="soft"><?= !empty($result['already']) ? 'This email address was already confirmed.' : 'Thanks for confirming your email. Every feature is unlocked, including AI generation and voices.' ?></p>
        <div class="row"><a class="ui-btn primary" href="<?= $verified_user ? 'create.php' : 'home.php?auth=login' ?>"><?= $verified_user ? 'Turn your notes into a deck' : 'Log in' ?></a><?php if ($verified_user): ?><a class="ui-btn ghost" href="dashboard.php">Go to dashboard</a><?php endif; ?></div>
      <?php else: ?>
        <h1 style="font: 700 1.6rem/1.2 var(--font-display); margin: 0;">That link didn't work</h1>
        <p class="soft"><?= e($result['error']) ?></p>
        <div class="row"><a class="ui-btn primary" href="<?= current_user() ? 'account.php' : 'home.php?auth=login' ?>"><?= current_user() ? 'Send a new link' : 'Log in' ?></a></div>
      <?php endif; ?>
    </div>
  </section>
</div>
<?php require __DIR__ . '/includes/footer.php'; ?>
