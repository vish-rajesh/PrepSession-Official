<?php
/**
 * Sign the guestbook. Reviews are checked before they go public (see
 * includes/guestbook.php); if something needs changing, the exact words are
 * highlighted so the writer can fix them. Admins (ADMIN_EMAILS) also see the
 * queue of reviews waiting for approval and can take down published ones.
 */
require_once __DIR__ . '/includes/config.php';
require_once __DIR__ . '/includes/guestbook.php';
$page_title   = 'Sign the guestbook · PrepSession';
$extra_css    = ['assets/css/landing.css'];
$active       = 'home';
$page_scripts = ['assets/vendor/anime.umd.min.js', 'assets/js/landing.js', 'assets/js/guestbook.js'];
$gb_user      = current_user();
$gb_admin     = guestbook_is_admin($gb_user);
require __DIR__ . '/includes/header.php';
?>
<div class="landing">
  <section class="photo-zone study-zone">
    <img class="bg-photo" src="assets/img/bg/bg-desk-textbooks-md.webp" srcset="assets/img/bg/bg-desk-textbooks-sm.webp 768w, assets/img/bg/bg-desk-textbooks-md.webp 1280w, assets/img/bg/bg-desk-textbooks.webp 1920w" sizes="100vw" alt="" decoding="async" />
    <div class="bg-scrim" aria-hidden="true"></div>
    <canvas class="idea-net" aria-hidden="true"></canvas>
    <div class="gb-stack">
      <form class="win study-dialog review-dialog" id="reviewForm" data-reveal novalidate>
        <div class="win-bar"><img class="px" src="assets/img/icons/notepad.png" alt="" /><span class="win-title">guestbook.htm · Sign the guestbook</span><span class="win-btns" aria-hidden="true"><span>_</span><span>□</span><span>×</span></span></div>
        <div class="win-body stack">
          <h1 class="review-title">Share your experience</h1>
          <p class="review-note">Tell other students what studying with PrepSession is like. Reviews are checked before they appear: no links, contact details or copied text, and keep it about PrepSession. Honest criticism is welcome.</p>
          <div class="field">
            <label class="label" for="gbName">Name to show</label>
            <input id="gbName" class="input" maxlength="40" autocomplete="nickname" value="<?= e($gb_user['username'] ?? '') ?>" placeholder="First name or a nickname" required />
          </div>
          <fieldset class="field gb-rate">
            <legend class="label">Your rating</legend>
            <div class="gb-star-row" role="radiogroup" aria-label="Rating">
              <?php for ($i = 1; $i <= 5; $i++): ?>
                <label class="gb-star"><input type="radio" name="rating" value="<?= $i ?>" /><span aria-hidden="true">★</span><span class="sr-only"><?= $i ?> star<?= $i > 1 ? 's' : '' ?></span></label>
              <?php endfor; ?>
            </div>
          </fieldset>
          <div class="field">
            <label class="label" for="gbText">Your review</label>
            <textarea id="gbText" class="textarea" rows="6" maxlength="<?= GUESTBOOK_MAX_CHARS ?>" placeholder="What did you think of PrepSession?"></textarea>
            <div class="review-count" id="gbCount">0 / <?= GUESTBOOK_MAX_WORDS ?> words</div>
          </div>
          <div class="gb-result" id="gbResult" aria-live="polite" hidden></div>
          <button id="gbSubmit" class="cta-start" type="submit" disabled><span>Sign the guestbook</span><img class="px cta-arrow" src="assets/img/icons/arrow.png" alt="" /></button>
        </div>
      </form>

      <?php if ($gb_admin): ?>
      <section class="win study-dialog gb-admin" id="gbAdmin">
        <div class="win-bar"><img class="px" src="assets/img/icons/magnifier.png" alt="" /><span class="win-title">moderation.exe · Waiting for approval</span></div>
        <div class="win-body stack"><p class="soft small">Loading…</p></div>
      </section>
      <section class="win study-dialog gb-admin" id="gbPublished">
        <div class="win-bar"><img class="px" src="assets/img/icons/notepad.png" alt="" /><span class="win-title">guestbook.htm · Published reviews</span></div>
        <div class="win-body stack"><p class="soft small">Loading…</p></div>
      </section>
      <?php endif; ?>
    </div>
  </section>
</div>
<script>window.GB = { maxWords: <?= GUESTBOOK_MAX_WORDS ?>, admin: <?= $gb_admin ? 'true' : 'false' ?> };</script>
<?php require __DIR__ . '/includes/footer.php'; ?>
