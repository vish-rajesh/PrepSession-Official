<?php
/**
 * Cards API (flashcards + quiz questions) and spaced-repetition reviews.
 *   GET  ?action=queue[&deck_id=]        due cards + today's new cards, for review mode
 *   POST {action: add | update | delete | review | reset_deck}
 */
require_once __DIR__ . '/../includes/config.php';

$user   = require_login_api();
$userId = (int) $user['id'];

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    if (($_GET['action'] ?? '') === 'queue') {
        json_response(['ok' => true] + review_queue($userId, (int) ($_GET['deck_id'] ?? 0)));
    }
    json_error('Unknown action.');
}

$body   = require_post_csrf();
$action = (string) ($body['action'] ?? '');

switch ($action) {
    case 'add':
        $deck = deck_or_404($userId, (int) ($body['deck_id'] ?? 0));
        $kind = ($body['kind'] ?? 'flash') === 'quiz' ? 'quiz' : 'flash';
        $items = $kind === 'quiz' ? normalize_quiz_items($body['items'] ?? []) : normalize_flash_items($body['items'] ?? []);
        if (!$items) json_error('Each card needs both a front and a back.', 422);
        $ids = cards_insert($userId, (int) $deck['id'], $kind, $items);
        deck_touch((int) $deck['id']);
        json_response(['ok' => true, 'cards' => cards_by_ids($userId, $ids)]);

    case 'update':
        $card = card_find($userId, (int) ($body['id'] ?? 0));
        if (!$card) json_error("We couldn't find that card. It may have been deleted.", 404);
        $items = $card['kind'] === 'quiz'
            ? normalize_quiz_items([$body + ['choices' => json_decode($card['choices_json'], true)]])
            : normalize_flash_items([$body]);
        if (!$items) json_error('Each card needs both a front and a back.', 422);
        $it = $items[0];
        db()->prepare('UPDATE cards SET front = ?, back = ?, extra = ?, choices_json = ?, hints = NULL, updated_at = ? WHERE id = ? AND user_id = ?')
            ->execute([$it['front'], $it['back'], $it['extra'], json_encode($it['choices'] ?? [], JSON_UNESCAPED_UNICODE), now_utc(), $card['id'], $userId]);
        deck_touch((int) $card['deck_id']);
        json_response(['ok' => true, 'card' => cards_by_ids($userId, [(int) $card['id']])[0]]);

    case 'delete':
        $ids = array_map('intval', is_array($body['ids'] ?? null) ? $body['ids'] : [$body['id'] ?? 0]);
        $ids = array_slice(array_filter($ids), 0, 500);
        if ($ids) {
            $in = implode(',', array_fill(0, count($ids), '?'));
            db()->prepare("DELETE FROM cards WHERE user_id = ? AND id IN ($in)")->execute([$userId, ...$ids]);
        }
        json_response(['ok' => true]);

    case 'review':
        $card = card_find($userId, (int) ($body['id'] ?? 0));
        if (!$card) json_error("We couldn't find that card. It may have been deleted.", 404);
        $confidence = in_array($body['confidence'] ?? null, ['guess', 'unsure', 'sure'], true) ? $body['confidence'] : null;
        $rating = (int) ($body['rating'] ?? 0);
        if (isset($body['correct'])) {
            $rating = srs_rating_from_quiz(!empty($body['correct']), $confidence);
        }
        if ($rating < 1 || $rating > 4) json_error('Pick a rating from 1 to 4.');

        $settings = get_user_settings($userId);
        $now = time();
        $result = srs_apply($card, $rating, (float) $settings['desired_retention'], $now);
        $cols = $result['columns'];

        // Bring the next review forward if it would land after an exam covering this deck.
        $examNote = null;
        if ((int) $cols['state'] === Fsrs::STATE_REVIEW) {
            [$capped, $examNote] = exam_cap_due($userId, (int) $card['deck_id'], (int) srs_ts($cols['due_at']), $now);
            $cols['due_at'] = gmdate('Y-m-d H:i:s', $capped);
        }

        $pdo = db();
        $pdo->prepare('UPDATE cards SET state = ?, step = ?, stability = ?, difficulty = ?, due_at = ?, last_reviewed_at = ?,
                              interval_days = ?, reps = ?, lapses = ? WHERE id = ?')
            ->execute([$cols['state'], $cols['step'], $cols['stability'], $cols['difficulty'], $cols['due_at'], $cols['last_reviewed_at'],
                       $cols['interval_days'], $cols['reps'], $cols['lapses'], $card['id']]);

        $sessionId = (int) ($body['session_id'] ?? 0);
        if ($sessionId) {
            // Only attach to a session that belongs to this user.
            $own = $pdo->prepare('SELECT 1 FROM study_sessions WHERE id = ? AND user_id = ?');
            $own->execute([$sessionId, $userId]);
            if (!$own->fetchColumn()) $sessionId = 0;
        }
        $pdo->prepare('INSERT INTO reviews (user_id, card_id, session_id, rating, was_new, confidence, prev_state, elapsed_days)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$userId, $card['id'], $sessionId ?: null, $rating, $card['last_reviewed_at'] === null ? 1 : 0,
                       $confidence, $result['prev_state'], $result['elapsed_days']]);
        $pdo->prepare('UPDATE decks SET last_studied_at = ? WHERE id = ?')->execute([now_utc(), $card['deck_id']]);

        json_response(['ok' => true, 'card' => cards_by_ids($userId, [(int) $card['id']])[0], 'exam_capped' => $examNote]);

    case 'reset_deck':
        $deck = deck_or_404($userId, (int) ($body['deck_id'] ?? 0));
        db()->prepare('UPDATE cards SET ease = 2.5, interval_days = 0, reps = 0, lapses = 0, due_at = NULL, last_reviewed_at = NULL,
                              state = 0, step = NULL, stability = NULL, difficulty = NULL WHERE deck_id = ?')
            ->execute([$deck['id']]);
        json_response(['ok' => true]);
}

json_error('Unknown action.');

function cards_by_ids(int $userId, array $ids): array
{
    if (!$ids) return [];
    $in = implode(',', array_fill(0, count($ids), '?'));
    $stmt = db()->prepare("SELECT * FROM cards WHERE user_id = ? AND id IN ($in) ORDER BY position, id");
    $stmt->execute([$userId, ...$ids]);
    return array_map('card_public', $stmt->fetchAll());
}

/**
 * Review queue: every due flashcard, then new cards up to the daily new-card limit.
 */
function review_queue(int $userId, int $deckId): array
{
    $pdo = db();
    $settings = get_user_settings($userId);
    $off = tz_offset_minutes($settings['timezone']);
    // Start of the user's local day, in UTC.
    $dayStart = gmdate('Y-m-d H:i:s', (int) (floor((time() + $off * 60) / 86400) * 86400 - $off * 60));

    $deckSql = $deckId ? ' AND c.deck_id = :deck' : '';
    $params = [':uid' => $userId, ':now' => now_utc()];
    if ($deckId) {
        deck_or_404($userId, $deckId);
        $params[':deck'] = $deckId;
    }

    $due = $pdo->prepare("SELECT c.*, d.title AS deck_title FROM cards c JOIN decks d ON d.id = c.deck_id
                           WHERE c.user_id = :uid AND c.kind = 'flash' AND c.due_at IS NOT NULL AND c.due_at <= :now $deckSql
                           ORDER BY c.due_at LIMIT 500");
    $due->execute($params);
    $dueRows = $due->fetchAll();

    $introduced = $pdo->prepare('SELECT COUNT(*) FROM reviews WHERE user_id = ? AND was_new = 1 AND created_at >= ?');
    $introduced->execute([$userId, $dayStart]);
    $newLimit = max(0, (int) $settings['new_cards_per_day'] - (int) $introduced->fetchColumn());
    // A single-deck review always offers at least a few new cards so a fresh deck is never a dead end.
    if ($deckId) $newLimit = max($newLimit, 10);

    $new = $pdo->prepare("SELECT c.*, d.title AS deck_title FROM cards c JOIN decks d ON d.id = c.deck_id
                           WHERE c.user_id = :uid AND c.kind = 'flash' AND c.due_at IS NULL $deckSql
                           ORDER BY d.last_studied_at DESC, c.deck_id, c.position, c.id LIMIT $newLimit");
    unset($params[':now']);
    $new->execute($params);
    $newRows = $new->fetchAll();

    $shape = static fn($r) => card_public($r) + ['deck_id' => (int) $r['deck_id'], 'deck_title' => $r['deck_title']];
    return [
        'due'       => array_map($shape, $dueRows),
        'new'       => array_map($shape, $newRows),
        'new_limit' => $newLimit,
    ];
}
