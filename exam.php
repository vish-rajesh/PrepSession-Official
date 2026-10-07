<?php
/** One exam: countdown, exam-day readiness forecast, spaced study plan, calendar export. */
require_once __DIR__ . '/includes/config.php';
require_login();

$user   = current_user();
$userId = (int) $user['id'];
$tz     = user_tz($userId);
$row    = exam_find($userId, (int) ($_GET['id'] ?? 0));
$exam   = $row ? exam_public($userId, $row, $tz) : null;
$decks  = deck_summaries($userId);
$deckById = array_column($decks, null, 'id');

$page_title = ($exam ? $exam['title'] : 'Exam not found') . ' · PrepSession';
$body_class = 'app';
$active     = 'dashboard';
$extra_css  = ['assets/css/pages.css'];
require __DIR__ . '/includes/header.php';
?>
<div class="container page exam-page">
  <a class="back-link" href="dashboard.php"><ion-icon name="arrow-back"></ion-icon> Dashboard</a>
<?php if (!$exam): ?>
  <div class="panel empty mt-4"><ion-icon name="search-outline"></ion-icon><h3>Exam not found</h3><a class="ui-btn primary" href="dashboard.php">Back to dashboard</a></div>
<?php else:
    $r = $exam['readiness'];
    $days = $exam['days_left'];
    $today = $exam['plan'][0] ?? null;
    $isToday = $today && $today['offset'] === 0;
    $ring = max(0, min(100, $r['readiness']));
