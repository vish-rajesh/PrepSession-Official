<?php
/**
 * Group study rooms API (POST, JSON). See includes/rooms.php for how rooms work.
 *   create {name, invite[]}            new room (you're the host), optionally inviting friends
 *   join {code} | leave {code}
 *   poll {code, since, activity}       members, timer, quiz and new chat messages
 *   chat {code, body}
 *   answer {code, idx, choice}         group quiz answer
 *   invite {code, ids[]}               invite friends
 *   host only: timer {code, do, focus, brk} | quiz_start {code, deck_id, count} | quiz_stop | kick {user_id} | end
 */
require_once __DIR__ . '/../includes/config.php';
require_once __DIR__ . '/../includes/guestbook.php';

$user   = require_login_api();
$userId = (int) $user['id'];
$body   = require_post_csrf();
$action = (string) ($body['action'] ?? '');
touch_presence($userId);

if ($action === 'create') {
    if (!rate_limit_hit('room_create:' . $userId, 12, 3600)) json_error("You've started a lot of rooms in the last hour. Try again later.", 429);
    $room = room_create($userId, (string) ($body['name'] ?? ''));
    room_invite($room, $userId, is_array($body['invite'] ?? null) ? $body['invite'] : []);
    json_response(['ok' => true, 'code' => $room['code']]);
}

$room = room_find((string) ($body['code'] ?? ''));
if (!$room) json_error("We couldn't find that room. Check the link, or ask for a new one.", 404);

if ($action === 'join') {
    if ($err = room_join($room, $userId)) json_error($err, 403);
    json_response(['ok' => true]);
}

// Everything else is for people in the room.
$member = room_member($room['id'], $userId);
if (!$member || $member['left_at'] !== null || (int) $member['kicked'] === 1) {
    json_error((int) ($member['kicked'] ?? 0) === 1 ? 'The host removed you from this room.' : "You're not in this room any more. Join it again to carry on.", 403, ['gone' => true]);
}
if ($room['closed_at'] !== null && $action !== 'poll') {
    json_error('This room has ended.', 410, ['gone' => true]);
}
$isHost = $room['host_id'] === $userId;
$hostOnly = static function () use ($isHost): void {
    if (!$isHost) json_error('Only the host can do that.', 403);
};

switch ($action) {
    case 'poll':
        json_response(['ok' => true] + room_poll($room, $userId, (int) ($body['since'] ?? 0), (string) ($body['activity'] ?? 'room')));

    case 'leave':
        room_leave($room, $userId);
        json_response(['ok' => true]);

    case 'chat':
        $text = trim(clean_text($body['body'] ?? '', 300));
        if ($text === '') json_error('Write a message first.', 422);
        if (!rate_limit_hit('room_chat:' . $userId, 15, 20)) json_error("You're sending messages very quickly. Wait a few seconds.", 429);
        foreach (guestbook_local_flags('', $text) as $flag) {
            if ($flag['type'] === 'profanity') json_error('Keep the room friendly: no strong language.', 422);
        }
        room_message($room['id'], $userId, 'chat', $text);
        json_response(['ok' => true]);

    case 'answer':
        if ($err = room_quiz_answer($room, $userId, (int) ($body['idx'] ?? -1), (int) ($body['choice'] ?? -1))) json_error($err, 409);
        json_response(['ok' => true]);

    case 'invite':
        $n = room_invite($room, $userId, is_array($body['ids'] ?? null) ? $body['ids'] : []);
        json_response(['ok' => true, 'invited' => $n]);

    case 'timer':
        $hostOnly();
        room_timer($room, (string) ($body['do'] ?? ''), $body);
        json_response(['ok' => true]);

    case 'quiz_start':
        $hostOnly();
        if ($err = room_quiz_start($room, $userId, (int) ($body['deck_id'] ?? 0), (int) ($body['count'] ?? 10))) json_error($err, 422);
        json_response(['ok' => true]);

    case 'quiz_stop':
        $hostOnly();
        room_quiz_stop($room);
        json_response(['ok' => true]);

    case 'kick':
        $hostOnly();
        $target = (int) ($body['user_id'] ?? 0);
        if ($target === $userId) json_error("You can't remove yourself. Use Leave instead.", 422);
        room_kick($room, $target);
        json_response(['ok' => true]);

    case 'end':
        $hostOnly();
        room_end($room, $userId);
        json_response(['ok' => true]);

    default:
        json_error('Unknown action.', 400);
}
