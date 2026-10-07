<?php
/**
 * Group study rooms: study together online with friends or classmates.
 *
 * A room is invite-only. You join through its link (room.php?c=CODE), an
 * invite from a friend, or the Join button next to a friend who is in one.
 * Inside, everyone shares:
 *   - a focus timer (e.g. 25 min study + 5 min break, repeating) that the host
 *     starts and pauses; each browser counts down from the same server clock;
 *   - a chat, plus short notes when people join, leave or start a quiz;
 *   - a live group quiz from one of the host's decks: everyone gets the same
 *     question, answers within 20 seconds, then sees the answer and the scores.
 *
 * Between quizzes people study on their own (their own session, cards, notes);
 * the room follows them as a small window so they keep the shared timer and
 * chat, and others can see "in a study session" next to their name.
 *
 * Hosting: serverless PHP can't hold a connection open, so browsers poll
 * (every 2-5 s while the room is on screen, slower in the background). Each
 * poll updates the member's "last seen", and moves the quiz along when its
 * time is up. State changes use a version number, so two polls arriving at
 * once can't both advance the quiz.
 */

declare(strict_types=1);

const ROOM_MAX_MEMBERS    = 8;
const ROOM_HERE_SECONDS   = 45;      // seen this recently: shown as here
const ROOM_GONE_SECONDS   = 150;     // not seen for this long: counted as gone
const ROOM_IDLE_CLOSE     = 14400;   // rooms nobody has opened for 4 hours close
const ROOM_QUIZ_SECONDS   = 20;
const ROOM_REVEAL_SECONDS = 7;
const ROOM_QUIZ_MAX       = 15;
const ROOM_RHYTHMS        = [[25, 5], [50, 10], [12, 3], [20, 0]];

function room_now_ms(): int
{
    return (int) floor(microtime(true) * 1000);
}

function room_ago(int $seconds): string
{
    return gmdate('Y-m-d H:i:s', time() - $seconds);
}

function room_new_code(): string
{
    $code = '';
    for ($i = 0; $i < 8; $i++) {
        $code .= FRIEND_CODE_ALPHABET[random_int(0, strlen(FRIEND_CODE_ALPHABET) - 1)];
    }
    return $code;
}

function room_default_state(): array
{
    return ['timer' => ['focus' => 25 * 60, 'brk' => 5 * 60, 'start' => null, 'paused' => null], 'quiz' => null, 'round' => 0];
}

function room_create(int $hostId, string $name): array
{
    $name = clean_text($name, 60) ?: 'Study room';
    for ($try = 0; $try < 6; $try++) {
        $code = room_new_code();
        try {
            db()->prepare('INSERT INTO rooms (code, host_id, name, state_json) VALUES (?, ?, ?, ?)')
                ->execute([$code, $hostId, $name, json_encode(room_default_state())]);
            $room = room_find($code);
            room_join($room, $hostId);
            return $room;
        } catch (PDOException $e) {
            // code collision: try another
        }
    }
    throw new RuntimeException('Could not create a room.');
}

/** The room for a code, or null. Rooms nobody has opened for hours are closed here. */
function room_find(string $code): ?array
{
    $code = friend_code_normalize($code);
    if (strlen($code) !== 8) {
        return null;
    }
    $stmt = db()->prepare('SELECT * FROM rooms WHERE code = ?');
    $stmt->execute([$code]);
    $room = $stmt->fetch();
    if (!$room) {
        return null;
    }
    if ($room['closed_at'] === null) {
        $seen = db()->prepare('SELECT MAX(last_seen_at) FROM room_members WHERE room_id = ?');
        $seen->execute([$room['id']]);
        $last = (string) ($seen->fetchColumn() ?: $room['created_at']);
        if ($last < room_ago(ROOM_IDLE_CLOSE)) {
            db()->prepare('UPDATE rooms SET closed_at = ? WHERE id = ?')->execute([now_utc(), $room['id']]);
            $room['closed_at'] = now_utc();
        }
    }
    $room['id'] = (int) $room['id'];
    $room['host_id'] = (int) $room['host_id'];
    $room['version'] = (int) $room['version'];
    $room['state'] = (json_decode($room['state_json'], true) ?: []) + room_default_state();
    return $room;
}

