<?php
/**
 * Guestbook API.
 *   GET  ?action=list                       published reviews
 *   GET  ?action=pending                    (admin) reviews waiting for approval
 *   POST JSON {action: submit, name, rating, text}
 *        → {status: published | needs_changes | rejected | pending, flags[], summary}
 *   POST JSON {action: approve | reject | remove, id}   (admin)
 */
require_once __DIR__ . '/../includes/config.php';
require_once __DIR__ . '/../includes/ai_tasks.php';
require_once __DIR__ . '/../includes/guestbook.php';

$user = current_user();
$admin = guestbook_is_admin($user);

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $action = (string) ($_GET['action'] ?? 'list');
    if ($action === 'pending') {
        if (!$admin) json_error('Not allowed.', 403);
        $rows = db()->query("SELECT id, name, rating, body, moderation, created_at FROM guestbook WHERE status = 'pending' ORDER BY id DESC LIMIT 50")->fetchAll();
        foreach ($rows as &$r) $r['moderation'] = json_decode($r['moderation'], true) ?: new stdClass();
        json_response(['ok' => true, 'items' => $rows]);
    }
    json_response(['ok' => true, 'items' => guestbook_published(20)]);
}

$body = require_post_csrf();
$action = (string) ($body['action'] ?? '');

if (in_array($action, ['approve', 'reject', 'remove'], true)) {
    if (!$admin) json_error('Not allowed.', 403);
    $id = (int) ($body['id'] ?? 0);
    if ($action === 'approve') {
        db()->prepare("UPDATE guestbook SET status = 'published', published_at = ? WHERE id = ?")->execute([now_utc(), $id]);
    } else {
        db()->prepare("UPDATE guestbook SET status = 'rejected' WHERE id = ?")->execute([$id]);
    }
    json_response(['ok' => true]);
}

if ($action !== 'submit') json_error('Unknown action.', 400);

$name = clean_text($body['name'] ?? ($user['username'] ?? ''), 40);
$rating = (int) ($body['rating'] ?? 0);
$text = clean_text($body['text'] ?? '', GUESTBOOK_MAX_CHARS);
if ($name === '') json_error('Add the name you want shown with your review.', 422);
if ($rating < 1 || $rating > 5) json_error('Pick a star rating.', 422);
if (mb_strlen($text) < 12) json_error('Write a little more about your experience.', 422);
if (guestbook_word_count($text) > GUESTBOOK_MAX_WORDS) json_error('Keep it to ' . GUESTBOOK_MAX_WORDS . ' words.', 422);

if (!rate_limit_hit('gb:' . guestbook_ip_hash(), 6, 3600)) {
    json_error("You've submitted a few reviews already. Try again in an hour.", 429);
}
// The same text twice (double click, resubmit) gets the same answer.
$dupe = db()->prepare('SELECT status FROM guestbook WHERE ip_hash = ? AND body = ? AND created_at >= ? LIMIT 1');
$dupe->execute([guestbook_ip_hash(), $text, gmdate('Y-m-d H:i:s', time() - 86400)]);
if ($prev = $dupe->fetchColumn()) {
    json_response(['ok' => true, 'status' => $prev === 'published' ? 'published' : 'pending', 'flags' => [], 'summary' => 'You already sent this review.']);
}

$userId = $user ? (int) $user['id'] : null;

// 1. Local rules: instant feedback, no AI call.
$flags = guestbook_local_flags($name, $text);
if ($flags) {
    json_response(['ok' => true, 'status' => 'needs_changes', 'flags' => $flags, 'summary' => 'A couple of things need changing before your review can go up.']);
}

// 2. AI moderation (site-wide daily cap protects the bill). No AI → an admin approves it.
session_write_close();
$result = null;
if (ai_configured() && rate_limit_hit('gb:ai', max(1, (int) config('GUESTBOOK_DAILY_AI')), 86400)) {
    try {
        $result = ai_moderate_review($name, $rating, $text);
    } catch (AiException $e) {
        error_log('[PrepSession guestbook] moderation failed: ' . $e->getMessage());
    }
}

if ($result === null) {
    guestbook_insert($userId, $name, $rating, $text, 'pending', ['by' => 'none']);
    json_response(['ok' => true, 'status' => 'pending', 'flags' => [], 'summary' => "Thanks! Your review will appear once it's been checked."]);
}
if ($result['verdict'] === 'publish') {
    $id = guestbook_insert($userId, $name, $rating, $text, 'published', ['by' => 'ai'] + $result);
    json_response(['ok' => true, 'status' => 'published', 'flags' => [], 'summary' => $result['summary'], 'entry' => ['id' => $id, 'name' => $name, 'rating' => $rating, 'body' => $text]]);
}
json_response(['ok' => true, 'status' => $result['verdict'] === 'reject' ? 'rejected' : 'needs_changes', 'flags' => $result['flags'], 'summary' => $result['summary']]);
