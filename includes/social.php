<?php
/**
 * Friends, presence and invites.
 *
 * Friends find each other with a friend code or an invite link
 * (friends.php?add=CODE), never by searching names or emails, so nobody can
 * look up whether an address has an account. A request becomes a friendship
 * when the other person accepts it (or, if both sent one, straight away).
 *
 * Presence is coarse on purpose: "online" means a page was open in the last
 * few minutes, and friends see which study room you're in so they can join.
 * Anyone can hide this in Settings (settings.show_presence).
 *
 * Invites double as referrals: someone who signs up through a friend link or a
 * shared deck is credited to the person who sent it, and once the new account
 * confirms its email both of them get extra AI requests a day.
 */

declare(strict_types=1);

const FRIEND_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const ONLINE_SECONDS       = 180;
const REFERRAL_BONUS       = 5;   // extra AI requests a day, for each side
const REFERRAL_BONUS_CAP   = 50;

/** The user's friend code, created the first time it's needed. */
function friend_code_for(int $userId): string
{
    $stmt = db()->prepare('SELECT friend_code FROM users WHERE id = ?');
    $stmt->execute([$userId]);
    $code = (string) $stmt->fetchColumn();
    if ($code !== '') {
        return $code;
    }
    for ($try = 0; $try < 8; $try++) {
        $code = '';
        for ($i = 0; $i < 8; $i++) {
            $code .= FRIEND_CODE_ALPHABET[random_int(0, strlen(FRIEND_CODE_ALPHABET) - 1)];
        }
        try {
            db()->prepare('UPDATE users SET friend_code = ? WHERE id = ? AND friend_code IS NULL')->execute([$code, $userId]);
            return friend_code_for($userId);
        } catch (PDOException $e) {
            // Taken by someone else (unique index): try another.
        }
    }
    throw new RuntimeException('Could not create a friend code.');
}

/** "K7Q2M9XP" → "K7Q2-M9XP" for display. */
function friend_code_pretty(string $code): string
{
    return substr($code, 0, 4) . '-' . substr($code, 4);
}

function friend_code_normalize(string $code): string
{
    return preg_replace('/[^A-Z0-9]/', '', strtoupper($code)) ?? '';
}

function user_by_friend_code(string $code): ?array
{
    $code = friend_code_normalize($code);
    if (strlen($code) !== 8) {
        return null;
    }
    $stmt = db()->prepare('SELECT id, username FROM users WHERE friend_code = ?');
    $stmt->execute([$code]);
    $row = $stmt->fetch();
    return $row ? ['id' => (int) $row['id'], 'username' => $row['username']] : null;
}

function friend_link(int $userId): string
{
    return app_url('friends.php?add=' . friend_code_for($userId));
}

/** @return 'self'|'friends'|'outgoing'|'incoming'|'none' */
function friend_status(int $me, int $other): string
{
    if ($me === $other) {
        return 'self';
    }
    $stmt = db()->prepare('SELECT requester_id, status FROM friendships
                           WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)');
    $stmt->execute([$me, $other, $other, $me]);
    $rows = $stmt->fetchAll();
    foreach ($rows as $r) {
        if ($r['status'] === 'accepted') return 'friends';
    }
    foreach ($rows as $r) {
        if ((int) $r['requester_id'] === $me) return 'outgoing';
    }
    return $rows ? 'incoming' : 'none';
}

function are_friends(int $a, int $b): bool
{
    return friend_status($a, $b) === 'friends';
}

/**
 * Send a friend request (or accept theirs, if they already asked).
 *
 * @return array{ok:bool, status?:string, error?:string, username?:string}
 */
function friend_request(int $me, int $other): array
{
    $status = friend_status($me, $other);
    if ($status === 'self') {
        return ['ok' => false, 'error' => "That's your own friend code. Share it with a friend so they can add you."];
    }
    if ($status === 'friends' || $status === 'outgoing') {
        return ['ok' => true, 'status' => $status];
    }
    if ($status === 'incoming') {
        friend_accept($me, $other);
        return ['ok' => true, 'status' => 'friends'];
    }
    if (!rate_limit_hit('friend_req:' . $me, 40, 3600)) {
        return ['ok' => false, 'error' => "You've sent a lot of requests in the last hour. Try again later."];
    }
    db()->prepare('INSERT INTO friendships (requester_id, addressee_id, status) VALUES (?, ?, ?)')
        ->execute([$me, $other, 'pending']);
    return ['ok' => true, 'status' => 'outgoing'];
}

/** Accept a pending request that $from sent to $me. */
function friend_accept(int $me, int $from): bool
{
    $stmt = db()->prepare("UPDATE friendships SET status = 'accepted', accepted_at = ? WHERE requester_id = ? AND addressee_id = ? AND status = 'pending'");
    $stmt->execute([now_utc(), $from, $me]);
    return $stmt->rowCount() > 0;
}

/** Make two people friends immediately (they joined through each other's invite). */
function friend_connect(int $a, int $b): void
{
    if ($a === $b || friend_status($a, $b) === 'friends') {
        return;
    }
    db()->prepare('DELETE FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)')
        ->execute([$a, $b, $b, $a]);
    db()->prepare("INSERT INTO friendships (requester_id, addressee_id, status, accepted_at) VALUES (?, ?, 'accepted', ?)")
        ->execute([$a, $b, now_utc()]);
}

/** Decline a request, cancel one you sent, or unfriend: all remove the pair's row. */
function friend_remove(int $me, int $other): void
{
    db()->prepare('DELETE FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)')
        ->execute([$me, $other, $other, $me]);
}

