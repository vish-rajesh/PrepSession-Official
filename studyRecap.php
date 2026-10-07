<?php
/**
 * Session recap. ?id=N for a logged session; ?local=1 for a guest session
 * (summary kept in localStorage by session.js).
 */
require_once __DIR__ . '/includes/config.php';
require_once __DIR__ . '/includes/gemini.php';

$user = current_user();
$session = null;
$streak = null;
$dueSoon = 0;

if ($user && !empty($_GET['id'])) {
    $stmt = db()->prepare('SELECT s.*, d.title AS deck_title, d.color AS deck_color, d.summary AS deck_summary, e.title AS exam_title
                             FROM study_sessions s
                             LEFT JOIN decks d ON d.id = s.deck_id
                             LEFT JOIN exams e ON e.id = s.exam_id
                            WHERE s.id = ? AND s.user_id = ?');
    $stmt->execute([(int) $_GET['id'], (int) $user['id']]);
    $session = $stmt->fetch() ?: null;
    if ($session) {
        $settings = get_user_settings((int) $user['id']);
        $streak = user_stats((int) $user['id'], $settings['timezone'] ?: 'UTC', 30)['streak'];
        $q = db()->prepare("SELECT COUNT(*) FROM cards WHERE user_id = ? AND kind = 'flash' AND due_at IS NOT NULL AND due_at <= ?"
            . ($session['deck_id'] ? ' AND deck_id = ?' : ''));
        $params = [(int) $user['id'], gmdate('Y-m-d H:i:s', time() + 86400)];
        if ($session['deck_id']) $params[] = (int) $session['deck_id'];
        $q->execute($params);
        $dueSoon = (int) $q->fetchColumn();
    }
}
$isLocal = !$session && !empty($_GET['local']);
if (!$session && !$isLocal) {
    redirect($user ? 'dashboard.php' : 'study.php');
}

$methods = study_methods();
$page_title = 'Session complete · PrepSession';
$body_class = 'app';
$active     = 'study';
$extra_css  = ['assets/css/pages.css'];
require __DIR__ . '/includes/header.php';

if ($session) {
    $stats    = json_decode($session['stats_json'], true) ?: [];
    $answered = (int) $session['correct'] + (int) $session['incorrect'];
    $accuracy = $answered ? (int) round($session['correct'] / $answered * 100) : null;
    $minutes  = (int) round($session['active_sec'] / 60);
    $completed = $session['status'] === 'completed';
    $methodSec = $stats['methods'] ?? [];
    arsort($methodSec);
    $totalMethodSec = max(1, array_sum($methodSec));
    $created = $stats['created'] ?? [];
    $createdTotal = (int) ($created['flash'] ?? 0) + (int) ($created['quiz'] ?? 0) + (int) ($created['cloze'] ?? 0);
    $headline = $completed ? ($minutes >= 45 ? 'Deep work, done.' : 'Session complete') : 'Good effort';
    $isReview = $session['mode'] === 'review';
    // Confidence calibration: how often each confidence level was actually right.
    $calibration = array_filter($stats['calibration'] ?? [], fn($c) => is_array($c) && (int) ($c['n'] ?? 0) > 0);
    $sure = $calibration['sure'] ?? null;
    $calibrationNote = null;
    if ($sure && (int) $sure['n'] >= 3) {
        $p = $sure['c'] / $sure['n'];
        $calibrationNote = $p >= 0.85 ? 'Your confidence matched your results: when you felt sure, you were almost always right.'
            : ($p >= 0.6 ? 'A little overconfident: some answers you felt sure about were wrong. Those are worth a second look.'
            : 'Overconfident: many answers you were sure about were wrong. Feeling familiar isn\'t the same as knowing; those cards come back sooner now.');
    }
    $pretest = $stats['pretest'] ?? null;
    $exit = is_array($stats['exit'] ?? null) ? $stats['exit'] : null;
    $parked = array_values(array_filter(is_array($stats['parked'] ?? null) ? $stats['parked'] : [], 'is_string'));
    $mock = is_array($stats['mock'] ?? null) ? $stats['mock'] : null;
    // One line per research-based tool used this session.
    $toolLines = [];
    $num = fn($a, $k) => (int) ($a[$k] ?? 0);
    if (is_array($w = $stats['warmup'] ?? null) && $num($w, 'total')) {
        $toolLines[] = ['sunny-outline', 'Warm-up', "brought back {$num($w, 'hit')} of {$num($w, 'total')} key ideas from before"];
    }
    if (is_array($t = $stats['typed'] ?? null) && $num($t, 'keys')) {
        $toolLines[] = ['create-outline', 'Typed answers', round($num($t, 'hits') / max(1, $num($t, 'keys')) * 100) . '% of key words recalled across ' . plural($num($t, 'n'), 'card')];
    }
    if (is_array($x = $stats['elaborate'] ?? null) && $num($x, 'n')) {
        $toolLines[] = ['bulb-outline', 'Why & How', plural($num($x, 'n'), 'idea') . " explained · {$num($x, 'solid')} solid, {$num($x, 'partial')} partly, {$num($x, 'off')} to revisit"];
    }
    if (is_array($x = $stats['contrast'] ?? null) && $num($x, 'n')) {
        $toolLines[] = ['git-compare-outline', 'Tell Them Apart', "{$num($x, 'c')} of {$num($x, 'n')} sorted correctly"];
    }
    if (is_array($x = $stats['spoterror'] ?? null) && $num($x, 'total')) {
        $toolLines[] = ['search-outline', 'Spot the Error', "found {$num($x, 'found')} of {$num($x, 'total')} errors" . ($num($x, 'false') ? " · {$num($x, 'false')} false alarm" . ($num($x, 'false') === 1 ? '' : 's') : '')];
    }
    if (is_array($x = $stats['sketch'] ?? null) && $num($x, 'n')) {
        $toolLines[] = ['brush-outline', 'Sketch It', plural($num($x, 'n'), 'sketch', 'sketches') . ($num($x, 'total') ? " · included {$num($x, 'checked')} of {$num($x, 'total')} key terms" : '') . (isset($x['score']) && $x['score'] !== null ? ' · AI score ' . (int) $x['score'] : '')];
    }
    if (is_array($x = $stats['worked'] ?? null) && $num($x, 'sets')) {
        $toolLines[] = ['footsteps-outline', 'Worked Examples', plural($num($x, 'sets'), 'problem set') . " · solved {$num($x, 'solved')} of {$num($x, 'tried')} on your own"];
    }
    $mockWhy = ['unknown' => "Didn't know it", 'confused' => 'Mixed it up', 'misread' => 'Misread the question', 'careless' => 'Careless slip'];
    $hypercorrect = (int) ($stats['hypercorrect'] ?? 0);
    $deckIds = json_decode($session['deck_ids'] ?? '[]', true) ?: [];
    // Key takeaways are shown only now, after retrieval, as feedback (rereading during study is low-utility).
    $takeaways = [];
    if ($deckIds) {
        $in = implode(',', array_fill(0, count($deckIds), '?'));
        $tk = db()->prepare("SELECT title, summary FROM decks WHERE user_id = ? AND id IN ($in) AND summary != ''");
        $tk->execute([(int) $user['id'], ...array_map('intval', $deckIds)]);
        $takeaways = $tk->fetchAll();
    } elseif (!empty($session['deck_summary'])) {
        $takeaways = [['title' => $session['deck_title'], 'summary' => $session['deck_summary']]];
    }
}
?>
<div class="container narrow page recap-page">
<?php if ($session): ?>
  <section class="panel recap-hero">
    <div class="recap-badge<?= $completed ? '' : ' partial' ?>"><ion-icon name="<?= $completed ? 'trophy' : 'flag' ?>"></ion-icon></div>
    <h1><?= e($headline) ?></h1>
    <p class="soft">
      <?= $isReview ? 'Spaced review' : e($session['deck_title'] ?? 'Quick session') ?>
      · <?= fmt_minutes(max(1, $minutes)) ?> of focused study<?= $completed ? '' : ' (ended early)' ?>
      <?php if ($streak > 1): ?> · <span class="streak-inline"><ion-icon name="flame"></ion-icon> <?= $streak ?>-day streak</span><?php endif; ?>
    </p>

    <div class="recap-stats">
      <div class="stat"><span class="stat-label"><ion-icon name="time-outline"></ion-icon> Focus time</span><span class="stat-value"><?= fmt_minutes(max(1, $minutes)) ?></span><span class="stat-sub"><?= (int) $session['planned_min'] ? 'planned ' . fmt_minutes((int) $session['planned_min']) : 'open-ended' ?></span></div>
      <div class="stat"><span class="stat-label"><ion-icon name="albums-outline"></ion-icon> Cards reviewed</span><span class="stat-value"><?= (int) $session['cards_reviewed'] ?></span><span class="stat-sub"><?= (int) ($stats['again'] ?? 0) ?> marked "again"</span></div>
      <div class="stat"><span class="stat-label"><ion-icon name="checkmark-done-outline"></ion-icon> Accuracy</span><span class="stat-value"><?= $accuracy !== null ? $accuracy . '%' : 'None' ?></span><span class="stat-sub"><?= $answered ? $session['correct'] . ' / ' . $answered . ' answers' : 'no graded answers' ?></span></div>
      <div class="stat"><span class="stat-label"><ion-icon name="list-outline"></ion-icon> Tasks</span><span class="stat-value"><?= (int) $session['tasks_done'] ?>/<?= max(1, (int) $session['tasks_total']) ?></span><span class="stat-sub"><?= $createdTotal ? $createdTotal . ' items created' : 'completed' ?></span></div>
    </div>
  </section>

  <?php if (trim((string) $session['goal']) !== ''): ?>
  <section class="panel pad mt-4 goal-check">
    <div class="row between">
      <div class="grow">
        <span class="eyebrow"><ion-icon name="flag-outline"></ion-icon> Your goal</span>
        <p class="goal-text"><?= e($session['goal']) ?></p>
      </div>
      <div class="field">
        <span class="label">Did you get there?</span>
        <div class="seg" id="goalMet" role="radiogroup" aria-label="Goal met">
          <?php foreach (['yes' => 'Yes', 'partly' => 'Partly', 'no' => 'Not yet'] as $v => $l): ?>
            <button type="button" data-v="<?= $v ?>" class="<?= ($session['goal_met'] ?? '') === $v ? 'on' : '' ?>"><?= $l ?></button>
          <?php endforeach; ?>
        </div>
      </div>
    </div>
  </section>
  <?php endif; ?>

  <?php if (ai_configured() && ($answered || (int) $session['cards_reviewed'])): ?>
  <section class="panel pad mt-4 debrief" data-debrief="<?= (int) $session['id'] ?>" data-deck="<?= (int) $session['deck_id'] ?>">
    <div class="row between">
      <div class="grow">
        <span class="eyebrow"><ion-icon name="sparkles-outline"></ion-icon> Coach's debrief</span>
        <p class="soft small">An honest read of this session from what you actually got right and wrong, and what to do about it next time.</p>
      </div>
      <button type="button" class="ui-btn ai" data-debrief-go><ion-icon name="sparkles"></ion-icon> Get my debrief</button>
    </div>
    <div class="debrief-out" aria-live="polite"></div>
  </section>
  <?php endif; ?>

  <?php if ($calibration || ($pretest && (int) $pretest['n'] > 0) || $hypercorrect): ?>
  <section class="panel mt-4">
    <div class="panel-head"><h2><ion-icon name="speedometer-outline"></ion-icon> How well you know what you know</h2></div>
    <div class="panel-body stack">
      <?php if ($calibration): ?>
      <div class="calib-bars">
        <?php foreach (['guess' => 'Guessing', 'unsure' => 'Unsure', 'sure' => 'Sure'] as $k => $label): if (empty($calibration[$k])) continue; $c = $calibration[$k]; $pct = (int) round($c['c'] / max(1, $c['n']) * 100); ?>
          <div class="calib-row">
            <span class="calib-label"><?= $label ?></span>
            <div class="bar"><span style="width:<?= $pct ?>%"></span></div>
            <span class="small"><strong><?= $pct ?>%</strong> right <span class="muted">(<?= (int) $c['c'] ?>/<?= (int) $c['n'] ?>)</span></span>
          </div>
        <?php endforeach; ?>
      </div>
      <?php if ($calibrationNote): ?><p class="small soft"><?= e($calibrationNote) ?></p><?php endif; ?>
      <?php endif; ?>
      <?php if ($hypercorrect): ?>
        <p class="small"><ion-icon name="flash"></ion-icon> <strong><?= $hypercorrect ?> confident mistake<?= $hypercorrect === 1 ? '' : 's' ?></strong> corrected. Confident errors are the easiest to fix once you've seen the right answer, and they'll come back soon to make sure.</p>
      <?php endif; ?>
      <?php if ($pretest && (int) $pretest['n'] > 0): ?>
        <p class="small"><ion-icon name="help-buoy-outline"></ion-icon> Warm-up pre-test: <?= (int) $pretest['c'] ?> of <?= (int) $pretest['n'] ?> guessed right before studying. Guessing first helps the answers stick.</p>
      <?php endif; ?>
    </div>
  </section>
  <?php endif; ?>

  <?php if ($mock): ?>
  <section class="panel pad mt-4 recap-mock">
    <div class="row between">
      <div>
        <span class="eyebrow"><ion-icon name="school-outline"></ion-icon> Mock exam</span>
        <p class="mock-score"><strong><?= (int) ($mock['pct'] ?? 0) ?>%</strong> <span class="soft"><?= (int) ($mock['correct'] ?? 0) ?> of <?= (int) ($mock['n'] ?? 0) ?> correct<?= !empty($mock['sec']) ? ' in ' . fmt_minutes(max(1, (int) round($mock['sec'] / 60))) : '' ?></span></p>
      </div>
      
    </div>
    <?php $errs = array_filter(is_array($mock['errors'] ?? null) ? $mock['errors'] : [], fn($v) => (int) $v > 0); if ($errs): arsort($errs); ?>
      <div class="calib-bars mt-3">
        <?php $maxErr = max($errs); foreach ($errs as $k => $v): if (!isset($mockWhy[$k])) continue; ?>
          <div class="calib-row"><span class="calib-label"><?= e($mockWhy[$k]) ?></span><div class="bar"><span style="width:<?= (int) round($v / $maxErr * 100) ?>%"></span></div><span class="small"><strong><?= (int) $v ?></strong></span></div>
        <?php endforeach; ?>
      </div>
      <p class="small soft mt-2"><?php $top = array_key_first($errs); echo e([
        'unknown'  => 'Mostly things you didn\'t know yet: more spaced recall on those cards is the fix, and they\'re now due sooner.',
        'confused' => 'Mostly mix-ups between similar ideas: a Tell Them Apart session targets exactly that.',
        'misread'  => 'Mostly misreading: slow down on the question stem and underline what it actually asks.',
        'careless' => 'Mostly careless slips: leave a few minutes at the end of the real exam to check.',
      ][$top] ?? ''); ?></p>
    <?php endif; ?>
  </section>
  <?php endif; ?>

  <?php if ($exit || $parked || $toolLines): ?>
  <div class="grid cols-2 mt-4">
    <?php if ($exit): ?>
    <section class="panel">
      <div class="panel-head"><h2><ion-icon name="flag-outline"></ion-icon> Your wrap-up</h2></div>
      <div class="panel-body stack">
        <?php if (!empty($exit['learned']) && is_array($exit['learned'])): ?>
          <ul class="bullets"><?php foreach ($exit['learned'] as $l): if (!is_string($l)) continue; ?><li><?= e($l) ?></li><?php endforeach; ?></ul>
        <?php endif; ?>
        <?php if (!empty($exit['total'])): ?><p class="small soft">You named <?= (int) ($exit['hit'] ?? 0) ?> of the deck's <?= (int) $exit['total'] ?> key terms from memory.</p><?php endif; ?>
        <?php if (trim((string) ($exit['fuzzy'] ?? '')) !== ''): ?>
          <div class="callout"><ion-icon name="help-circle-outline"></ion-icon><div><strong>Still fuzzy:</strong> <?= e($exit['fuzzy']) ?>
            <div class="small soft">This will be suggested as the goal for your next session on this deck.</div></div></div>
        <?php endif; ?>
      </div>
    </section>
    <?php endif; ?>
    <?php if ($toolLines || $parked): ?>
    <section class="panel">
      <div class="panel-head"><h2><ion-icon name="construct-outline"></ion-icon> <?= $toolLines ? 'What you practised' : 'Parked thoughts' ?></h2></div>
      <div class="panel-body stack">
        <?php foreach ($toolLines as [$ic, $label, $text]): ?>
          <div class="tool-line"><span class="list-icon"><ion-icon name="<?= e($ic) ?>"></ion-icon></span><div><strong><?= e($label) ?></strong><div class="small soft"><?= e($text) ?></div></div></div>
        <?php endforeach; ?>
        <?php if ($parked): ?>
          <?php if ($toolLines): ?><h3 class="small mt-2" style="margin-bottom:0"><ion-icon name="file-tray-outline"></ion-icon> Parked thoughts</h3><?php endif; ?>
          <p class="small soft">Things you set aside to stay focused. Deal with them now, or plan when you will.</p>
          <?php foreach ($parked as $pt): ?><label class="pick-row"><input type="checkbox"><span><?= e($pt) ?></span></label><?php endforeach; ?>
        <?php endif; ?>
      </div>
    </section>
    <?php endif; ?>
  </div>
  <?php endif; ?>

  <div class="grid cols-2 mt-4">
    <section class="panel">
      <div class="panel-head"><h2><ion-icon name="pie-chart-outline"></ion-icon> Where your time went</h2></div>
      <div class="panel-body method-breakdown">
        <?php if (!$methodSec): ?>
          <p class="muted small">No per-method timing for this session.</p>
        <?php endif; ?>
        <?php foreach ($methodSec as $key => $sec): if (!isset($methods[$key])) continue; $pct = (int) round($sec / $totalMethodSec * 100); ?>
          <div class="method-line">
            <span class="list-icon"><ion-icon name="<?= e($methods[$key][2]) ?>"></ion-icon></span>
            <div>
              <div class="row between small"><strong><?= e($methods[$key][0]) ?></strong><span class="muted"><?= fmt_minutes(max(1, (int) round($sec / 60))) ?></span></div>
              <div class="bar thin mt-1"><span style="width:<?= $pct ?>%"></span></div>
            </div>
            <span class="muted tiny"><?= $pct ?>%</span>
          </div>
        <?php endforeach; ?>
        <?php if (!empty($stats['recall'])): ?>
          <p class="small mt-2"><ion-icon name="flash-outline"></ion-icon> Speed Notes recall score: <strong><?= e(implode('% → ', array_map('intval', $stats['recall']))) ?>%</strong></p>
        <?php endif; ?>
        <?php if (!empty($stats['feynman'])): ?>
          <p class="small"><ion-icon name="chatbubbles-outline"></ion-icon> Feynman explanation score: <strong><?= e(implode(' → ', array_map('intval', $stats['feynman']))) ?></strong></p>
        <?php endif; ?>
        <?php if ((int) ($stats['distractions'] ?? 0) > 0): ?>
          <p class="small muted"><ion-icon name="eye-off-outline"></ion-icon> You left the tab <?= (int) $stats['distractions'] ?> time<?= (int) $stats['distractions'] === 1 ? '' : 's' ?>. Try focus mode (F) next time.</p>
        <?php endif; ?>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2><ion-icon name="journal-outline"></ion-icon> Reflect</h2><span class="save-state" id="reflectState"></span></div>
      <div class="panel-body stack">
        <div class="field">
          <span class="label">How focused were you?</span>
          <div class="stars" id="stars" role="radiogroup" aria-label="Focus rating">
            <?php for ($i = 1; $i <= 5; $i++): ?>
              <button type="button" role="radio" aria-label="<?= $i ?> star<?= $i > 1 ? 's' : '' ?>" data-v="<?= $i ?>" class="<?= ((int) $session['focus_rating']) >= $i ? 'on' : '' ?>" aria-checked="<?= ((int) $session['focus_rating']) === $i ? 'true' : 'false' ?>">★</button>
            <?php endfor; ?>
          </div>
        </div>
        <div class="field">
          <label for="reflection">What clicked, and what will you review next time?</label>
          <textarea id="reflection" class="textarea" rows="3" maxlength="2000" placeholder="e.g. Finally get the Calvin cycle. Still mixing up Krebs inputs."><?= e($session['reflection']) ?></textarea>
        </div>
        <div class="field">
          <label for="sessionName">Session name <span class="muted">(optional)</span></label>
          <input id="sessionName" class="input" maxlength="120" value="<?= e($session['name']) ?>" placeholder="e.g. Midterm prep, day 3" />
        </div>
      </div>
    </section>
  </div>

  <?php if ($takeaways): ?>
  <section class="panel pad mt-4">
    <h2 class="section-title"><ion-icon name="bulb-outline"></ion-icon> Check yourself against the key takeaways</h2>
    <p class="hint" style="margin-bottom:10px">Now that you've practised recalling, compare. Anything here that didn't come to mind during the session is worth adding as a card.</p>
    <?php foreach ($takeaways as $t): ?>
      <?php if (count($takeaways) > 1): ?><p class="small"><strong><?= e($t['title']) ?></strong></p><?php endif; ?>
      <ul class="bullets soft">
        <?php foreach (preg_split('/\n+/', trim($t['summary'])) as $line): $line = trim(preg_replace('/^[-*•]\s*/', '', $line)); if ($line === '') continue; ?>
          <li><?= e($line) ?></li>
        <?php endforeach; ?>
      </ul>
    <?php endforeach; ?>
  </section>
  <?php endif; ?>

  <section class="panel pad mt-4 row between">
    <div>
      <strong><?= $dueSoon ? $dueSoon . ' card' . ($dueSoon === 1 ? '' : 's') . ' due in the next 24 hours' : 'Nothing due in the next 24 hours' ?></strong>
      <p class="soft small"><?= $dueSoon ? 'A short review tomorrow locks in what you learned today.' : 'Your next reviews are scheduled further out. Come back for a new session anytime.' ?></p>
    </div>
    <div class="row">
      <?php if (!empty($session['exam_id']) && !empty($session['exam_title'])): ?>
        <a class="ui-btn" href="exam.php?id=<?= (int) $session['exam_id'] ?>"><ion-icon name="school-outline"></ion-icon> <?= e($session['exam_title']) ?> plan</a>
      <?php endif; ?>
      <?php if ($session['deck_id']): ?>
        <a class="ui-btn" href="deck.php?id=<?= (int) $session['deck_id'] ?>"><ion-icon name="layers-outline"></ion-icon> Open deck</a>
        <a class="ui-btn" href="prepSession.php?deck=<?= (int) $session['deck_id'] ?>"><ion-icon name="refresh"></ion-icon> Study again</a>
      <?php endif; ?>
      <a class="ui-btn primary" href="dashboard.php"><ion-icon name="grid-outline"></ion-icon> Dashboard</a>
    </div>
  </section>

  <script>
    (function () {
      const { api } = window.PS;
      const id = <?= (int) $session['id'] ?>;
      const state = document.getElementById("reflectState");
      let rating = <?= $session['focus_rating'] !== null ? (int) $session['focus_rating'] : 'null' ?>;
      let goalMet = <?= json_encode($session['goal_met'] ?? null) ?>;
      const save = window.PS.debounce(async () => {
        state.textContent = "Saving…";
        state.className = "save-state saving";
        try {
          await api.post("api/sessions.php", { action: "reflect", id, focus_rating: rating, goal_met: goalMet, reflection: document.getElementById("reflection").value, name: document.getElementById("sessionName").value });
          state.textContent = "Saved";
          state.className = "save-state saved";
        } catch (err) {
          state.textContent = "Not saved";
          state.className = "save-state error";
        }
      }, 600);
      document.querySelectorAll("#stars button").forEach((b) => b.addEventListener("click", () => {
        rating = Number(b.dataset.v);
        document.querySelectorAll("#stars button").forEach((x) => {
          x.classList.toggle("on", Number(x.dataset.v) <= rating);
          x.setAttribute("aria-checked", String(Number(x.dataset.v) === rating));
        });
        save();
      }));
      ["reflection", "sessionName"].forEach((idx) => document.getElementById(idx).addEventListener("input", save));
      document.querySelectorAll("#goalMet button").forEach((b) => b.addEventListener("click", () => {
        goalMet = b.dataset.v;
        document.querySelectorAll("#goalMet button").forEach((x) => x.classList.toggle("on", x === b));
        save();
      }));
      <?php if (!empty($_GET['fresh']) && $completed): ?>
      // A small celebration for finishing.
      const colors = ["#c9bc8a", "#b5643a", "#f2df6b", "#2f6559", "#12302b", "#59e3a0"];
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const box = document.createElement("div");
        box.className = "confetti";
        for (let i = 0; i < 90; i++) {
          const p = document.createElement("i");
          p.style.left = Math.random() * 100 + "vw";
          p.style.background = colors[i % colors.length];
          p.style.animationDuration = 2.2 + Math.random() * 2 + "s";
          p.style.animationDelay = Math.random() * 0.6 + "s";
          p.style.transform = `rotate(${Math.random() * 360}deg)`;
          box.appendChild(p);
        }
        document.body.appendChild(box);
        setTimeout(() => box.remove(), 5200);
      }
      history.replaceState(null, "", "studyRecap.php?id=" + id);
      <?php endif; ?>
    })();
  </script>

