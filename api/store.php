<?php
/**
 * Small per-user storage for the dock tools, so sticky notes follow a student
 * between devices. Guests keep the same data in localStorage instead.
 *   GET  ?name=sticky            {value}
 *   POST JSON {name, value}      value is an opaque JSON string (≤ 32 KB)
 */
require_once __DIR__ . '/../includes/config.php';

const STORE_NAMES = ['sticky' => 32000];

$user = require_login_api();
$userId = (int) $user['id'];

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $name = (string) ($_GET['name'] ?? '');
    if (!isset(STORE_NAMES[$name])) json_error('Unknown store.', 404);
    $stmt = db()->prepare('SELECT value, updated_at FROM user_store WHERE user_id = ? AND name = ?');
    $stmt->execute([$userId, $name]);
    $row = $stmt->fetch();
    json_response(['ok' => true, 'value' => $row ? $row['value'] : null, 'updated_at' => $row['updated_at'] ?? null]);
}

$body = require_post_csrf();
$name = (string) ($body['name'] ?? '');
if (!isset(STORE_NAMES[$name])) json_error('Unknown store.', 404);
$value = $body['value'] ?? '';
if (!is_string($value) || strlen($value) > STORE_NAMES[$name]) json_error("That's too much to save in one go. Try saving less.", 413);
if ($value !== '' && !is_array(json_decode($value, true))) json_error("That couldn't be saved. Refresh the page and try again.", 422);
if (!rate_limit_hit('store:' . $userId, 60, 60)) json_error("You're saving very quickly. Wait a few seconds, then try again.", 429);

db()->prepare("INSERT INTO user_store (user_id, name, value, updated_at) VALUES (?, ?, ?, ?)
               ON CONFLICT(user_id, name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    ->execute([$userId, $name, $value, now_utc()]);
json_response(['ok' => true]);
