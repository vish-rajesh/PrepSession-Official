<?php
/**
 * Study session log.
 *   GET  ?action=list | get&id=
 *   POST {action: start | finish | reflect | delete}
 *
 * A session row is created when the user presses Start and updated when it
 * ends. The client also sends `finish` via navigator.sendBeacon when the tab
 * closes mid-session, so time studied is never silently lost.
 */
require_once __DIR__ . '/../includes/config.php';

$user   = require_login_api();
$userId = (int) $user['id'];

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $action = $_GET['action'] ?? 'list';
    if ($action === 'get') {
        $s = session_row($userId, (int) ($_GET['id'] ?? 0));
        if (!$s) json_error("We couldn't find that study session.", 404);
        json_response(['ok' => true, 'session' => session_public($s)]);
    }
    $limit = max(1, min(200, (int) ($_GET['limit'] ?? 50)));
    $stmt = db()->prepare("SELECT s.*, d.title AS deck_title FROM study_sessions s LEFT JOIN decks d ON d.id = s.deck_id
                            WHERE s.user_id = ? AND s.status != 'active' ORDER BY s.completed_at DESC LIMIT $limit");
    $stmt->execute([$userId]);
    json_response(['ok' => true, 'sessions' => array_map('session_public', $stmt->fetchAll())]);
}

$body   = require_post_csrf();
$action = (string) ($body['action'] ?? '');