<?php else: ?>
  <!-- Guest recap, rendered from localStorage -->
  <section class="panel recap-hero" id="localRecap">
    <div class="recap-badge"><ion-icon name="trophy"></ion-icon></div>
    <h1>Session complete</h1>
    <p class="soft" id="localSub">Nice work.</p>
    <div class="recap-stats" id="localStats"></div>
  </section>
  <section class="panel pad mt-4 stack">
    <h2 class="section-title"><ion-icon name="cloud-upload-outline"></ion-icon> Keep your progress</h2>
    <p class="soft">Create a free account to save sessions, track streaks, use AI to turn your notes into decks, and get spaced-repetition reminders.
      <span id="guestDraftNote" class="hidden">The cards you made this session are saved on this device and will be waiting after you sign up.</span></p>
    <div class="row">
      <button class="ui-btn primary" type="button" data-open-signup><ion-icon name="person-add-outline"></ion-icon> Create free account</button>
      <button class="ui-btn" type="button" data-open-login>Log in</button>
      <a class="ui-btn ghost" href="prepSession.php">Study again</a>
    </div>
  </section>
  <script>
    (function () {
      const { store, el, icon, fmtMin } = window.PS;
      const s = store.get("ps_last_local_session");
      if (!s) return;
      const answered = (s.correct || 0) + (s.incorrect || 0);
      document.getElementById("localSub").textContent = `${s.deckTitle || "Quick session"} · ${fmtMin(Math.max(1, s.active_sec / 60))} of focused study`;
      const tiles = [
        ["time-outline", "Focus time", fmtMin(Math.max(1, s.active_sec / 60))],
        ["albums-outline", "Cards reviewed", String(s.cards_reviewed || 0)],
        ["checkmark-done-outline", "Accuracy", answered ? Math.round((s.correct / answered) * 100) + "%" : "None"],
        ["list-outline", "Tasks", `${s.tasks_done || 0}/${s.tasks_total || 0}`],
      ];
      const box = document.getElementById("localStats");
      tiles.forEach(([ic, l, v]) => box.appendChild(el("div", { class: "stat" }, el("span", { class: "stat-label" }, icon(ic), l), el("span", { class: "stat-value" }, v))));
      if (store.get("ps_ai_draft_0")) document.getElementById("guestDraftNote").classList.remove("hidden");
    })();
  </script>
