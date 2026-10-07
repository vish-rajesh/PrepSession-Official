<?php
/**
 * Friends and group study rooms.
 *
 *   friends.php              your friends, requests, friend code, and study rooms
 *   friends.php?add=CODE     someone's invite link: logged in, you become friends
 *                            straight away; logged out, you see who invited you
 *                            and can sign up (they're credited as the referrer)
 */
require_once __DIR__ . '/includes/config.php';

$user    = current_user();
$addCode = (string) ($_GET['add'] ?? '');
$inviter = $addCode !== '' ? user_by_friend_code($addCode) : null;
$added   = null;

if ($user && $inviter) {
    if ($inviter['id'] !== (int) $user['id']) {
        friend_connect((int) $user['id'], $inviter['id']);
        $added = $inviter['username'];
    }
} elseif (!$user) {
    if (!$inviter) {
        redirect('home.php?auth=login&next=' . rawurlencode('friends.php'));
    }
    referral_remember($inviter['id'], ['friend' => true]);
}

$page_title = $user ? 'Friends · PrepSession' : $inviter['username'] . ' invited you to PrepSession';
$page_description = $user ? null : 'Study together on PrepSession: shared focus timers, live group quizzes, and AI that turns your notes into flashcards.';
$body_class = 'app';
$active     = 'friends';
$extra_css  = ['assets/css/pages.css', 'assets/css/social.css'];
require __DIR__ . '/includes/header.php';
?>
<div class="container page friends-page">
<?php if (!$user): ?>
  <section class="win invite-landing" style="max-width:620px;margin:40px auto">
    <div class="win-bar"><img src="assets/img/brand/icon-32.png" alt="" width="16" height="16" /><span class="win-title">invite.exe</span></div>
    <div class="win-body stack">
      <span class="eyebrow">You're invited</span>
      <h1 style="font: 700 clamp(1.5rem,3.4vw,2rem)/1.2 var(--font-display); margin: 0;"><?= e($inviter['username']) ?> wants to study with you</h1>
      <p class="soft">PrepSession turns your notes into flashcards, quizzes and mind maps, then runs a guided study session built on how memory works. With friends you can study in the same room: one shared focus timer, a chat, and live group quizzes.</p>
      <ul class="bullets soft small">
        <li>Free, no card needed.</li>
        <li>You and <?= e($inviter['username']) ?> become friends as soon as you join.</li>
        <li>When you confirm your email, you both get <?= REFERRAL_BONUS ?> extra AI requests a day.</li>
      </ul>
      <div class="row mt-2">
        <button class="ui-btn primary lg" type="button" data-open-signup data-auth-next="friends.php?add=<?= e(friend_code_normalize($addCode)) ?>"><ion-icon name="person-add-outline"></ion-icon> Join free</button>
        <button class="ui-btn lg" type="button" data-open-login data-auth-next="friends.php?add=<?= e(friend_code_normalize($addCode)) ?>">I have an account</button>
      </div>
    </div>
  </section>
<?php else: ?>
  <div class="page-head">
    <div><span class="eyebrow">Study together</span><h1>Friends &amp; study rooms</h1>
      <p>Add friends, then start a room: everyone shares one focus timer and a chat, and the host can run a live quiz from a deck.</p></div>
    <button type="button" class="ui-btn primary lg" data-new-room><ion-icon name="people-outline"></ion-icon> Start a study room</button>
  </div>

  <?php if ($added): ?>
  <div class="callout ok mb-4"><ion-icon name="checkmark-circle"></ion-icon><div>You and <strong><?= e($added) ?></strong> are now friends. Start a study room to work together.</div></div>
  <?php elseif ($addCode !== '' && !$inviter): ?>
  <div class="callout warn mb-4"><ion-icon name="warning-outline"></ion-icon><div>That invite link doesn't match anyone. Ask your friend to send it again, or add their friend code below.</div></div>
  <?php endif; ?>

  <div class="friends-grid">
    <div class="stack lg">
      <div id="roomNow"></div>
      <div id="invites"></div>
      <section class="panel">
        <div class="panel-head"><h2><ion-icon name="people-outline"></ion-icon> Friends</h2><span class="tiny muted" id="friendCount"></span></div>
        <div class="panel-body" id="friendList"><div class="skeleton" style="height:120px"></div></div>
      </section>
      <section class="panel" id="requestsPanel" hidden>
        <div class="panel-head"><h2><ion-icon name="person-add-outline"></ion-icon> Friend requests</h2></div>
        <div class="panel-body" id="requests"></div>
      </section>
    </div>

    <aside class="stack lg">
      <section class="panel pad stack">
        <h2 class="section-title" style="margin:0"><ion-icon name="link-outline"></ion-icon> Invite friends</h2>
        <p class="small soft">Send your link. Anyone who opens it becomes your friend, even if they're new to PrepSession.</p>
        <div class="friend-code-box"><span class="tiny muted">Your friend code</span><strong id="myCode">····-····</strong></div>
        <div class="row">
          <button type="button" class="ui-btn primary grow" id="copyLink"><ion-icon name="copy-outline"></ion-icon> Copy invite link</button>
          <button type="button" class="ui-btn" id="shareLink" hidden><ion-icon name="share-social-outline"></ion-icon> Share</button>
        </div>
        <p class="hint" id="referralNote">When someone joins through your link and confirms their email, you both get <?= REFERRAL_BONUS ?> extra AI requests a day.</p>
      </section>
      <section class="panel pad stack">
        <h2 class="section-title" style="margin:0"><ion-icon name="person-add-outline"></ion-icon> Add by friend code</h2>
        <form class="row" id="addForm" novalidate>
          <input class="input grow" id="addCode" maxlength="12" placeholder="e.g. K7Q2-M9XP" autocomplete="off" aria-label="Friend code" />
          <button type="submit" class="ui-btn">Add</button>
        </form>
        <p class="hint">Ask a friend for the code on their Friends page.</p>
      </section>
    </aside>
  </div>
<?php endif; ?>
</div>
<?php
$hide_footer  = true;
$page_scripts = $user ? ['assets/js/friends.js'] : [];
require __DIR__ . '/includes/footer.php';
