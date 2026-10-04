<?php
/** Not found. Used by router.php locally; on Apache, point ErrorDocument 404 here if you like. */
require_once __DIR__ . '/includes/config.php';
http_response_code(404);
$page_title  = 'Page not found · PrepSession';
$body_class  = 'app';
$hide_footer = true;
require __DIR__ . '/includes/header.php';
?>
<div class="container page" style="max-width: 560px; padding-block: 72px;">
  <section class="win">
    <div class="win-bar"><img src="assets/img/brand/icon-32.png" alt="" width="16" height="16" /><span class="win-title">404.exe</span></div>
    <div class="win-body stack">
      <h1 style="font: 700 1.7rem/1.2 var(--font-display); margin: 0;">That page isn't here.</h1>
      <p class="soft">It may have moved, or the link has a typo.</p>
      <div class="row"><a class="ui-btn primary" href="<?= current_user() ? 'dashboard.php' : 'home.php' ?>">Go home</a></div>
    </div>
  </section>
</div>
<?php require __DIR__ . '/includes/footer.php'; ?>
