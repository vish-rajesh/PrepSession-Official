<?php
require_once __DIR__ . '/includes/config.php';
require_once __DIR__ . '/includes/gemini.php';
require_login();

$user   = current_user();
$userId = (int) $user['id'];
$deck   = deck_full($userId, (int) ($_GET['id'] ?? 0));
if (!$deck) {
    http_response_code(404);
}

$ctx = $deck ? [
    'deck'         => $deck,
    'aiConfigured' => ai_allowed_for($user),   // hidden until the email is verified
    'colors'       => DECK_COLORS,
    'shareUrl'     => $deck['share_token'] ? app_url('shared.php?t=' . $deck['share_token']) : null,
    'copies'       => deck_copy_count((int) $deck['id']),
    'created'      => isset($_GET['created']),
    'tab'          => $_GET['tab'] ?? null,
] : null;

$page_title = ($deck ? $deck['title'] : 'Deck not found') . ' · PrepSession';
$body_class = 'app';
$active     = 'dashboard';
$extra_css  = ['assets/css/pages.css', 'assets/css/mindmap.css'];
require __DIR__ . '/includes/header.php';
?>
<div class="container page deck-page">
  <a class="back-link" href="dashboard.php"><ion-icon name="arrow-back"></ion-icon> Dashboard</a>
  <?php if (!$deck): ?>
    <div class="panel empty mt-4">
      <ion-icon name="search-outline"></ion-icon>
      <h3>Deck not found</h3>
      <p>It may have been deleted, or it belongs to another account.</p>
      <a class="ui-btn primary" href="dashboard.php">Back to dashboard</a>
    </div>
  <?php else: ?>
    <div id="deckApp"><div class="skeleton" style="height:180px;margin-top:16px"></div></div>
    <script>window.DECK_CTX = <?= json_encode($ctx, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP) ?>;</script>
  <?php endif; ?>
</div>
<?php
$hide_footer  = true;
$page_scripts = $deck ? ['assets/js/mindmap.js', 'assets/js/deck.js'] : [];
require __DIR__ . '/includes/footer.php';