/** Note that the user has a page open (written at most once a minute). */
function touch_presence(int $userId): void
{
    $key = 'ps_seen_' . $userId;
    if (isset($_SESSION[$key]) && $_SESSION[$key] > time() - 60) {
        return;
    }
    $_SESSION[$key] = time();
    db()->prepare('UPDATE users SET last_seen_at = ? WHERE id = ?')->execute([now_utc(), $userId]);
}

/** Friends, requests both ways, and each friend's presence. */
function friends_overview(int $me): array
{
    $online = gmdate('Y-m-d H:i:s', time() - ONLINE_SECONDS);
    $stmt = db()->prepare("
        SELECT f.requester_id, f.addressee_id, f.status, f.created_at, f.accepted_at,
               u.id AS uid, u.username, u.last_seen_at, COALESCE(s.show_presence, 1) AS show_presence
          FROM friendships f
          JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
          LEFT JOIN settings s ON s.user_id = u.id
         WHERE f.requester_id = ? OR f.addressee_id = ?
         ORDER BY u.username");
    $stmt->execute([$me, $me, $me]);
    $friends = $incoming = $outgoing = [];
    foreach ($stmt->fetchAll() as $r) {
        $person = ['id' => (int) $r['uid'], 'username' => $r['username'], 'since' => $r['accepted_at'] ?? $r['created_at']];
        if ($r['status'] === 'accepted') {
            $visible = (int) $r['show_presence'] === 1;
            $person['online'] = $visible && $r['last_seen_at'] !== null && $r['last_seen_at'] >= $online;
            $person['room'] = $visible ? room_active_for((int) $r['uid']) : null;
            $friends[] = $person;
        } elseif ((int) $r['requester_id'] === $me) {
            $outgoing[] = $person;
        } else {
            $incoming[] = $person;
        }
    }
    // Online and in-a-room first, then alphabetical.
    usort($friends, fn($a, $b) => [!$a['room'], !$a['online'], mb_strtolower($a['username'])] <=> [!$b['room'], !$b['online'], mb_strtolower($b['username'])]);
    return ['friends' => $friends, 'incoming' => $incoming, 'outgoing' => $outgoing];
}

/** What the header badge and the background check show: new requests and room invites. */
function social_pulse(int $me): array
{
    $req = db()->prepare("SELECT COUNT(*) FROM friendships WHERE addressee_id = ? AND status = 'pending'");
    $req->execute([$me]);
    return ['requests' => (int) $req->fetchColumn(), 'invites' => room_invites_for($me)];
}

// ---- Referrals --------------------------------------------------------------

/**
 * A logged-out visitor arrived through someone's invite (a friend link or a
 * shared deck). Remember who, and what they came for, until they sign up.
 */
function referral_remember(int $fromUserId, array $pending = []): void
{
    $_SESSION['ref'] = ['from' => $fromUserId, 'at' => time()] + $pending;
}

/**
 * Right after sign-up: credit the inviter, connect friend-link sign-ups as
 * friends, and copy a shared deck they came for into the new library.
 *
 * @return string|null where to send the new user (their copy of the shared deck)
 */
function referral_apply(int $newUserId): ?string
{
    $ref = $_SESSION['ref'] ?? null;
    unset($_SESSION['ref']);
    if (!is_array($ref) || empty($ref['from']) || ($ref['at'] ?? 0) < time() - 86400 * 7) {
        return null;
    }
    $from = (int) $ref['from'];
    $exists = db()->prepare('SELECT 1 FROM users WHERE id = ?');
    $exists->execute([$from]);
    if (!$exists->fetchColumn() || $from === $newUserId) {
        return null;
    }
    db()->prepare('UPDATE users SET referred_by = ? WHERE id = ? AND referred_by IS NULL')->execute([$from, $newUserId]);
    if (!empty($ref['friend'])) {
        friend_connect($from, $newUserId);
    }
    if (!empty($ref['share'])) {
        $stmt = db()->prepare('SELECT * FROM decks WHERE share_token = ?');
        $stmt->execute([(string) $ref['share']]);
        if ($deck = $stmt->fetch()) {
            return 'deck.php?id=' . deck_copy($deck, $newUserId, 'shared') . '&created=1';
        }
    }
    if (!empty($ref['room'])) {
        return 'room.php?c=' . rawurlencode((string) $ref['room']);
    }
    return null;
}

/** Once an invited account confirms its email, both people get extra AI requests a day. */
function referral_reward(int $userId): void
{
    $stmt = db()->prepare('SELECT referred_by FROM users WHERE id = ?');
    $stmt->execute([$userId]);
    $from = (int) $stmt->fetchColumn();
    if ($from <= 0) {
        return;
    }
    $add = db()->prepare('UPDATE users SET bonus_ai = MIN(?, bonus_ai + ?) WHERE id = ?');
    if (db_is_pg()) {
        $add = db()->prepare('UPDATE users SET bonus_ai = LEAST(?, bonus_ai + ?) WHERE id = ?');
    }
    $add->execute([REFERRAL_BONUS_CAP, REFERRAL_BONUS, $from]);
    $add->execute([REFERRAL_BONUS_CAP, REFERRAL_BONUS, $userId]);
}

/** How many people signed up through this user's invites. */
function referral_count(int $userId): int
{
    $stmt = db()->prepare('SELECT COUNT(*) FROM users WHERE referred_by = ?');
    $stmt->execute([$userId]);
    return (int) $stmt->fetchColumn();
}