switch ($action) {
    case 'start':
        // One or several decks (an interleaved session mixes related decks).
        $deckIds = array_values(array_filter(array_map('intval', is_array($body['deck_ids'] ?? null) ? $body['deck_ids'] : [$body['deck_id'] ?? 0])));
        $deckIds = array_values(array_filter($deckIds, fn($id) => deck_find($userId, $id) !== null));
        $deckId = $deckIds[0] ?? 0;
        $examId = (int) ($body['exam_id'] ?? 0);
        if ($examId && !exam_find($userId, $examId)) $examId = 0;
        $mode = in_array($body['mode'] ?? '', ['session', 'review'], true) ? $body['mode'] : 'session';
        $methods = normalize_method_keys(is_array($body['methods'] ?? null) ? $body['methods'] : []);
        $now = now_utc();
        db()->prepare("INSERT INTO study_sessions (user_id, deck_id, deck_ids, exam_id, goal, name, mode, status, methods, planned_min, tasks_total, started_at, completed_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)")
            ->execute([
                $userId, $deckId ?: null, json_encode($deckIds), $examId ?: null, clean_text($body['goal'] ?? '', 300),
                clean_text($body['name'] ?? '', 120), $mode, json_encode($methods),
                max(0, min(600, (int) ($body['planned_min'] ?? 0))), max(0, (int) ($body['tasks_total'] ?? 0)), $now, $now,
            ]);
        json_response(['ok' => true, 'id' => (int) db()->lastInsertId()]);

    case 'finish':
        $s = session_row($userId, (int) ($body['id'] ?? 0));
        if (!$s) json_error("We couldn't find that study session.", 404);
        // Never record more time than has actually passed since the session started.
        $elapsed = time() - (int) strtotime($s['started_at'] . ' UTC') + 60;
        $active = max(0, min((int) ($body['active_sec'] ?? 0), $elapsed));
        $status = ($body['status'] ?? '') === 'completed' ? 'completed' : 'ended';
        $stats = is_array($body['stats'] ?? null) ? $body['stats'] : [];
        db()->prepare('UPDATE study_sessions SET status = ?, active_sec = ?, duration_min = ?, tasks_done = ?, tasks_total = ?,
                              cards_reviewed = ?, correct = ?, incorrect = ?, stats_json = ?, completed_at = ?
                        WHERE id = ? AND user_id = ?')
            ->execute([
                $status, $active, (int) round($active / 60),
                max(0, (int) ($body['tasks_done'] ?? 0)), max(0, (int) ($body['tasks_total'] ?? $s['tasks_total'])),
                max(0, (int) ($body['cards_reviewed'] ?? 0)), max(0, (int) ($body['correct'] ?? 0)), max(0, (int) ($body['incorrect'] ?? 0)),
                mb_substr(json_encode(sanitize_stats($stats), JSON_UNESCAPED_UNICODE), 0, 20000), now_utc(), $s['id'], $userId,
            ]);
        // A quick session may create its deck part-way through; link it.
        $deckId = (int) ($s['deck_id'] ?? 0);
        if (!$deckId && !empty($body['deck_id']) && deck_find($userId, (int) $body['deck_id'])) {
            $deckId = (int) $body['deck_id'];
            db()->prepare('UPDATE study_sessions SET deck_id = ? WHERE id = ?')->execute([$deckId, $s['id']]);
        }
        foreach (array_unique(array_filter(array_merge([$deckId], array_map('intval', json_decode($s['deck_ids'] ?? '[]', true) ?: [])))) as $touched) {
            db()->prepare('UPDATE decks SET last_studied_at = ? WHERE id = ? AND user_id = ?')->execute([now_utc(), $touched, $userId]);
        }
        json_response(['ok' => true, 'id' => (int) $s['id']]);

    case 'reflect':
        $s = session_row($userId, (int) ($body['id'] ?? 0));
        if (!$s) json_error("We couldn't find that study session.", 404);
        $rating = isset($body['focus_rating']) ? max(1, min(5, (int) $body['focus_rating'])) : null;
        $goalMet = in_array($body['goal_met'] ?? null, ['yes', 'partly', 'no'], true) ? $body['goal_met'] : $s['goal_met'];
        db()->prepare('UPDATE study_sessions SET focus_rating = COALESCE(?, focus_rating), reflection = ?, name = ?, goal_met = ? WHERE id = ? AND user_id = ?')
            ->execute([$rating, clean_text($body['reflection'] ?? $s['reflection'], 2000), clean_text($body['name'] ?? $s['name'], 120), $goalMet, $s['id'], $userId]);
        json_response(['ok' => true]);

    case 'delete':
        db()->prepare('DELETE FROM study_sessions WHERE id = ? AND user_id = ?')->execute([(int) ($body['id'] ?? 0), $userId]);
        json_response(['ok' => true]);
}

json_error('Unknown action.');

function session_row(int $userId, int $id): ?array
{
    $stmt = db()->prepare('SELECT s.*, d.title AS deck_title FROM study_sessions s LEFT JOIN decks d ON d.id = s.deck_id WHERE s.id = ? AND s.user_id = ?');
    $stmt->execute([$id, $userId]);
    return $stmt->fetch() ?: null;
}

function session_public(array $s): array
{
    return [
        'id'             => (int) $s['id'],
        'name'           => $s['name'],
        'deck_id'        => $s['deck_id'] !== null ? (int) $s['deck_id'] : null,
        'deck_title'     => $s['deck_title'] ?? null,
        'mode'           => $s['mode'],
        'status'         => $s['status'],
        'methods'        => normalize_method_keys(json_decode($s['methods'], true) ?: []),
        'planned_min'    => (int) $s['planned_min'],
        'active_sec'     => (int) $s['active_sec'],
        'tasks_done'     => (int) $s['tasks_done'],
        'tasks_total'    => (int) $s['tasks_total'],
        'cards_reviewed' => (int) $s['cards_reviewed'],
        'correct'        => (int) $s['correct'],
        'incorrect'      => (int) $s['incorrect'],
        'focus_rating'   => $s['focus_rating'] !== null ? (int) $s['focus_rating'] : null,
        'goal'           => $s['goal'] ?? '',
        'goal_met'       => $s['goal_met'] ?? null,
        'exam_id'        => isset($s['exam_id']) ? (int) $s['exam_id'] : null,
        'deck_ids'       => json_decode($s['deck_ids'] ?? '[]', true) ?: [],
        'reflection'     => $s['reflection'],
        'stats'          => json_decode($s['stats_json'], true) ?: new stdClass(),
        'started_at'     => $s['started_at'],
        'completed_at'   => $s['completed_at'],
    ];
}

/** Keep only small scalar/array stats from the client. */
function sanitize_stats(array $stats, int $depth = 0): array
{
    $out = [];
    foreach (array_slice($stats, 0, 40, true) as $k => $v) {
        $k = is_int($k) ? $k : clean_text($k, 40);
        if (is_scalar($v) || $v === null) {
            $out[$k] = is_string($v) ? clean_text($v, 300) : $v;
        } elseif (is_array($v) && $depth < 3) {
            $out[$k] = sanitize_stats($v, $depth + 1);
        }
    }
    return $out;
}
