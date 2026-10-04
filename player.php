<?php
/**
 * Pop-out music player. A small window that keeps playing while the main tab
 * moves between pages; the dock's Music window talks to it over a
 * BroadcastChannel (see dock.js).
 */
require_once __DIR__ . '/includes/config.php';
$page_title = 'study_radio.exe · PrepSession';
$body_class = 'app popout-player';
$bare       = true;
require __DIR__ . '/includes/header.php';
?>
<div class="popout-shell">
  <section class="win">
    <div class="win-bar"><img class="px" src="assets/img/icons/cd.png" alt="" /><span class="win-title">study_radio.exe · keeps playing while you study</span></div>
    <div class="dock-body" data-popout-player></div>
  </section>
</div>
<?php require __DIR__ . '/includes/footer.php'; ?>