?>
  <section class="panel exam-hero mt-4">
    <div class="exam-count">
      <span class="exam-days"><?= max(0, $days) ?></span>
      <span class="exam-days-label"><?= $days === 0 ? 'exam is today' : ($days === 1 ? 'day to go' : 'days to go') ?></span>
    </div>
    <div class="grow">
      <span class="eyebrow">Exam · <?= e((new DateTimeImmutable($exam['exam_date']))->format('l, F j')) ?></span>
      <h1><?= e($exam['title']) ?></h1>
      <div class="deck-meta mt-2">
        <?php foreach ($exam['deck_ids'] as $id): if (!isset($deckById[$id])) continue; $d = $deckById[$id]; ?>
          <a class="badge c-<?= e($d['color']) ?>" href="deck.php?id=<?= $id ?>" style="text-decoration:none"><span class="deck-dot"></span> <?= e($d['title']) ?></a>
        <?php endforeach; ?>
      </div>
    </div>
    <div class="row">
      <button class="ui-btn" type="button" id="editExam"><ion-icon name="create-outline"></ion-icon> Edit</button>
      <a class="ui-btn" href="api/exams.php?action=ics&id=<?= $exam['id'] ?>"><ion-icon name="calendar-outline"></ion-icon> Add to calendar</a>
      <?php if ($isToday && !$today['done']): ?>
        <a class="ui-btn primary" href="prepSession.php?exam=<?= $exam['id'] ?>"><ion-icon name="play"></ion-icon> Start today's session</a>
      <?php endif; ?>
    </div>
  </section>

  <div class="grid exam-grid mt-4">
    <section class="panel pad readiness-card">
      <h2 class="section-title"><ion-icon name="pulse-outline"></ion-icon> Exam-day readiness</h2>
      <div class="row" style="gap:20px;align-items:center">
        <div class="ring" style="--size:120px;--stroke:10px">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle class="ring-track" cx="60" cy="60" r="52"></circle>
            <circle class="ring-fill" cx="60" cy="60" r="52" stroke-dasharray="326.7" stroke-dashoffset="<?= 326.7 * (1 - $ring / 100) ?>"
              style="stroke:<?= $ring >= 80 ? 'var(--ok)' : ($ring >= 50 ? 'var(--warn)' : 'var(--bad)') ?>"></circle>
          </svg>
          <div class="ring-label"><strong><?= $ring ?>%</strong><span>recall</span></div>
        </div>
        <div class="grow small soft">
          <p>If you stopped studying now, this is how much of the material you'd be expected to recall on exam day, based on how well you know each card so far.</p>
          <p class="mt-2"><strong><?= $r['coverage'] ?>%</strong> of <?= $r['cards'] ?> cards studied at least once<?= $r['new'] ? ' · ' . $r['new'] . ' not started' : '' ?><?= $r['due'] ? ' · ' . $r['due'] . ' due now' : '' ?>.</p>
        </div>
      </div>
      <?php if ($r['weak']): ?>
        <h3 class="small mt-4" style="margin-bottom:6px">Weakest cards on exam day</h3>
        <ul class="weak-list">
          <?php foreach ($r['weak'] as $w): ?>
            <li><span class="truncate"><?= e($w['front']) ?></span><span class="badge <?= $w['recall'] >= 0.8 ? 'ok' : ($w['recall'] >= 0.5 ? 'warn' : 'bad') ?>"><?= (int) round($w['recall'] * 100) ?>%</span></li>
          <?php endforeach; ?>
        </ul>
      <?php endif; ?>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2><ion-icon name="calendar-outline"></ion-icon> Your study plan</h2>
      </div>
      <?php if (!$exam['plan']): ?>
        <div class="empty"><ion-icon name="ribbon-outline"></ion-icon><h3>Exam day</h3><p>Do a light warm-up review of your weakest cards. No cramming. Good luck!</p>
          <a class="ui-btn primary" href="prepSession.php?review=1">Quick review</a></div>
      <?php else: ?>
      <p class="hint" style="padding:12px 20px 0">Sessions are spaced further apart while the exam is far away and get closer together near the end, with the last one the day before (a night's sleep between sessions helps memory). Each day has its own kind of session: learning first, then review, deep-understanding and mock-exam days. On the days in between, a few minutes clearing due cards keeps everything on track.</p>
      <ol class="plan-days">
        <?php foreach ($exam['plan'] as $p): ?>
          <li class="plan-day phase-<?= e($p['phase']) ?><?= $p['done'] ? ' done' : '' ?><?= $p['offset'] === 0 ? ' today' : '' ?>">
            <span class="plan-dot"><?php if ($p['done']): ?><ion-icon name="checkmark"></ion-icon><?php endif; ?></span>
            <div class="grow">
              <div class="row between">
                <strong><?= e($p['label']) ?></strong>
                <span class="badge <?= $p['phase'] === 'final' ? 'warn' : ($p['type'] === 'learn' ? 'info' : ($p['type'] === 'exam' ? 'bad' : 'brand')) ?>"><?= e($p['type_label']) ?> · <?= (int) $p['minutes'] ?> min</span>
              </div>
              <p class="small soft"><?= e($p['focus']) ?></p>
              <?php if ($p['offset'] === 0 && !$p['done']): ?>
                <a class="ui-btn primary sm mt-2" href="prepSession.php?exam=<?= $exam['id'] ?>"><ion-icon name="play"></ion-icon> Start</a>
              <?php endif; ?>
            </div>
          </li>
        <?php endforeach; ?>
      </ol>
      <?php endif; ?>
    </section>
  </div>

  <section class="panel pad mt-4 row between">
    <div class="grow">
      <strong><ion-icon name="alarm-outline"></ion-icon> Your if-then plan</strong>
      <p class="soft">When it's <strong><?= e($exam['study_time']) ?></strong><?= $exam['study_place'] !== '' ? ' and I\'m at <strong>' . e($exam['study_place']) . '</strong>' : '' ?>, I open PrepSession and study for <?= (int) $exam['minutes_per_day'] ?> minutes.</p>
    </div>
    <div class="row">
      <a class="ui-btn" href="api/exams.php?action=ics&id=<?= $exam['id'] ?>"><ion-icon name="calendar-outline"></ion-icon> Add every session to my calendar</a>
      <button class="ui-btn danger-ghost" type="button" id="deleteExam"><ion-icon name="trash-outline"></ion-icon> Delete exam</button>
    </div>
  </section>

  <script>window.EXAM_CTX = <?= json_encode(['exam' => $exam, 'decks' => $decks], JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP) ?>;</script>
  <script>
    document.addEventListener("DOMContentLoaded", () => {
      const { exam, decks } = window.EXAM_CTX;
      document.getElementById("editExam").addEventListener("click", async () => {
        const saved = await window.PS.openExamDialog({ decks, exam });
        if (saved) location.reload();
      });
      document.getElementById("deleteExam").addEventListener("click", async () => {
        if (!(await window.PS.confirm({ title: "Delete this exam?", body: "Your decks and progress stay; only the exam and its plan are removed.", confirmText: "Delete", danger: true }))) return;
        try {
          await window.PS.api.post("api/exams.php", { action: "delete", id: exam.id });
          location.href = "dashboard.php";
        } catch (err) {
          window.PS.toast(err.message, "error");
        }
      });
    });
  </script>
<?php endif; ?>
</div>
<?php
$hide_footer  = true;
$page_scripts = ['assets/js/exams.js'];
require __DIR__ . '/includes/footer.php';
