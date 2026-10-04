<?php
/**
 * Spotify sign-in lands here (Authorization Code with PKCE, no client secret).
 * spotify.js finishes the token exchange in the browser, then sends the student
 * back to the page they came from.
 */
require_once __DIR__ . '/includes/config.php';
$page_title   = 'Connecting Spotify · PrepSession';
$body_class   = 'app';
$hide_footer  = true;
$page_scripts = ['assets/js/spotify.js'];
require __DIR__ . '/includes/header.php';
?>
<div class="container" style="padding-block: 64px; max-width: 520px;">
  <section class="win">
    <div class="win-bar"><img class="px" src="assets/img/icons/cd.png" alt="" /><span class="win-title">study_radio.exe</span></div>
    <div class="win-body stack" data-spotify-callback>
      <p><strong>Connecting to Spotify…</strong></p>
      <p class="soft small">This only takes a second. You'll be sent back to where you were.</p>
    </div>
  </section>
</div>
<?php require __DIR__ . '/includes/footer.php'; ?>
