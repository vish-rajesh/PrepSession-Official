<?php
/**
 * Study entry point. Logged-in users go straight to session setup; visitors
 * get a choice between a quick guest session and creating an account.
 */
require_once __DIR__ . '/includes/config.php';
if (is_logged_in()) {
    redirect('prepSession.php');
}
$page_title   = 'Study · PrepSession';
$extra_css    = ['assets/css/landing.css'];
$active       = 'study';
$page_scripts = ['assets/vendor/anime.umd.min.js', 'assets/js/landing.js'];
require __DIR__ . '/includes/header.php';
?>
<div class="landing">
  <section class="photo-zone study-zone">
    <img class="bg-photo" src="assets/img/bg/bg-handwritten-notes-md.webp" srcset="assets/img/bg/bg-handwritten-notes-sm.webp 768w, assets/img/bg/bg-handwritten-notes-md.webp 1280w, assets/img/bg/bg-handwritten-notes.webp 1920w" sizes="100vw" alt="" decoding="async" />
    <div class="bg-scrim" aria-hidden="true"></div>
    <canvas class="idea-net" aria-hidden="true"></canvas>
    <div class="win study-dialog" data-reveal>
      <div class="win-bar"><img class="px" src="assets/img/icons/computer.png" alt="" /><span class="win-title">Start studying</span><span class="win-btns" aria-hidden="true"><span>_</span><span>□</span><span>×</span></span></div>
      <div class="win-body">
        <div class="study-dialog-copy">
          <img class="px study-dialog-icon" src="assets/img/icons/computer.png" alt="" />
          <p>Jump straight into a guided study session, or upload your notes and let AI turn them into flashcards, a quiz and a mind map (free account).</p>
        </div>
        <div class="study-dialog-actions">
          <a href="prepSession.php" class="cta-start"><span>Start a quick session</span><img class="px cta-arrow" src="assets/img/icons/arrow.png" alt="" /></a>
          <a href="create.php" class="cta-ghost on-paper">Upload your notes</a>
        </div>
        <p class="study-login">New here? <a href="#" data-open-signup>Create a free account</a> · Already have one? <a href="#" data-open-login>Log in</a></p>
      </div>
    </div>
  </section>
</div>
<?php require __DIR__ . '/includes/footer.php'; ?>