<?php endif; ?>
</div>
<script>
  // Coach's debrief (Gemini): built server-side from this session's reviews and stats.
  (function () {
    const box = document.querySelector("[data-debrief]");
    if (!box) return;
    const { el, icon } = PS;
    const out = box.querySelector(".debrief-out");
    const go = box.querySelector("[data-debrief-go]");
    const METHOD = { flashcards: "Flashcards", quiz: "Self-Quizzing", blurt: "Speed Notes", feynman: "Feynman Technique", cloze: "Fill in the Blanks", mindmap: "Mind Mapping", elaborate: "Why & How", contrast: "Tell Them Apart", spot_error: "Spot the Error", sketch: "Sketch It", worked: "Worked Examples" };
    go.addEventListener("click", async () => {
      go.classList.add("is-loading");
      try {
        const r = (await PS.api.post("api/ai.php", { action: "debrief", session_id: Number(box.dataset.debrief) })).result;
        go.remove();
        const deck = Number(box.dataset.deck);
        const speech = [r.headline, ...r.focus_areas.map((f) => `${f.topic}: ${f.action}`), r.next_session].filter(Boolean).join(". ");
        PS.fill(out,
          el("div", { class: "row between mt-3" }, el("p", { class: "debrief-headline grow" }, r.headline), PS.readButton(() => speech, { label: "Read the debrief aloud" })),
          r.strengths.length ? el("div", { class: "mt-2" }, el("h4", { class: "ok-text" }, icon("checkmark-circle"), " What went well"), el("ul", { class: "bullets small" }, r.strengths.map((x) => el("li", null, x)))) : null,
          r.focus_areas.length ? el("div", { class: "mt-3 stack" }, el("h4", null, icon("locate-outline"), " Focus next"),
            r.focus_areas.map((f, i) => el("div", { class: "debrief-focus" },
              el("span", { class: "debrief-n" }, String(i + 1)),
              el("div", { class: "grow" }, el("strong", null, f.topic), el("p", { class: "soft small" }, f.why), el("p", { class: "small" }, el("span", { class: "badge info" }, METHOD[f.method] || f.method), " ", f.action))))) : null,
          r.next_session ? el("div", { class: "callout mt-3" }, icon("calendar-outline"), el("div", { class: "grow" }, el("strong", null, "Next session: "), r.next_session),
            deck ? el("a", { class: "ui-btn sm", href: "prepSession.php?deck=" + deck }, "Set it up") : null) : null);
      } catch (err) {
        go.classList.remove("is-loading");
        PS.fill(out, el("div", { class: "callout bad mt-3" }, icon("alert-circle-outline"), el("div", null, err.message)));
      }
    });
  })();
</script>
<?php
$hide_footer = true;
require __DIR__ . '/includes/footer.php';
