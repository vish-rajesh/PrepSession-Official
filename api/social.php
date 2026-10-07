<?php
/**
 * Friends API (POST, JSON). Actions:
 *   overview                     friends, requests both ways, your code and invite link
 *   add {code}                   send a request (or accept theirs)
 *   accept | decline | cancel | remove {id}
 *   pulse                        new requests and room invites (polled in the background)
 */
require_once __DIR__ . '/../includes/config.php';
require_once __DIR__ . '/../includes/gemini.php';

$user   = require_login_api();
$userId = (int) $user['id'];
$body   = require_post_csrf();
$action = (string) ($body['action'] ?? '');
touch_presence($userId);

switch ($action) {
    case 'overview':
        json_response(['ok' => true, 'code' => friend_code_pretty(friend_code_for($userId)), 'link' => friend_link($userId),
            'invited' => referral_count($userId), 'bonus' => ai_daily_limit($userId) - (int) config('AI_DAILY_LIMIT')]
            + friends_overview($userId) + ['room' => room_active_for($userId)]);

    case 'add':
        $other = user_by_friend_code((string) ($body['code'] ?? ''));
        if (!$other) json_error("No one has that friend code. Check it for typos: it's 8 letters and numbers, like K7Q2-M9XP.", 404);
        $res = friend_request($userId, $other['id']);
        if (!$res['ok']) json_error($res['error'], 422);
        json_response(['ok' => true, 'status' => $res['status'], 'username' => $other['username']]);

    case 'accept':
        if (!friend_accept($userId, (int) ($body['id'] ?? 0))) json_error('That request is no longer waiting. Refresh the page.', 404);
        json_response(['ok' => true]);

    case 'decline':
    case 'cancel':
    case 'remove':
        friend_remove($userId, (int) ($body['id'] ?? 0));
        json_response(['ok' => true]);

    case 'pulse':
        json_response(['ok' => true] + social_pulse($userId));

    default:
        json_error('Unknown action.', 400);
}
