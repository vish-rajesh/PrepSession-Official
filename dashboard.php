<?php
require_once __DIR__ . '/includes/config.php';
require_once __DIR__ . '/includes/gemini.php';
require_login();

$user     = current_user();
$userId   = (int) $user['id'];
$settings = get_user_settings($userId);
$prefs    = public_settings($settings);
$tz       = $settings['timezone'] ?: 'UTC';
$stats    = user_stats($userId, $tz);
$decks    = deck_summaries($userId);
$exams    = $decks ? exams_upcoming($userId, $tz) : [];
$insights = $decks ? user_insights($userId, $tz, $stats) : null;
$aiOn     = ai_configured();

$recent = db()->prepare("SELECT s.*, d.title AS deck_title, d.color AS deck_color FROM study_sessions s
                          LEFT JOIN decks d ON d.id = s.deck_id
                         WHERE s.user_id = ? AND s.status != 'active' ORDER BY s.completed_at DESC LIMIT 6");
$recent->execute([$userId]);
$recent = $recent->fetchAll();

try {
    $localHour = (int) (new DateTime('now', new DateTimeZone($tz)))->format('G');
} catch (Throwable $e) {
    $localHour = (int) gmdate('G');
}
$greeting = $localHour < 5 ? 'Up late' : ($localHour < 12 ? 'Good morning' : ($localHour < 18 ? 'Good afternoon' : 'Good evening'));
$firstName = explode(' ', trim($user['username']))[0];

$goal    = max(1, (int) $prefs['daily_goal_min']);
$goalPct = min(100, (int) round($stats['today_min'] / $goal * 100));
$methods = study_methods();

// The deck to suggest continuing: most due, else most recently studied.
$continue = null;
foreach ($decks as $d) {
    if ($d['due_count'] > 0 && (!$continue || $d['due_count'] > $continue['due_count'])) $continue = $d;
}
$continue = $continue ?? ($decks[0] ?? null);

// Heatmap: 17 full weeks ending this week (Sunday-start columns).
$weeks = 26;
$todayTs = strtotime($stats['today'] . ' 00:00:00 UTC');
$dow = (int) gmdate('w', $todayTs);
$startTs = $todayTs - ($dow + 7 * ($weeks - 1)) * 86400;
$cells = [];
for ($i = 0; $i < $weeks * 7; $i++) {
    $ts = $startTs + $i * 86400;
    $d = gmdate('Y-m-d', $ts);
    $a = $stats['activity'][$d] ?? null;
    $min = $a['min'] ?? 0;
    $rev = $a['reviews'] ?? 0;
    $score = $min + $rev / 4; // ~4 reviews ≈ 1 minute of study
    $level = $ts > $todayTs ? 'future' : ($score <= 0 ? '' : ($score < 10 ? 'l1' : ($score < 25 ? 'l2' : ($score < 50 ? 'l3' : 'l4'))));
    $label = gmdate('D, M j', $ts) . ($ts > $todayTs ? '' : ': ' . ($min ? fmt_minutes($min) : 'no study') . ($rev ? ", $rev reviews" : ''));
    $cells[] = ['level' => $level, 'label' => $label, 'today' => $ts === $todayTs];
}

$page_title = 'Dashboard · PrepSession';
$body_class = 'app';
$active     = 'dashboard';
$extra_css  = ['assets/css/pages.css'];
require __DIR__ . '/includes/header.php';
?>
<div class="container page">

  <?php if (!$decks): ?>
  <!-- ============ First run ============ -->
  <section class="onboard panel">
    <div class="onboard-copy">
      <span class="eyebrow">Welcome, <?= e($firstName) ?></span>
      <h1>Turn your notes into a study plan in under a minute.</h1>
      <p>Upload lecture slides, a PDF, a photo of handwritten notes, or just paste text. PrepSession builds flashcards,
        a quiz, a mind map and fill-in-the-blanks, then guides you through a timed session and schedules reviews so it sticks.</p>
      <div class="row mt-5">
        <a class="ui-btn ai lg" href="create.php"><ion-icon name="sparkles"></ion-icon> Create a deck with AI</a>
        <a class="ui-btn lg" href="create.php?mode=manual"><ion-icon name="create-outline"></ion-icon> Start from scratch</a>
        <a class="ui-btn ghost lg" href="create.php?mode=import"><ion-icon name="download-outline"></ion-icon> Import from Quizlet / CSV</a>
      </div>
    </div>
    <div class="onboard-side">
    <img class="onboard-photo" src="assets/img/bg/bg-library-reading-room-md.webp" srcset="assets/img/bg/bg-library-reading-room-sm.webp 768w, assets/img/bg/bg-library-reading-room-md.webp 1280w" sizes="(max-width: 860px) 100vw, 480px" alt="" decoding="async" />
    <ol class="onboard-steps">
      <li><span>1</span><div><strong>Add your material</strong><p>PDF, slides, Word, images or text.</p></div></li>
      <li><span>2</span><div><strong>Study in a guided session</strong><p>Flashcards, quizzes, mind maps, speed notes and explaining out loud, all on a timer.</p></div></li>
      <li><span>3</span><div><strong>Close the gaps</strong><p>AI finds what you missed and turns it into cards.</p></div></li>
      <li><span>4</span><div><strong>Review at the right time</strong><p>Spaced repetition brings each card back just before you'd forget it.</p></div></li>
    </ol>
    </div>
  </section>
  <?php else: ?>

  <!-- ============ Header (desk-lamp photo banner) ============ -->
  <div class="page-head photo-head">
    <img class="photo-head-img" src="assets/img/bg/bg-desk-lamplight-md.webp" srcset="assets/img/bg/bg-desk-lamplight-sm.webp 768w, assets/img/bg/bg-desk-lamplight-md.webp 1280w, assets/img/bg/bg-desk-lamplight.webp 1920w" sizes="(max-width: 1212px) 100vw, 1180px" alt="" fetchpriority="high" decoding="async" />
    <div>
      <h1><?= e($greeting) ?>, <?= e($firstName) ?></h1>
      <p>
        <?php if ($stats['due'] > 0): ?>
          You have <strong><?= $stats['due'] ?> card<?= $stats['due'] === 1 ? '' : 's' ?></strong> due for review.
        <?php elseif ($stats['today_min'] >= $goal): ?>
          Daily goal reached. Nice work.
        <?php else: ?>
          You're all caught up on reviews.
        <?php endif; ?>
        <?php if ($stats['streak'] > 1): ?> · <span class="streak-inline"><ion-icon name="flame"></ion-icon> <?= $stats['streak'] ?>-day streak</span><?php endif; ?>
      </p>
    </div>
    <div class="row">
      <a class="ui-btn" href="create.php"><ion-icon name="sparkles-outline"></ion-icon> New deck</a>
      <a class="ui-btn primary" href="prepSession.php"><ion-icon name="play"></ion-icon> Start a session</a>
    </div>
  </div>

  <!-- ============ Today ============ -->
  <section class="today-grid">
    <div class="panel today-card">
      <div class="ring" style="--size:132px;--stroke:11px" data-ring="<?= $goalPct ?>">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle class="ring-track" cx="60" cy="60" r="52"></circle>
          <circle class="ring-fill" cx="60" cy="60" r="52" stroke-dasharray="326.7" stroke-dashoffset="<?= 326.7 * (1 - $goalPct / 100) ?>"></circle>
        </svg>
        <div class="ring-label"><strong><?= (int) $stats['today_min'] ?></strong><span>of <?= $goal ?> min</span></div>
      </div>
      <div class="today-copy">
        <span class="eyebrow">Today</span>
        <h2><?= $goalPct >= 100 ? 'Goal complete' : ($stats['today_min'] > 0 ? 'Keep going' : "Let's get started") ?></h2>
        <p class="soft small"><?= $goalPct >= 100 ? 'Anything more is a bonus for tomorrow-you.' : 'A ' . max(5, $goal - (int) $stats['today_min']) . '-minute session gets you to your daily goal.' ?></p>
        <div class="row mt-3">
          <a class="ui-btn primary" href="prepSession.php?minutes=<?= max(10, min(60, $goal - (int) $stats['today_min'])) ?>"><ion-icon name="play"></ion-icon> Quick session</a>
          <a class="ui-btn ghost sm" href="account.php#prefs">Change goal</a>
        </div>
      </div>
    </div>

    <div class="panel review-card<?= $stats['due'] ? ' has-due' : '' ?>">
      <div class="review-top">
        <div class="list-icon"><ion-icon name="albums-outline"></ion-icon></div>
        <div>
          <div class="eyebrow">Spaced review</div>
          <div class="review-num"><?= $stats['due'] ?> <span>due</span></div>
        </div>
      </div>
      <p class="soft small"><?= $stats['due'] ? 'Cards you are about to forget. Reviewing now takes about ' . max(1, (int) ceil($stats['due'] * 8 / 60)) . ' min.' : ($stats['new'] ? "Nothing due. {$stats['new']} new cards are ready to learn." : 'Nothing due right now. Check back later.') ?></p>
      <a class="ui-btn <?= $stats['due'] ? 'primary' : 'soft' ?> block mt-3" href="prepSession.php?review=1"><ion-icon name="repeat"></ion-icon> <?= $stats['due'] ? 'Review now' : 'Learn new cards' ?></a>
    </div>

    <div class="panel streak-card">
      <div class="streak-flame<?= $stats['streak'] ? ' lit' : '' ?>"><ion-icon name="flame"></ion-icon></div>
      <div class="review-num"><?= $stats['streak'] ?> <span>day streak</span></div>
      <p class="soft small">Best: <?= $stats['best_streak'] ?> day<?= $stats['best_streak'] === 1 ? '' : 's' ?> · This week: <?= fmt_minutes($stats['week_min']) ?></p>
    </div>
  </section>

  <!-- ============ Exams ============ -->
  <section class="mt-5">
    <div class="row between" style="margin-bottom:14px">
      <h2 class="section-title" style="margin:0"><ion-icon name="school-outline"></ion-icon> Exams</h2>
      <button class="ui-btn sm" type="button" id="addExam"><ion-icon name="add"></ion-icon> Add exam</button>
    </div>
    <?php if (!$exams): ?>
      <div class="panel pad row between exam-empty">
        <div class="grow">
          <strong>Got a test coming up?</strong>
          <p class="soft small">Add the date and the decks it covers. PrepSession spaces your sessions out to match the time you have, ends with a review the day before, and predicts how much you'll remember on the day.</p>
        </div>
        <button class="ui-btn primary" type="button" data-add-exam><ion-icon name="calendar-outline"></ion-icon> Plan for an exam</button>
      </div>
    <?php else: ?>
      <div class="exam-cards">
        <?php foreach ($exams as $ex): $next = $ex['plan'][0] ?? null; ?>
        <a class="panel exam-card" href="exam.php?id=<?= $ex['id'] ?>">
          <div class="exam-mini-count<?= $ex['days_left'] <= 3 ? ' soon' : '' ?>"><?= max(0, $ex['days_left']) ?><span><?= $ex['days_left'] === 1 ? 'day' : 'days' ?></span></div>
          <div class="grow" style="min-width:0">
            <strong class="truncate" style="display:block"><?= e($ex['title']) ?></strong>
            <div class="small soft">Readiness <strong><?= (int) $ex['readiness']['readiness'] ?>%</strong> · <?= (int) $ex['readiness']['coverage'] ?>% studied</div>
            <div class="bar thin mt-2"><span style="width:<?= (int) $ex['readiness']['readiness'] ?>%"></span></div>
            <?php if ($next): ?>
              <div class="tiny muted mt-2"><?= $next['offset'] === 0 ? ($next['done'] ? '✓ Today\'s session done' : 'Session planned for today') : 'Next session: ' . e($next['label']) ?></div>
            <?php endif; ?>
          </div>
        </a>
        <?php endforeach; ?>
      </div>
    <?php endif; ?>
  </section>

  <!-- ============ Totals ============ -->
  <section class="grid cols-4 mt-4">
    <div class="panel stat"><span class="stat-label"><ion-icon name="time-outline"></ion-icon> Total study time</span><span class="stat-value"><?= fmt_minutes($stats['total_min']) ?></span><span class="stat-sub"><?= $stats['sessions'] ?> session<?= $stats['sessions'] === 1 ? '' : 's' ?></span></div>
    <div class="panel stat"><span class="stat-label"><ion-icon name="layers-outline"></ion-icon> Cards</span><span class="stat-value" data-countup><?= $stats['cards'] ?></span><span class="stat-sub">across <?= count($decks) ?> deck<?= count($decks) === 1 ? '' : 's' ?></span></div>
    <div class="panel stat"><span class="stat-label"><ion-icon name="ribbon-outline"></ion-icon> Mastered</span><span class="stat-value" data-countup><?= $stats['mastered'] ?></span><span class="stat-sub">remembered 3+ weeks out</span></div>
    <div class="panel stat"><span class="stat-label"><ion-icon name="checkmark-done-outline"></ion-icon> Reviews</span><span class="stat-value" data-countup><?= $stats['reviews'] ?></span><span class="stat-sub"><?= $stats['today_reviews'] ?> today</span></div>
  </section>

  <!-- ============ Decks ============ -->
  <section class="mt-6">
    <div class="row between" style="margin-bottom:14px">
      <h2 class="section-title" style="margin:0"><ion-icon name="library-outline"></ion-icon> Your decks</h2>
      <div class="row">
        <label class="search-box"><ion-icon name="search-outline"></ion-icon><input type="search" id="deckSearch" placeholder="Search decks" aria-label="Search decks" /></label>
      </div>
    </div>
    <div class="deck-grid" id="deckGrid">
      <a class="deck-tile deck-new" href="create.php">
        <img class="px halo deck-new-ico" src="assets/img/icons/image-file.png" alt="" />
        <strong>New deck</strong>
        <span class="small">From notes, files, or scratch</span>
      </a>
      <?php foreach ($decks as $d): ?>
      <a class="deck-tile c-<?= e($d['color']) ?>" href="deck.php?id=<?= $d['id'] ?>" data-search="<?= e(mb_strtolower($d['title'] . ' ' . $d['subject'])) ?>">
        <?php if ($d['subject'] !== ''): ?><span class="deck-subject"><?= e($d['subject']) ?></span><?php endif; ?>
        <h3><?= e($d['title']) ?></h3>
        <div class="deck-meta">
          <?php if ($d['flash_count']): ?><span class="badge"><ion-icon name="albums-outline"></ion-icon><?= $d['flash_count'] ?></span><?php endif; ?>
          <?php if ($d['quiz_count']): ?><span class="badge"><ion-icon name="help-circle-outline"></ion-icon><?= $d['quiz_count'] ?></span><?php endif; ?>
          <?php if ($d['has_mindmap']): ?><span class="badge"><ion-icon name="git-network-outline"></ion-icon>map</span><?php endif; ?>
          <?php if ($d['cloze_count']): ?><span class="badge"><ion-icon name="create-outline"></ion-icon><?= $d['cloze_count'] ?></span><?php endif; ?>
          <?php if ($d['due_count']): ?><span class="badge warn"><?= $d['due_count'] ?> due</span><?php endif; ?>
          <?php if ($d['source'] === 'ai'): ?><span class="badge brand"><ion-icon name="sparkles"></ion-icon>AI</span><?php endif; ?>
        </div>
        <div>
          <div class="row between tiny muted" style="margin-bottom:5px"><span>Mastery</span><span><?= $d['mastery'] ?>%</span></div>
          <div class="bar thin"><span style="width:<?= $d['mastery'] ?>%"></span></div>
        </div>
        <div class="deck-foot">
          <span><?= $d['last_studied_at'] ? 'Studied ' . e(time_ago($d['last_studied_at'])) : 'Not studied yet' ?></span>
          <ion-icon name="arrow-forward"></ion-icon>
        </div>
      </a>
      <?php endforeach; ?>
    </div>
    <p class="muted small center mt-4 hidden" id="deckNoMatch">No decks match your search.</p>
  </section>

  <!-- ============ Insights ============ -->
  <?php if ($insights && $insights['studied']): ?>
  <section class="mt-6">
    <div class="row between" style="margin-bottom:14px">
      <h2 class="section-title" style="margin:0"><ion-icon name="analytics-outline"></ion-icon> How your memory is doing</h2>
    </div>
    <?php if ($insights['massed']): ?>
      <div class="callout warn" style="margin-bottom:14px"><ion-icon name="warning-outline"></ion-icon>
        <div><strong>Most of this week's study happened on one day.</strong> Cramming feels productive, but the same time spread over several days is remembered far better. Try a few shorter sessions instead.</div></div>
    <?php endif; ?>
    <div class="insights-grid">
      <div class="panel insight">
        <span class="stat-label"><ion-icon name="pulse-outline"></ion-icon> Predicted recall now</span>
        <span class="big"><?= (int) $insights['memory'] ?>%</span>
        <span class="tiny muted">across <?= $insights['studied'] ?> studied cards · target <?= $insights['retention'] ?>%</span>
      </div>
      <div class="panel insight">
        <span class="stat-label"><ion-icon name="calendar-outline"></ion-icon> Reviews coming up</span>
        <?php $maxF = max(1, max($insights['forecast'])); ?>
        <div class="forecast" role="img" aria-label="Flashcards due over the next 7 days">
          <?php $i = 0; foreach ($insights['forecast'] as $d => $c): ?>
            <div class="fc-bar" title="<?= e(gmdate('D j M', strtotime($d . ' 12:00 UTC'))) ?>: <?= $c ?> due"><i style="height:<?= max(3, (int) round($c / $maxF * 40)) ?>px"></i><span><?= $i === 0 ? 'Today' : e(gmdate('D', strtotime($d . ' 12:00 UTC'))) ?></span></div>
          <?php $i++; endforeach; ?>
        </div>
      </div>
      <div class="panel insight">
        <span class="stat-label"><ion-icon name="speedometer-outline"></ion-icon> When you're sure, you're right</span>
        <?php $sure = $insights['calibration']['sure'] ?? null; ?>
        <?php if ($sure && $sure['n'] >= 5): ?>
          <span class="big"><?= $sure['pct'] ?>%</span>
          <span class="tiny muted"><?= $sure['pct'] >= 85 ? 'Your confidence matches your results' : ($sure['pct'] >= 60 ? 'A bit overconfident' : 'Often overconfident: trust your results over your feelings') ?> · last 30 days</span>
        <?php else: ?>
          <span class="big muted">Not yet</span>
          <span class="tiny muted">Rate your confidence in a few quizzes to see this.</span>
        <?php endif; ?>
      </div>
      <div class="panel insight">
        <span class="stat-label"><ion-icon name="git-commit-outline"></ion-icon> Consistency</span>
        <span class="big"><?= $insights['active_days'] ?><span class="muted" style="font-size:1rem;font-weight:500"> / 14 days</span></span>
        <span class="tiny muted">Short, regular sessions beat occasional long ones.</span>
      </div>
    </div>

    <?php if ($insights['struggling']): ?>
    <div class="panel mt-4">
      <div class="panel-head"><h3><ion-icon name="bandage-outline"></ion-icon> Cards you keep forgetting</h3><span class="muted small">Usually a sign the card is too big or vague</span></div>
      <ul class="struggle-list">
        <?php foreach ($insights['struggling'] as $c): ?>
          <li data-card="<?= $c['id'] ?>">
            <div class="grow" style="min-width:0"><div class="truncate"><strong><?= e($c['front']) ?></strong></div><div class="tiny muted"><?= e($c['deck']) ?> · forgotten <?= $c['lapses'] ?>×</div></div>
            <?php if ($aiOn): ?><button class="ui-btn sm ai" type="button" data-fix="<?= $c['id'] ?>" data-deck="<?= $c['deck_id'] ?>"><ion-icon name="sparkles"></ion-icon> Fix with AI</button><?php endif; ?>
            <a class="ui-btn sm ghost" href="deck.php?id=<?= $c['deck_id'] ?>">Edit</a>
          </li>
        <?php endforeach; ?>
      </ul>
    </div>
    <?php endif; ?>
  </section>
  <?php endif; ?>

  <!-- ============ Activity + recent ============ -->
  <section class="grid cols-2 mt-6 activity-grid">
    <div class="panel">
      <div class="panel-head"><h2><ion-icon name="calendar-outline"></ion-icon> Activity</h2><span class="muted small">Last <?= $weeks ?> weeks</span></div>
      <div class="panel-body">
        <div class="heatmap" id="heatmap" role="img" aria-label="Study activity over the last <?= $weeks ?> weeks">
          <?php foreach ($cells as $c): ?><span class="hm <?= $c['level'] ?><?= $c['today'] ? ' today' : '' ?>" title="<?= e($c['label']) ?>"></span><?php endforeach; ?>
        </div>
        <div class="row between mt-3">
          <span class="muted small"><?= fmt_minutes($stats['week_min']) ?> this week</span>
          <span class="hm-legend">Less <span class="hm"></span><span class="hm l1"></span><span class="hm l2"></span><span class="hm l3"></span><span class="hm l4"></span> More</span>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2><ion-icon name="time-outline"></ion-icon> Recent sessions</h2></div>
      <?php if (!$recent): ?>
        <div class="empty"><ion-icon name="hourglass-outline"></ion-icon><h3>No sessions yet</h3><p>Finish a study session and it'll show up here with your stats.</p></div>
      <?php else: ?>
      <div class="list">
        <?php foreach ($recent as $s):
            $ms = normalize_method_keys(json_decode($s['methods'], true) ?: []);
            $answered = (int) $s['correct'] + (int) $s['incorrect'];
            $acc = $answered ? (int) round($s['correct'] / $answered * 100) : null;
            $title = $s['name'] !== '' ? $s['name'] : ($s['mode'] === 'review' ? 'Spaced review' : ($s['deck_title'] ?? 'Study session'));
        ?>
        <a class="list-row row-link" href="studyRecap.php?id=<?= (int) $s['id'] ?>">
          <div class="list-icon c-<?= e($s['deck_color'] ?? 'sage') ?>" style="background:color-mix(in srgb, var(--deck) 15%, transparent);color:var(--deck)">
            <ion-icon name="<?= $s['mode'] === 'review' ? 'repeat' : e($methods[$ms[0] ?? 'flashcards'][2]) ?>"></ion-icon>
          </div>
          <div class="grow">
            <div class="list-title truncate"><?= e($title) ?></div>
            <div class="list-sub"><?= e(time_ago($s['completed_at'])) ?> · <?= fmt_minutes((int) round($s['active_sec'] / 60)) ?><?= (int) $s['cards_reviewed'] ? ' · ' . (int) $s['cards_reviewed'] . ' cards' : '' ?><?= $s['status'] === 'ended' ? ' · ended early' : '' ?></div>
          </div>
          <?php if ($acc !== null): ?><span class="badge <?= $acc >= 80 ? 'ok' : ($acc >= 50 ? 'warn' : 'bad') ?>"><?= $acc ?>%</span><?php endif; ?>
        </a>
        <?php endforeach; ?>
      </div>
      <?php endif; ?>
    </div>
  </section>
  <?php endif; ?>

  <?php if (!ai_configured() && is_dev()): ?>
  <div class="callout warn mt-6">
    <ion-icon name="key-outline"></ion-icon>
    <div><strong>AI isn't connected yet.</strong> Copy <code>config.local.example.php</code> to <code>config.local.php</code> and paste your Gemini API key to enable note → deck generation and AI feedback. Everything else works without it. <span class="muted">(Only shown in development mode.)</span></div>
  </div>
  <?php endif; ?>
</div>

<script>
  (function () {
    // Cards a guest made before signing up are kept locally; offer to save them.
    const guest = window.PS.store.get("ps_ai_draft_0");
    if (guest && guest.preview) {
      const c = window.PS.el("div", { class: "callout ok", style: { marginBottom: "20px" } },
        window.PS.icon("sparkles-outline"),
        window.PS.el("div", { class: "grow" }, window.PS.el("strong", null, "You have unsaved study material"), " from a session before you signed up."),
        window.PS.el("a", { class: "ui-btn sm primary", href: "create.php" }, "Review & save"));
      document.querySelector(".page").prepend(c);
    }
    const hm = document.getElementById("heatmap");
    if (hm) hm.scrollLeft = hm.scrollWidth; // most recent weeks first on narrow screens
    const input = document.getElementById("deckSearch");
    if (!input) return;
    const tiles = Array.from(document.querySelectorAll("#deckGrid [data-search]"));
    const none = document.getElementById("deckNoMatch");
    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      let shown = 0;
      tiles.forEach((t) => {
        const hit = !q || t.dataset.search.includes(q);
        t.hidden = !hit;
        if (hit) shown++;
      });
      none.classList.toggle("hidden", shown > 0 || !q);
    });
  })();