/** Save new state only if nobody else changed the room since it was read. */
function room_save_state(array &$room, array $state): bool
{
    $stmt = db()->prepare('UPDATE rooms SET state_json = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?');
    $stmt->execute([json_encode($state, JSON_UNESCAPED_UNICODE), now_utc(), $room['id'], $room['version']]);
    if ($stmt->rowCount() === 0) {
        return false;
    }
    $room['state'] = $state;
    $room['version']++;
    return true;
}

/** Run $change on the room's state and save it, retrying once if another request got there first. */
function room_update(array &$room, callable $change): bool
{
    for ($try = 0; $try < 3; $try++) {
        $state = $change($room['state']);
        if ($state === null) return false;
        if (room_save_state($room, $state)) return true;
        $room = room_find($room['code']) ?? $room;
    }
    return false;
}

function room_message(int $roomId, ?int $userId, string $kind, string $body): void
{
    db()->prepare('INSERT INTO room_messages (room_id, user_id, kind, body) VALUES (?, ?, ?, ?)')
        ->execute([$roomId, $userId, $kind, mb_substr($body, 0, 400)]);
}

function room_member(int $roomId, int $userId): ?array
{
    $stmt = db()->prepare('SELECT * FROM room_members WHERE room_id = ? AND user_id = ?');
    $stmt->execute([$roomId, $userId]);
    return $stmt->fetch() ?: null;
}

