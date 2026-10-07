<?php
/**
 * Study session: setup (deck → methods → time) and the guided session runner.
 *
 *   prepSession.php                 set up a session
 *   prepSession.php?deck=ID         …with a deck preselected
 *   prepSession.php?minutes=25      …with a duration preselected
 *   prepSession.php?review=1[&deck=ID]  straight into spaced review of due cards
 *   prepSession.php?exam=ID         today's session from an exam plan (type + decks preselected)
 *   prepSession.php?shared=TOKEN    a guest studies a shared deck straight away (nothing saved)
 *
 * Guests can run a quick session (nothing is saved server-side; whatever they
 * create is kept as a local draft they can save after signing up).
 */
require_once __DIR__ . '/includes/config.php';
require_once __DIR__ . '/includes/gemini.php';
require_once __DIR__ . '/includes/science.php';

$user   = current_user();
$userId = $user ? (int) $user['id'] : 0;

$review = !empty($_GET['review']);
if ($review && !$user) {
    redirect('home.php?auth=login&next=' . rawurlencode('prepSession.php?review=1'));
}

// A shared deck: guests can try it right away (nothing is saved); logged-in people add it first.
$shared = null;
if (!empty($_GET['shared'])) {
    if ($user) redirect('shared.php?t=' . rawurlencode((string) $_GET['shared']));
    $shared = shared_deck_for_study((string) $_GET['shared']);
}

$deckId = (int) ($_GET['deck'] ?? 0);
$deck   = ($user && $deckId) ? deck_full($userId, $deckId) : null;

// Exam-plan session: preselects the exam's decks and today's planned methods.
$exam = null;
if ($user && !empty($_GET['exam']) && ($row = exam_find($userId, (int) $_GET['exam']))) {
    $exam = exam_public($userId, $row, user_tz($userId));
}

// Research notes for the "Why this works" buttons (only what the session needs).
$science = ['principles' => [], 'methods' => science_for_methods()];
foreach (science_principles() as $key => $p) {
    $science['principles'][$key] = ['title' => $p['title'], 'icon' => $p['icon'], 'summary' => $p['summary'], 'numbers' => $p['numbers'],
        'sources' => array_slice(array_values(array_filter($p['sources'] ?? [], fn($s) => is_array($s) && str_starts_with((string) ($s[1] ?? ''), 'https://'))), 0, 3)];
}

// Each deck's last exit ticket "still fuzzy" point, offered as the next session's goal.
$lastFuzzy = [];
if ($user) {
    $stmt = db()->prepare("SELECT deck_id, deck_ids, stats_json, completed_at FROM study_sessions
                            WHERE user_id = ? AND status != 'active' AND stats_json LIKE '%\"fuzzy\"%' ORDER BY completed_at DESC LIMIT 40");
    $stmt->execute([$userId]);
    foreach ($stmt->fetchAll() as $row) {
        $fuzzy = clean_text((json_decode($row['stats_json'], true) ?: [])['exit']['fuzzy'] ?? '', 280);
        if ($fuzzy === '') continue;
        $ids = array_map('intval', json_decode($row['deck_ids'] ?? '[]', true) ?: []);
        if ($row['deck_id']) $ids[] = (int) $row['deck_id'];
        foreach (array_unique($ids) as $id) {
            $lastFuzzy[$id] ??= ['fuzzy' => $fuzzy, 'at' => $row['completed_at']];
        }
    }
}

$ctx = [
    'loggedIn'     => (bool) $user,
    'decks'        => $user ? deck_summaries($userId) : ($shared ? [$shared[1]] : []),
    'deck'         => $deck,
    'shared'       => $shared ? $shared[0] : null,
    'review'       => $review,
    'minutes'      => isset($_GET['minutes']) ? max(5, min(240, (int) $_GET['minutes'])) : null,
    'prefs'        => $user ? public_settings(get_user_settings($userId)) : [
        'session_minutes' => 25, 'break_min' => 5, 'daily_goal_min' => 30, 'methods' => ['flashcards', 'quiz'],
        'interleave' => true, 'sound' => true, 'new_cards_per_day' => 20, 'theme' => 'light',
        'desired_retention' => 0.9, 'focus_block_min' => 25, 'confidence_check' => true,
    ],
    'aiConfigured' => ai_allowed_for($user),   // sessions use the no-AI versions until the email is verified
    'exam'         => $exam,
    'science'      => $science,
    'lastFuzzy'    => (object) $lastFuzzy,
];

$page_title = ($review ? 'Review' : 'Study session') . ' · PrepSession';
$body_class = 'app session-page';
$active     = 'study';
$extra_css  = ['assets/css/pages.css', 'assets/css/mindmap.css', 'assets/css/session.css'];
require __DIR__ . '/includes/header.php';
?>
<div id="sessionApp" class="session-app">
  <div class="container page"><div class="skeleton" style="height:320px"></div></div>
</div>
<noscript><div class="container page"><div class="callout warn">PrepSession's study sessions need JavaScript enabled.</div></div></noscript>
<script>window.SESSION_CTX = <?= json_encode($ctx, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP) ?>;</script>
<?php
$hide_footer  = true;
$page_scripts = ['assets/js/mindmap.js', 'assets/js/draw.js', 'assets/js/tutor.js', 'assets/js/session-methods.js', 'assets/js/session-tools.js', 'assets/js/session.js'];
require __DIR__ . '/includes/footer.php';