</script>
<script>window.DASH_CTX = <?= json_encode(['decks' => $decks], JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP) ?>;</script>
<script>
  document.addEventListener("DOMContentLoaded", () => {
    const { el, icon, api, toast, modal, plural } = window.PS;
    const decks = window.DASH_CTX.decks;
    document.querySelectorAll("#addExam, [data-add-exam]").forEach((b) => b.addEventListener("click", async () => {
      if (!decks.length) return toast("Create a deck first.", "warn");
      const exam = await window.PS.openExamDialog({ decks });
      if (exam) location.href = "exam.php?id=" + exam.id;
    }));

    // "Fix with AI": rewrite a card you keep forgetting into clearer, smaller cards.
    document.querySelectorAll("[data-fix]").forEach((b) => b.addEventListener("click", async () => {
      const id = Number(b.dataset.fix), deckId = Number(b.dataset.deck);
      b.classList.add("is-loading");
      try {
        const { result } = await api.post("api/ai.php", { action: "fix_card", card_id: id });
        const keep = result.cards.map(() => true);
        modal({
          title: "Suggested rewrite", size: "lg",
          body: el("div", { class: "stack" },
            el("div", { class: "callout" }, icon("bulb-outline"), el("div", null, result.diagnosis)),
            ...result.cards.map((c, i) => {
              const cb = el("input", { type: "checkbox" });
              cb.checked = true;
              cb.addEventListener("change", () => (keep[i] = cb.checked));
              return el("label", { class: "pick-row" }, cb, el("span", null, el("strong", null, c.front), " → ", c.back, c.extra ? el("span", { class: "muted" }, " · " + c.extra) : null));
            }),
            el("p", { class: "hint" }, "The new cards start fresh. The old card is removed.")),
          actions: [
            { label: "Keep the old card" },
            { label: "Replace with these", variant: "primary", onClick: async () => {
              const items = result.cards.filter((_, i) => keep[i]);
              if (!items.length) return false;
              try {
                await api.post("api/cards.php", { action: "add", deck_id: deckId, kind: "flash", items });
                await api.post("api/cards.php", { action: "delete", id });
                document.querySelector(`[data-card="${id}"]`)?.remove();
                toast(`Replaced with ${plural(items.length, "clearer card")}.`, "success");
              } catch (err) {
                toast(err.message, "error");
                return false;
              }
            } },
          ],
        });
      } catch (err) {
        toast(err.message, "error");
      } finally {
        b.classList.remove("is-loading");
      }
    }));
  });
</script>
<?php
$hide_footer  = true;
$page_scripts = ['assets/js/exams.js', 'assets/vendor/anime.umd.min.js', 'assets/js/fx.js'];
require __DIR__ . '/includes/footer.php';
