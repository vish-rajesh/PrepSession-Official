<?php
/**
 * A group study room (room.php?c=CODE). See includes/rooms.php.
 * Logged out: who invited you, and sign-up / log-in that bring you back here.
 */
require_once __DIR__ . '/includes/config.php';

$user = current_user();
$code = friend_code_normalize((string) ($_GET['c'] ?? ''));
$room = $code !== '' ? room_find($code) : null;
$open = $room && $room['closed_at'] === null;

if (!$user && $open) {
    referral_remember($room['host_id'], ['room' => $room['code']]);
}
$host = $room ? room_username($room['host_id']) : '';

$ctx = [
    'code'  => $room['code'] ?? '',
    'name'  => $room['name'] ?? '',
    'decks' => $user ? array_map(fn($d) => ['id' => $d['id'], 'title' => $d['title'], 'cards' => (int) $d['flash_count'], 'quiz' => (int) $d['quiz_count']],
                                 deck_summaries((int) $user['id'])) : [],
    'rhythms' => ROOM_RHYTHMS,
];

$page_title = ($room ? $room['name'] : 'Study room') . ' · PrepSession';
$page_description = $room ? "$host invited you to study together on PrepSession: a shared focus timer, chat and live group quizzes." : null;
$body_class = 'app room-page';
$active     = 'friends';
$extra_css  = ['assets/css/pages.css', 'assets/css/social.css'];
require __DIR__ . '/includes/header.php';
?>
<div class="container page">
<?php if (!$open): ?>
  <div class="panel empty" style="max-width:560px;margin:48px auto">
    <ion-icon name="people-outline"></ion-icon>
    <h3><?= $room ? 'This room has ended' : "We couldn't find that room" ?></h3>
    <p><?= $room ? 'Everyone has left, or the host closed it. Start a new one any time.' : 'Check the link, or ask for a new one.' ?></p>
    <a class="ui-btn primary" href="<?= $user ? 'friends.php' : 'home.php' ?>"><?= $user ? 'Start a new room' : 'Go to PrepSession' ?></a>
  </div>
<?php elseif (!$user): ?>
  <section class="win invite-landing" style="max-width:620px;margin:40px auto">
    <div class="win-bar"><img src="assets/img/brand/icon-32.png" alt="" width="16" height="16" /><span class="win-title">study_room.exe</span></div>
    <div class="win-body stack">
      <span class="eyebrow">Study room</span>
      <h1 style="font: 700 clamp(1.5rem,3.4vw,2rem)/1.2 var(--font-display); margin: 0;"><?= e($host) ?> invited you to "<?= e($room['name']) ?>"</h1>
      <p class="soft">Study together online: everyone follows one focus timer with breaks, chats between rounds, and plays live quizzes on the host's flashcards. Create a free account to join. It takes about 20 seconds.</p>
      <div class="row mt-2">
        <button class="ui-btn primary lg" type="button" data-open-signup data-auth-next="room.php?c=<?= e($room['code']) ?>"><ion-icon name="person-add-outline"></ion-icon> Join free</button>
        <button class="ui-btn lg" type="button" data-open-login data-auth-next="room.php?c=<?= e($room['code']) ?>">I have an account</button>
      </div>
    </div>
  </section>
<?php else: ?>
  <div id="roomApp" class="room-app" aria-live="polite">
    <div class="skeleton" style="height:420px"></div>
  </div>
  <script>window.ROOM_CTX = <?= json_encode($ctx, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG) ?>;</script>
<?php endif; ?>
</div>
<?php
$hide_footer  = true;
$page_scripts = $user && $open ? ['assets/js/room.js'] : [];
require __DIR__ . '/includes/footer.php';
