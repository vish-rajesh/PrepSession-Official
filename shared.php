<?php
/**
 * Public, read-only preview of a shared deck (shared.php?t=TOKEN).
 * Anyone with the link can view it; logged-in users can copy it into their library.
 */
require_once __DIR__ . '/includes/config.php';

$token = (string) ($_GET['t'] ?? '');
$deck = null;
if (preg_match('/^[a-f0-9]{24}$/', $token)) {
    $stmt = db()->prepare('SELECT d.*, u.username AS owner FROM decks d JOIN users u ON u.id = d.user_id WHERE d.share_token = ?');
    $stmt->execute([$token]);
    $deck = $stmt->fetch() ?: null;
}
$user = current_user();

$cards = $quiz = [];
if ($deck) {
    $stmt = db()->prepare('SELECT kind, front, back, choices_json FROM cards WHERE deck_id = ? ORDER BY position, id');
    $stmt->execute([$deck['id']]);
    foreach ($stmt->fetchAll() as $c) {
        if ($c['kind'] === 'quiz') $quiz[] = $c; else $cards[] = $c;
    }
} else {
    http_response_code(404);
}

$page_title = ($deck ? $deck['title'] . ' · shared deck' : 'Deck not found') . ' · PrepSession';
$body_class = 'app';
$extra_css  = ['assets/css/pages.css'];
$extra_head = '<meta name="robots" content="noindex" />';
require __DIR__ . '/includes/header.php';
?>
<div class="container narrow page">
<?php if (!$deck): ?>
  <div class="panel empty">
    <ion-icon name="link-outline"></ion-icon>
    <h3>This link isn't active</h3>
    <p>The owner may have stopped sharing this deck.</p>
    <a class="ui-btn primary" href="<?= $user ? 'dashboard.php' : 'home.php' ?>">Go to PrepSession</a>
  </div>
<?php else: ?>
  <section class="panel shared-hero deck-hero c-<?= e($deck['color']) ?>" style="display:block">
    <span class="eyebrow">Shared by <?= e($deck['owner']) ?></span>
    <h1 style="font-size:clamp(1.6rem,3.4vw,2.3rem);letter-spacing:-0.02em;margin:6px 0"><?= e($deck['title']) ?></h1>
    <?php if ($deck['description'] !== ''): ?><p class="soft"><?= e($deck['description']) ?></p><?php endif; ?>
    <div class="deck-stats mt-3">
      <span class="deck-stat"><ion-icon name="albums-outline"></ion-icon><?= plural(count($cards), 'flashcard') ?></span>
      <span class="deck-stat"><ion-icon name="help-circle-outline"></ion-icon><?= plural(count($quiz), 'quiz question') ?></span>
      <?php if ($deck['mindmap_json'] !== ''): ?><span class="deck-stat"><ion-icon name="git-network-outline"></ion-icon>Mind map</span><?php endif; ?>
      <?php $clozeCount = count(json_decode($deck['cloze_json'], true) ?: []); if ($clozeCount): ?><span class="deck-stat"><ion-icon name="create-outline"></ion-icon><?= plural($clozeCount, 'fill-in-the-blank') ?></span><?php endif; ?>
    </div>
    <div class="row mt-5">
      <?php if ($user): ?>
        <?php if ((int) $deck['user_id'] === (int) $user['id']): ?>
          <a class="ui-btn primary lg" href="deck.php?id=<?= (int) $deck['id'] ?>"><ion-icon name="create-outline"></ion-icon> This is your deck: open it</a>
        <?php else: ?>
          <button class="ui-btn primary lg" type="button" id="copyDeck"><ion-icon name="copy-outline"></ion-icon> Add to my library</button>
        <?php endif; ?>
      <?php else: ?>
        <button class="ui-btn primary lg" type="button" data-open-signup><ion-icon name="person-add-outline"></ion-icon> Sign up free to study this deck</button>
        <button class="ui-btn lg" type="button" data-open-login>Log in</button>
      <?php endif; ?>
    </div>
  </section>

  <?php if ($deck['summary'] !== ''): ?>
  <section class="panel pad mt-4">
    <h2 class="section-title"><ion-icon name="bulb-outline"></ion-icon> Key takeaways</h2>
    <ul class="bullets soft">
      <?php foreach (preg_split('/\n+/', trim($deck['summary'])) as $line): $line = trim(preg_replace('/^[-*•]\s*/', '', $line)); if ($line === '') continue; ?>
        <li><?= e($line) ?></li>
      <?php endforeach; ?>
    </ul>
  </section>
  <?php endif; ?>

  <?php if ($cards): ?>
  <section class="mt-4">
    <h2 class="section-title"><ion-icon name="albums-outline"></ion-icon> Preview</h2>
    <div class="shared-preview">
      <?php foreach (array_slice($cards, 0, 12) as $c): ?>
        <div class="mini-card"><strong><?= e($c['front']) ?></strong><span><?= e($c['back']) ?></span></div>
      <?php endforeach; ?>
    </div>
    <?php if (count($cards) > 12): ?><p class="muted small center mt-3">+ <?= count($cards) - 12 ?> more cards</p><?php endif; ?>
  </section>
  <?php endif; ?>

  <script>
    (function () {
      const btn = document.getElementById("copyDeck");
      if (!btn) return;
      btn.addEventListener("click", async () => {
        btn.classList.add("is-loading");
        try {
          const res = await window.PS.api.post("api/decks.php", { action: "import_shared", token: <?= json_encode($token) ?> });
          location.href = "deck.php?id=" + res.id + "&created=1";
        } catch (err) {
          window.PS.toast(err.message, "error");
          btn.classList.remove("is-loading");
        }
      });
    })();
  </script>
<?php endif; ?>
</div>
<?php
$hide_footer = true;
require __DIR__ . '/includes/footer.php';
