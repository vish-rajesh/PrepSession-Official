<?php
/**
 * User preferences API: GET returns settings; POST saves any subset of them.
 */
require_once __DIR__ . '/../includes/config.php';

$user   = require_login_api();
$userId = (int) $user['id'];

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    json_response(['ok' => true, 'settings' => public_settings(get_user_settings($userId))]);
}

$body = require_post_csrf();
get_user_settings($userId); // ensure the row exists

$sets = [];
$vals = [];
$int = static function (string $key, int $min, int $max) use ($body, &$sets, &$vals): void {
    if (array_key_exists($key, $body)) {
        $sets[] = "$key = ?";
        $vals[] = max($min, min($max, (int) $body[$key]));
    }
};
$int('session_minutes', 5, 360);
$int('break_min', 0, 30);
$int('daily_goal_min', 5, 600);
$int('new_cards_per_day', 0, 500);

if (array_key_exists('focus_block_min', $body)) {
    $sets[] = 'focus_block_min = ?';
    $vals[] = in_array((int) $body['focus_block_min'], [12, 25, 50], true) ? (int) $body['focus_block_min'] : 25;
}
if (array_key_exists('desired_retention', $body)) {
    $sets[] = 'desired_retention = ?';
    $vals[] = round(max(0.8, min(0.95, (float) $body['desired_retention'])), 2);
}

foreach (['interleave', 'sound', 'confidence_check', 'show_presence'] as $flag) {
    if (array_key_exists($flag, $body)) {
        $sets[] = "$flag = ?";
        $vals[] = !empty($body[$flag]) ? 1 : 0;
    }
}
if (array_key_exists('methods', $body) && is_array($body['methods'])) {
    $sets[] = 'methods = ?';
    $vals[] = json_encode(normalize_method_keys($body['methods']));
}
if (array_key_exists('theme', $body) && in_array($body['theme'], ['light', 'dark', 'system'], true)) {
    $sets[] = 'theme = ?';
    $vals[] = $body['theme'];
}
if (array_key_exists('timezone', $body) && is_string($body['timezone'])
    && in_array($body['timezone'], DateTimeZone::listIdentifiers(), true)) {
    $sets[] = 'timezone = ?';
    $vals[] = $body['timezone'];
}

if ($sets) {
    $sets[] = 'updated_at = ?';
    $vals[] = now_utc();
    $vals[] = $userId;
    db()->prepare('UPDATE settings SET ' . implode(', ', $sets) . ' WHERE user_id = ?')->execute($vals);
}

json_response(['ok' => true, 'settings' => public_settings(get_user_settings($userId))]);