/** People in the room right now (seen recently, not left or removed), host first. */
function room_members_active(array $room): array
{
    $stmt = db()->prepare('SELECT m.user_id, m.activity, m.last_seen_at, m.joined_at, u.username
                             FROM room_members m JOIN users u ON u.id = m.user_id
                            WHERE m.room_id = ? AND m.left_at IS NULL AND m.kicked = 0 AND m.last_seen_at >= ?
                            ORDER BY m.joined_at');
    $stmt->execute([$room['id'], room_ago(ROOM_GONE_SECONDS)]);
    $here = room_ago(ROOM_HERE_SECONDS);
    $out = [];
    foreach ($stmt->fetchAll() as $m) {
        $out[] = [
            'id'       => (int) $m['user_id'],
            'username' => $m['username'],
            'activity' => $m['last_seen_at'] >= $here ? $m['activity'] : 'away',
            'host'     => (int) $m['user_id'] === $room['host_id'],
            'joined'   => $m['joined_at'],
        ];
    }
    usort($out, fn($a, $b) => [!$a['host'], $a['joined']] <=> [!$b['host'], $b['joined']]);
    return $out;
}

/** @return string|null an error to show, or null when the user is in */
function room_join(array $room, int $userId): ?string
{
    if ($room['closed_at'] !== null) {
        return 'This room has ended. Start a new one from the Friends page.';
    }
    $member = room_member($room['id'], $userId);
    if ($member && (int) $member['kicked'] === 1) {
        return 'The host removed you from this room.';
    }
    $active = room_members_active($room);
    $already = $member && $member['left_at'] === null && $member['last_seen_at'] >= room_ago(ROOM_GONE_SECONDS);
    if (!$already && count($active) >= ROOM_MAX_MEMBERS) {
        return 'This room is full (' . ROOM_MAX_MEMBERS . ' people). Ask the host to start a second one.';
    }
    $now = now_utc();
    if ($member) {
        db()->prepare("UPDATE room_members SET left_at = NULL, last_seen_at = ?, activity = 'room' WHERE room_id = ? AND user_id = ?")
            ->execute([$now, $room['id'], $userId]);
    } else {
        db()->prepare('INSERT INTO room_members (room_id, user_id, joined_at, last_seen_at) VALUES (?, ?, ?, ?)')
            ->execute([$room['id'], $userId, $now, $now]);
    }
    db()->prepare('UPDATE room_invites SET seen_at = ? WHERE room_id = ? AND user_id = ?')->execute([$now, $room['id'], $userId]);
    if (!$already) {
        room_message($room['id'], $userId, 'system', 'joined');
    }
    return null;
}

function room_leave(array &$room, int $userId): void
{
    db()->prepare('UPDATE room_members SET left_at = ? WHERE room_id = ? AND user_id = ? AND left_at IS NULL')
        ->execute([now_utc(), $room['id'], $userId]);
    room_message($room['id'], $userId, 'system', 'left');
    if ($room['host_id'] === $userId) {
        room_pass_host($room);
    }
}

/** Give the room to whoever has been here longest; close it if nobody is left. */
function room_pass_host(array &$room): void
{
    $next = null;
    foreach (room_members_active($room) as $m) {
        if ($m['id'] !== $room['host_id']) { $next = $m; break; }
    }
    if (!$next) {
        db()->prepare('UPDATE rooms SET closed_at = ? WHERE id = ?')->execute([now_utc(), $room['id']]);
        $room['closed_at'] = now_utc();
        return;
    }
    db()->prepare('UPDATE rooms SET host_id = ? WHERE id = ?')->execute([$next['id'], $room['id']]);
    $room['host_id'] = $next['id'];
    room_message($room['id'], $next['id'], 'system', 'is now the host');
}

function room_end(array &$room, int $userId): void
{
    db()->prepare('UPDATE rooms SET closed_at = ? WHERE id = ?')->execute([now_utc(), $room['id']]);
    $room['closed_at'] = now_utc();
    room_message($room['id'], $userId, 'system', 'ended the room');
}

function room_kick(array $room, int $userId): void
{
    db()->prepare('UPDATE room_members SET kicked = 1, left_at = ? WHERE room_id = ? AND user_id = ?')
        ->execute([now_utc(), $room['id'], $userId]);
    room_message($room['id'], $userId, 'system', 'was removed by the host');
}

/** The room a user is in right now, if any (for friends' Join buttons and the room window). */
function room_active_for(int $userId): ?array
{
    $stmt = db()->prepare('SELECT r.code, r.name FROM room_members m JOIN rooms r ON r.id = m.room_id
                            WHERE m.user_id = ? AND m.left_at IS NULL AND m.kicked = 0 AND m.last_seen_at >= ? AND r.closed_at IS NULL
                            ORDER BY m.last_seen_at DESC LIMIT 1');
    $stmt->execute([$userId, room_ago(ROOM_GONE_SECONDS)]);
    $r = $stmt->fetch();
    return $r ? ['code' => $r['code'], 'name' => $r['name']] : null;
}

/** Invites to rooms that are still open and the user hasn't joined yet. */
function room_invites_for(int $userId): array
{
    $stmt = db()->prepare('SELECT r.code, r.name, u.username AS from_name, i.created_at
                             FROM room_invites i JOIN rooms r ON r.id = i.room_id JOIN users u ON u.id = i.from_id
                            WHERE i.user_id = ? AND i.seen_at IS NULL AND r.closed_at IS NULL AND i.created_at >= ?
                            ORDER BY i.created_at DESC LIMIT 5');
    $stmt->execute([$userId, room_ago(7200)]);
    return array_map(fn($r) => ['code' => $r['code'], 'name' => $r['name'], 'from' => $r['from_name']], $stmt->fetchAll());
}

/** Invite friends (only friends; anyone else needs the link). @return int how many were invited */
function room_invite(array $room, int $from, array $userIds): int
{
    $n = 0;
    foreach (array_unique(array_map('intval', $userIds)) as $id) {
        if ($id <= 0 || !are_friends($from, $id)) continue;
        db()->prepare('DELETE FROM room_invites WHERE room_id = ? AND user_id = ?')->execute([$room['id'], $id]);
        db()->prepare('INSERT INTO room_invites (room_id, user_id, from_id, created_at) VALUES (?, ?, ?, ?)')
            ->execute([$room['id'], $id, $from, now_utc()]);
        $n++;
    }
    return $n;
}

// ---- Shared timer -------------------------------------------------------------

/** start | pause | resume | reset | set (focus/break minutes). Times are server milliseconds. */
function room_timer(array &$room, string $action, array $body): bool
{
    return room_update($room, function (array $s) use ($action, $body) {
        $t = $s['timer'];
        $now = room_now_ms();
        switch ($action) {
            case 'start':
                $t['start'] = $now; $t['paused'] = null; break;
            case 'pause':
                if ($t['start'] === null || $t['paused'] !== null) return null;
                $t['paused'] = $now - $t['start']; break;
            case 'resume':
                if ($t['paused'] === null) return null;
                $t['start'] = $now - $t['paused']; $t['paused'] = null; break;
            case 'reset':
                $t['start'] = null; $t['paused'] = null; break;
            case 'set':
                $pair = [(int) ($body['focus'] ?? 25), (int) ($body['brk'] ?? 5)];
                if (!in_array($pair, ROOM_RHYTHMS, true)) return null;
                $t = ['focus' => $pair[0] * 60, 'brk' => $pair[1] * 60, 'start' => null, 'paused' => null];
                break;
            default:
                return null;
        }
        $s['timer'] = $t;
        return $s;
    });
}

// ---- Group quiz ---------------------------------------------------------------

/**
 * Up to $count questions from one of the host's decks: its multiple-choice
 * questions, plus flashcards turned into 4-option questions (the wrong options
 * are the answers to other cards in the deck).
 */
function room_quiz_questions(int $hostId, int $deckId, int $count): ?array
{
    $deck = deck_find($hostId, $deckId);
    if (!$deck) return null;
    $stmt = db()->prepare('SELECT kind, front, back, extra, choices_json FROM cards WHERE deck_id = ?');
    $stmt->execute([$deckId]);
    $rows = $stmt->fetchAll();
    $backs = array_values(array_unique(array_map(fn($c) => $c['back'], array_filter($rows, fn($c) => $c['kind'] !== 'quiz'))));
    $qs = [];
    foreach ($rows as $c) {
        $choices = json_decode($c['choices_json'], true) ?: [];
        if ($c['kind'] === 'quiz' && count($choices) >= 2) {
            shuffle($choices);
            $qs[] = ['q' => $c['front'], 'c' => array_values($choices), 'a' => (int) array_search($c['back'], $choices, true), 'why' => $c['extra']];
        } elseif ($c['kind'] !== 'quiz' && count($backs) >= 4 && mb_strlen($c['back']) <= 200) {
            $wrong = array_values(array_filter($backs, fn($b) => $b !== $c['back']));
            shuffle($wrong);
            $choices = array_merge([$c['back']], array_slice($wrong, 0, 3));
            shuffle($choices);
            $qs[] = ['q' => $c['front'], 'c' => $choices, 'a' => (int) array_search($c['back'], $choices, true), 'why' => ''];
        }
    }
    shuffle($qs);
    return ['title' => $deck['title'], 'qs' => array_slice($qs, 0, max(3, min(ROOM_QUIZ_MAX, $count)))];
}

function room_quiz_start(array &$room, int $hostId, int $deckId, int $count): ?string
{
    $built = room_quiz_questions($hostId, $deckId, $count);
    if (!$built) return "We couldn't find that deck.";
    if (count($built['qs']) < 3) {
        return 'A group quiz needs at least 3 multiple-choice questions or 4 flashcards in the deck. Add a few more, or pick another deck.';
    }
    $ok = room_update($room, function (array $s) use ($built) {
        $s['round'] = (int) $s['round'] + 1;
        $s['quiz'] = ['round' => $s['round'], 'title' => $built['title'], 'qs' => $built['qs'], 'idx' => 0,
                      'phase' => 'question', 'at' => room_now_ms(), 'qsec' => ROOM_QUIZ_SECONDS, 'rsec' => ROOM_REVEAL_SECONDS];
        return $s;
    });
    if (!$ok) return 'Someone else just changed the room. Try again.';
    room_message($room['id'], $hostId, 'system', 'started a quiz: ' . $built['title'] . ' (' . count($built['qs']) . ' questions)');
    return null;
}

function room_quiz_stop(array &$room): void
{
    room_update($room, function (array $s) {
        if (!$s['quiz']) return null;
        $s['quiz'] = null;
        return $s;
    });
}

/** Players for "has everyone answered?": people here with the room on screen. */
function room_players(array $members): array
{
    return array_values(array_filter($members, fn($m) => $m['activity'] === 'room'));
}

/** Move the quiz along when its time is up (or everyone has answered). */
function room_tick(array &$room, array $members): void
{
    $quiz = $room['state']['quiz'] ?? null;
    if (!$quiz || $quiz['phase'] === 'done') return;
    $now = room_now_ms();
    $next = null;
    if ($quiz['phase'] === 'question') {
        $answered = db()->prepare('SELECT user_id FROM room_answers WHERE room_id = ? AND round = ? AND q = ?');
        $answered->execute([$room['id'], $quiz['round'], $quiz['idx']]);
        $ids = array_map('intval', $answered->fetchAll(PDO::FETCH_COLUMN));
        $players = room_players($members);
        $everyone = $players && !array_diff(array_column($players, 'id'), $ids);
        if ($everyone || $now >= $quiz['at'] + $quiz['qsec'] * 1000) {
            $next = ['phase' => 'reveal', 'at' => $now];
        }
    } elseif ($quiz['phase'] === 'reveal' && $now >= $quiz['at'] + $quiz['rsec'] * 1000) {
        $next = $quiz['idx'] + 1 < count($quiz['qs'])
            ? ['phase' => 'question', 'idx' => $quiz['idx'] + 1, 'at' => $now]
            : ['phase' => 'done', 'at' => $now];
    }
    if ($next === null) return;
    $from = [$quiz['phase'], $quiz['idx']];
    room_update($room, function (array $s) use ($next, $from) {
        if (!$s['quiz'] || [$s['quiz']['phase'], $s['quiz']['idx']] !== $from) return null; // someone else moved it
        $s['quiz'] = array_merge($s['quiz'], $next);
        return $s;
    });
}

/** @return string|null an error, or null when the answer counted */
function room_quiz_answer(array &$room, int $userId, int $idx, int $choice): ?string
{
    $quiz = $room['state']['quiz'] ?? null;
    if (!$quiz || $quiz['phase'] !== 'question' || $quiz['idx'] !== $idx) {
        return 'Too late: that question has closed.';
    }
    $q = $quiz['qs'][$idx];
    if ($choice < 0 || $choice >= count($q['c'])) return 'Pick one of the options.';
    $ms = max(0, room_now_ms() - (int) $quiz['at']);
    $limit = $quiz['qsec'] * 1000;
    if ($ms > $limit + 1500) return 'Too late: that question has closed.';
    $correct = $choice === (int) $q['a'];
    // Right answers score 500, plus up to 500 more for answering quickly.
    $points = $correct ? 500 + (int) round(500 * max(0, 1 - $ms / $limit)) : 0;
    try {
        db()->prepare('INSERT INTO room_answers (room_id, round, q, user_id, choice, correct, ms, points) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$room['id'], $quiz['round'], $idx, $userId, $choice, $correct ? 1 : 0, $ms, $points]);
    } catch (PDOException $e) {
        return 'You already answered this one.';
    }
    return null;
}

/** What players may see of the quiz: the answer only after the question closes. */
function room_quiz_view(array $room, int $userId, array $members): ?array
{
    $quiz = $room['state']['quiz'] ?? null;
    if (!$quiz) return null;
    $scores = db()->prepare('SELECT user_id, SUM(points) AS pts, SUM(correct) AS ok FROM room_answers WHERE room_id = ? AND round = ? GROUP BY user_id');
    $scores->execute([$room['id'], $quiz['round']]);
    $names = array_column($members, 'username', 'id');
    $board = [];
    foreach ($scores->fetchAll() as $r) {
        $id = (int) $r['user_id'];
        $board[] = ['id' => $id, 'username' => $names[$id] ?? room_username($id), 'points' => (int) $r['pts'], 'right' => (int) $r['ok']];
    }
    usort($board, fn($a, $b) => $b['points'] <=> $a['points']);

    $view = ['round' => $quiz['round'], 'title' => $quiz['title'], 'phase' => $quiz['phase'], 'idx' => $quiz['idx'],
             'total' => count($quiz['qs']), 'at' => $quiz['at'], 'qsec' => $quiz['qsec'], 'rsec' => $quiz['rsec'], 'board' => $board];
    if ($quiz['phase'] === 'done') return $view;

    $q = $quiz['qs'][$quiz['idx']];
    $view['q'] = $q['q'];
    $view['c'] = $q['c'];
    $ans = db()->prepare('SELECT user_id, choice, correct, points FROM room_answers WHERE room_id = ? AND round = ? AND q = ?');
    $ans->execute([$room['id'], $quiz['round'], $quiz['idx']]);
    $answers = $ans->fetchAll();
    $mine = null;
    foreach ($answers as $a) if ((int) $a['user_id'] === $userId) $mine = (int) $a['choice'];
    $view['mine'] = $mine;
    $view['answered'] = count($answers);
    $view['players'] = count(room_players($members));
    if ($quiz['phase'] === 'reveal') {
        $view['a'] = (int) $q['a'];
        $view['why'] = $q['why'];
        $view['tally'] = array_fill(0, count($q['c']), 0);
        foreach ($answers as $a) $view['tally'][(int) $a['choice']]++;
        $view['gained'] = 0;
        foreach ($answers as $a) if ((int) $a['user_id'] === $userId) $view['gained'] = (int) $a['points'];
    }
    return $view;
}

function room_username(int $id): string
{
    $stmt = db()->prepare('SELECT username FROM users WHERE id = ?');
    $stmt->execute([$id]);
    return (string) ($stmt->fetchColumn() ?: 'Someone');
}

// ---- Polling --------------------------------------------------------------------

/**
 * One poll: mark the member as here, keep the room moving, and return
 * everything the page needs (plus chat messages after $sinceId).
 */
function room_poll(array &$room, int $userId, int $sinceId, string $activity): array
{
    $activity = preg_match('/^(room|away|browsing|session(:.{0,48})?)$/u', $activity) ? $activity : 'room';
    db()->prepare('UPDATE room_members SET last_seen_at = ?, activity = ? WHERE room_id = ? AND user_id = ?')
        ->execute([now_utc(), $activity, $room['id'], $userId]);

    $members = room_members_active($room);
    // The host closed the tab long ago: hand the room on so the timer and quiz stay controllable.
    if ($room['closed_at'] === null && !in_array($room['host_id'], array_column($members, 'id'), true)) {
        room_pass_host($room);
        $members = room_members_active($room);
    }
    room_tick($room, $members);

    if ($sinceId > 0) {
        $msgs = db()->prepare('SELECT m.id, m.user_id, m.kind, m.body, m.created_at, u.username FROM room_messages m
                                 LEFT JOIN users u ON u.id = m.user_id WHERE m.room_id = ? AND m.id > ? ORDER BY m.id LIMIT 80');
        $msgs->execute([$room['id'], $sinceId]);
        $messages = $msgs->fetchAll();
    } else {
        $msgs = db()->prepare('SELECT m.id, m.user_id, m.kind, m.body, m.created_at, u.username FROM room_messages m
                                 LEFT JOIN users u ON u.id = m.user_id WHERE m.room_id = ? ORDER BY m.id DESC LIMIT 60');
        $msgs->execute([$room['id']]);
        $messages = array_reverse($msgs->fetchAll());
    }

    return [
        'room'     => ['code' => $room['code'], 'name' => $room['name'], 'host_id' => $room['host_id'], 'closed' => $room['closed_at'] !== null,
                       'link' => app_url('room.php?c=' . $room['code'])],
        'now'      => room_now_ms(),
        'me'       => $userId,
        'members'  => array_map(fn($m) => array_diff_key($m, ['joined' => 1]), $members),
        'timer'    => $room['state']['timer'],
        'quiz'     => room_quiz_view($room, $userId, $members),
        'messages' => array_map(fn($m) => ['id' => (int) $m['id'], 'user_id' => $m['user_id'] !== null ? (int) $m['user_id'] : null,
                                          'username' => $m['username'] ?? 'Someone', 'kind' => $m['kind'], 'body' => $m['body'], 'at' => $m['created_at']], $messages),
    ];
}
