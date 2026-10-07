<?php
/**
 * Decks + cards data layer, shared by the API endpoints and server-rendered pages.
 *
 * A deck is one topic. It owns:
 *   - cards (kind 'flash' = flashcard, kind 'quiz' = quiz question), both on spaced repetition
 *   - notes      the source material (pasted, uploaded, or AI-transcribed)
 *   - summary    short AI summary / key points
 *   - mindmap    {nodes, connections} editor state, or {tree} straight from the AI
 *   - cloze      fill-in-the-blank passages: [{id, text: "The {{mitochondria}} makes ATP"}]
 * Every query is scoped by user_id so one user can never touch another's data.
 */

declare(strict_types=1);

const DECK_COLORS        = ['sage', 'ocean', 'plum', 'amber', 'rose', 'teal', 'slate', 'sand'];
const MAX_CARDS_PER_DECK = 2000;
const MAX_NOTES_CHARS    = 120000;

// ---- Reads ----------------------------------------------------------------

function deck_find(int $userId, int $deckId): ?array
{
    $stmt = db()->prepare('SELECT * FROM decks WHERE id = ? AND user_id = ?');
    $stmt->execute([$deckId, $userId]);
    return $stmt->fetch() ?: null;
}

function deck_or_404(int $userId, int $deckId): array
{
    $deck = deck_find($userId, $deckId);
    if (!$deck) {
        json_error('Deck not found.', 404);
    }
    return $deck;
}

/** All of a user's decks with card counts + mastery, most recently used first. */
function deck_summaries(int $userId): array
{
    $clozeCount = db_is_pg()
        ? "CASE WHEN d.cloze_json IS JSON ARRAY THEN json_array_length(CAST(d.cloze_json AS json)) ELSE 0 END"
        : "json_array_length(CASE WHEN json_valid(d.cloze_json) THEN d.cloze_json ELSE '[]' END)";
    $stmt = db()->prepare(<<<SQL
        SELECT d.id, d.title, d.subject, d.description, d.color, d.source, d.share_token, d.profile_json, length(d.notes) AS notes_len,
               d.created_at, d.updated_at, d.last_studied_at,
               CASE WHEN d.mindmap_json != '' THEN 1 ELSE 0 END AS has_mindmap,
               $clozeCount AS cloze_count,
               CASE WHEN length(d.notes) > 0 THEN 1 ELSE 0 END AS has_notes,
               COALESCE(SUM(CASE WHEN c.kind = 'flash' THEN 1 ELSE 0 END), 0) AS flash_count,
               COALESCE(SUM(CASE WHEN c.kind = 'quiz' THEN 1 ELSE 0 END), 0)  AS quiz_count,
               COALESCE(SUM(CASE WHEN c.kind = 'flash' AND c.due_at IS NOT NULL AND c.due_at <= :now THEN 1 ELSE 0 END), 0) AS due_count,
               COALESCE(SUM(CASE WHEN c.kind = 'flash' AND c.due_at IS NULL THEN 1 ELSE 0 END), 0) AS new_count,
               COALESCE(SUM(CASE WHEN c.state = 2 AND c.stability >= :mastered THEN 1 ELSE 0 END), 0) AS mastered_count,
               COALESCE(AVG(CASE WHEN COALESCE(c.stability, 0) / :mastered >= 1.0 THEN 1.0 ELSE COALESCE(c.stability, 0) / :mastered END), 0) AS mastery
          FROM decks d
          LEFT JOIN cards c ON c.deck_id = d.id
         WHERE d.user_id = :uid
         GROUP BY d.id
         ORDER BY COALESCE(d.last_studied_at, d.updated_at) DESC, d.id DESC
    SQL);
    $stmt->execute([':uid' => $userId, ':now' => now_utc(), ':mastered' => SRS_MASTERED_DAYS]);
    $rows = $stmt->fetchAll();
    foreach ($rows as &$r) {
        foreach (['id', 'has_mindmap', 'cloze_count', 'has_notes', 'flash_count', 'quiz_count', 'due_count', 'new_count', 'mastered_count'] as $k) {
            $r[$k] = (int) $r[$k];
        }
        $r['mastery'] = (int) round(((float) $r['mastery']) * 100);
        $r['shared'] = $r['share_token'] !== null;
        $r['profile'] = deck_profile_decode((string) $r['profile_json']);
        if ($r['profile']) {
            // Out of date once the deck has changed a lot; the session page then refreshes it.
            $r['profile']['stale'] = ($r['profile']['sig'] ?? '') !== deck_profile_signature($r['title'], $r['subject'], $r['flash_count'] + $r['quiz_count'], (int) $r['notes_len']);
        }
        unset($r['share_token'], $r['profile_json'], $r['notes_len']);
    }
    return $rows;
}

/** Card row → client shape. */
function card_public(array $c): array
{
    return [
        'id'            => (int) $c['id'],
        'kind'          => $c['kind'],
        'front'         => $c['front'],
        'back'          => $c['back'],
        'extra'         => $c['extra'],
        'choices'       => json_decode($c['choices_json'], true) ?: [],
        'state'         => srs_state($c),
        'due_at'        => $c['due_at'],
        'interval_days' => (float) $c['interval_days'],
        'reps'          => (int) $c['reps'],
        'lapses'        => (int) $c['lapses'],
        // FSRS memory state (mirrored by assets/js/fsrs.js for button previews).
        'fsrs'          => srs_card($c) + ['due' => srs_ts($c['due_at'])],
        'recall'        => round(srs_retrievability($c), 3),
    ];
}

/** A deck with all of its content, ready for the study engine / editor. */
function deck_full(int $userId, int $deckId): ?array
{
    $deck = deck_find($userId, $deckId);
    if (!$deck) {
        return null;
    }
    $stmt = db()->prepare('SELECT * FROM cards WHERE deck_id = ? ORDER BY position, id');
    $stmt->execute([$deckId]);
    $flash = $quiz = [];
    foreach ($stmt->fetchAll() as $c) {
        if ($c['kind'] === 'quiz') {
            $quiz[] = card_public($c);
        } else {
            $flash[] = card_public($c);
        }
    }
    return deck_public($deck) + ['cards' => $flash, 'quiz' => $quiz];
}

function deck_public(array $d): array
{
    return [
        'id'              => (int) $d['id'],
        'title'           => $d['title'],
        'subject'         => $d['subject'],
        'description'     => $d['description'],
        'color'           => $d['color'],
        'notes'           => $d['notes'],
        'summary'         => $d['summary'],
        'mindmap'         => $d['mindmap_json'] !== '' ? json_decode($d['mindmap_json'], true) : null,
        'cloze'           => json_decode($d['cloze_json'], true) ?: [],
        'source'          => $d['source'],
        'share_token'     => $d['share_token'],
        'created_at'      => $d['created_at'],
        'updated_at'      => $d['updated_at'],
        'last_studied_at' => $d['last_studied_at'],
        'profile'         => deck_profile_decode((string) ($d['profile_json'] ?? '')),
    ];
}

/** Saved study profile (what kind of knowledge the deck holds), or null if none yet. */
function deck_profile_decode(string $json): ?array
{
    $p = $json !== '' ? json_decode($json, true) : null;
    return is_array($p) && isset($p['facts'], $p['concepts'], $p['procedures']) ? $p : null;
}

/**
 * What a deck's profile was computed from. When this changes enough (new title or
 * subject, the deck grew or shrank a lot), the profile is worked out again.
 */
function deck_profile_signature(string $title, string $subject, int $items, int $notesLength): string
{
    return substr(md5(mb_strtolower(trim($title . '|' . $subject)) . '|' . intdiv($items, 8) . '|' . intdiv($notesLength, 4000)), 0, 12);
}

// ---- Input normalisation --------------------------------------------------

/** @return list<array{front:string, back:string, extra:string}> */
function normalize_flash_items($items): array
{
    $out = [];
    foreach (is_array($items) ? $items : [] as $it) {
        if (!is_array($it)) continue;
        $front = clean_text($it['front'] ?? $it['question'] ?? $it['term'] ?? '', 1000);
        $back  = clean_text($it['back'] ?? $it['answer'] ?? $it['definition'] ?? '', 2000);
        if ($front === '' || $back === '') continue;
        $out[] = ['front' => $front, 'back' => $back, 'extra' => clean_text($it['extra'] ?? $it['hint'] ?? '', 500)];
    }
    return $out;
}

/** @return list<array{front:string, back:string, extra:string, choices:list<string>}> */
function normalize_quiz_items($items): array
{
    $out = [];
    foreach (is_array($items) ? $items : [] as $it) {
        if (!is_array($it)) continue;
        $q = clean_text($it['front'] ?? $it['question'] ?? '', 1000);
        $a = clean_text($it['back'] ?? $it['answer'] ?? '', 1000);
        if ($q === '' || $a === '') continue;

        $choices = [];
        foreach (is_array($it['choices'] ?? null) ? $it['choices'] : [] as $ch) {
            $ch = clean_text($ch, 300);
            if ($ch !== '' && !in_array($ch, $choices, true)) {
                $choices[] = $ch;
            }
        }
        $choices = array_slice($choices, 0, 6);
        if ($choices) {
            // The correct answer must be one of the options.
            $match = null;
            foreach ($choices as $ch) {
                if (mb_strtolower($ch) === mb_strtolower($a)) { $match = $ch; break; }
            }
            if ($match === null) {
                $choices[count($choices) > 3 ? 3 : count($choices)] = $a;
                $choices = array_values(array_unique($choices));
            } else {
                $a = $match;
            }
            if (count($choices) < 2) {
                $choices = [];
            }
        }
        $out[] = [
            'front'   => $q,
            'back'    => $a,
            'extra'   => clean_text($it['extra'] ?? $it['explanation'] ?? '', 1000),
            'choices' => $choices,
        ];
    }
    return $out;
}

/** Accepts editor state {nodes, connections} or an AI {tree}. Returns JSON or ''. */
/** Study markers a mind-map node may carry (see assets/js/mindmap.js). */
const MINDMAP_MARKERS = ['⭐', '❓', '⚠️', '✅', '💡', '🔁'];

function normalize_mindmap($m): string
{
    if (!is_array($m)) {
        return '';
    }
    if (isset($m['tree']) && is_array($m['tree'])) {
        $tree = mindmap_clean_tree($m['tree'], 0);
        return $tree ? json_encode(['tree' => $tree], JSON_UNESCAPED_UNICODE) : '';
    }
    $nodes = [];
    $ids = [];
    foreach (array_slice(is_array($m['nodes'] ?? null) ? $m['nodes'] : [], 0, 400) as $n) {
        if (!is_array($n) || !isset($n['id'])) continue;
        $id = is_numeric($n['id']) ? (float) $n['id'] : clean_text($n['id'], 40);
        $text = clean_text($n['text'] ?? '', 300);
        if ($text === '') continue;
        $color = preg_match('/^#[0-9a-fA-F]{3,8}$/', (string) ($n['color'] ?? '')) ? $n['color'] : '#fffdf6';
        $fontColor = preg_match('/^#[0-9a-fA-F]{3,8}$/', (string) ($n['fontColor'] ?? '')) ? $n['fontColor'] : '#1b2a25';
        $accent = preg_match('/^#[0-9a-fA-F]{3,8}$/', (string) ($n['accent'] ?? '')) ? $n['accent'] : '#2f6559';
        $nodes[] = [
            'id' => $id, 'text' => $text,
            'x' => (float) ($n['x'] ?? 0), 'y' => (float) ($n['y'] ?? 0),
            'width' => max(60, min(600, (float) ($n['width'] ?? 140))),
            'height' => max(36, min(400, (float) ($n['height'] ?? 56))),
            'color' => $color, 'fontColor' => $fontColor, 'accent' => $accent,
            'fontSize' => max(8, min(48, (float) ($n['fontSize'] ?? 14))),
            'root' => !empty($n['root']),
            'side' => in_array($n['side'] ?? null, ['left', 'right'], true) ? $n['side'] : null,
        ];
        $node = &$nodes[array_key_last($nodes)];
        if (in_array($n['shape'] ?? '', ['rect', 'pill', 'ellipse', 'note'], true)) $node['shape'] = $n['shape'];
        if (!empty($n['bold'])) $node['bold'] = true;
        if (in_array($n['marker'] ?? '', MINDMAP_MARKERS, true)) $node['marker'] = $n['marker'];
        if (!empty($n['collapsed'])) $node['collapsed'] = true;
        unset($node);
        $ids[(string) $id] = true;
    }
    if (!$nodes) {
        return '';
    }
    $conns = [];
    foreach (array_slice(is_array($m['connections'] ?? null) ? $m['connections'] : [], 0, 800) as $c) {
        if (!is_array($c)) continue;
        $from = $c['from'] ?? null;
        $to = $c['to'] ?? null;
        if ($from === null || $to === null || !isset($ids[(string) $from], $ids[(string) $to])) continue;
        $conn = ['from' => is_numeric($from) ? (float) $from : $from, 'to' => is_numeric($to) ? (float) $to : $to];
        $label = clean_text($c['label'] ?? '', 60);
        if ($label !== '') $conn['label'] = $label;
        $conns[] = $conn;
    }
    $st = is_array($m['style'] ?? null) ? $m['style'] : [];
    $style = [
        'line'   => in_array($st['line'] ?? '', ['curve', 'straight', 'elbow'], true) ? $st['line'] : 'curve',
        'dashed' => !empty($st['dashed']),
        'arrows' => !empty($st['arrows']),
        'bg'     => in_array($st['bg'] ?? '', ['dots', 'grid', 'lined', 'plain'], true) ? $st['bg'] : 'dots',
    ];
    return json_encode(['nodes' => $nodes, 'connections' => $conns, 'style' => $style], JSON_UNESCAPED_UNICODE);
}

function mindmap_clean_tree($node, int $depth): ?array
{
    if (!is_array($node) || $depth > 5) return null;
    $label = clean_text($node['label'] ?? $node['text'] ?? '', 200);
    if ($label === '') return null;
    $children = [];
    foreach (array_slice(is_array($node['children'] ?? null) ? $node['children'] : [], 0, 12) as $child) {
        if ($c = mindmap_clean_tree($child, $depth + 1)) {
            $children[] = $c;
        }
    }
    $out = ['label' => $label];
    if ($children) $out['children'] = $children;
    return $out;
}

/** Cloze passages: each must contain at least one {{answer}} marker. Returns JSON. */
function normalize_cloze($items): string
{
    $out = [];
    foreach (array_slice(is_array($items) ? $items : [], 0, 60) as $it) {
        $text = clean_text(is_array($it) ? ($it['text'] ?? '') : $it, 3000);
        if (!preg_match('/\{\{[^{}]+\}\}/', $text)) continue;
        $id = is_array($it) && !empty($it['id']) ? clean_text($it['id'], 40) : bin2hex(random_bytes(4));
        $out[] = ['id' => $id, 'text' => $text];
    }
    return json_encode($out, JSON_UNESCAPED_UNICODE);
}

// ---- Writes -----------------------------------------------------------------

/** Create a deck with its content. Returns the new deck id. */
function deck_create(int $userId, array $in): int
{
    $pdo = db();
    $title = clean_text($in['title'] ?? '', 120) ?: 'Untitled deck';
    $color = in_array($in['color'] ?? '', DECK_COLORS, true) ? $in['color'] : DECK_COLORS[array_rand(DECK_COLORS)];
    $source = in_array($in['source'] ?? '', ['ai', 'manual', 'import', 'shared'], true) ? $in['source'] : 'manual';

    $pdo->beginTransaction();
    try {
        $pdo->prepare('INSERT INTO decks (user_id, title, subject, description, color, notes, summary, mindmap_json, cloze_json, source)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([
                $userId, $title,
                clean_text($in['subject'] ?? '', 80),
                clean_text($in['description'] ?? '', 500),
                $color,
                clean_text($in['notes'] ?? '', MAX_NOTES_CHARS),
                clean_text($in['summary'] ?? '', 6000),
                normalize_mindmap($in['mindmap'] ?? null),
                normalize_cloze($in['cloze'] ?? []),
                $source,
            ]);
        $deckId = (int) $pdo->lastInsertId();
        cards_insert($userId, $deckId, 'flash', normalize_flash_items($in['cards'] ?? []));
        cards_insert($userId, $deckId, 'quiz', normalize_quiz_items($in['quiz'] ?? []));
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return $deckId;
}

/** Partial update of deck fields. Only keys present in $in are changed. */
function deck_update(int $userId, int $deckId, array $in): void
{
    $sets = [];
    $vals = [];
    $text = ['title' => 120, 'subject' => 80, 'description' => 500, 'notes' => MAX_NOTES_CHARS, 'summary' => 6000];
    foreach ($text as $field => $max) {
        if (array_key_exists($field, $in)) {
            $v = clean_text($in[$field], $max);
            if ($field === 'title' && $v === '') {
                json_error('Give your deck a title.');
            }
            $sets[] = "$field = ?";
            $vals[] = $v;
        }
    }
    if (array_key_exists('color', $in) && in_array($in['color'], DECK_COLORS, true)) {
        $sets[] = 'color = ?';
        $vals[] = $in['color'];
    }
    if (array_key_exists('mindmap', $in)) {
        $sets[] = 'mindmap_json = ?';
        $vals[] = normalize_mindmap($in['mindmap']);
    }
    if (array_key_exists('cloze', $in)) {
        $sets[] = 'cloze_json = ?';
        $vals[] = normalize_cloze($in['cloze']);
    }
    if (!$sets) {
        return;
    }
    $sets[] = 'updated_at = ?';
    $vals[] = now_utc();
    $vals[] = $deckId;
    $vals[] = $userId;
    db()->prepare('UPDATE decks SET ' . implode(', ', $sets) . ' WHERE id = ? AND user_id = ?')->execute($vals);
}

function deck_touch(int $deckId): void
{
    db()->prepare('UPDATE decks SET updated_at = ? WHERE id = ?')->execute([now_utc(), $deckId]);
}

/** Append normalized cards to a deck. Returns the new card ids. */
function cards_insert(int $userId, int $deckId, string $kind, array $items): array
{
    if (!$items) {
        return [];
    }
    $pdo = db();
    $count = $pdo->prepare('SELECT COUNT(*), COALESCE(MAX(position), -1) FROM cards WHERE deck_id = ?');
    $count->execute([$deckId]);
    [$existing, $maxPos] = $count->fetch(PDO::FETCH_NUM);
    if ((int) $existing + count($items) > MAX_CARDS_PER_DECK) {
        json_error('A deck can hold up to ' . MAX_CARDS_PER_DECK . ' cards. Split this into another deck.');
    }
    $stmt = $pdo->prepare('INSERT INTO cards (deck_id, user_id, kind, front, back, extra, choices_json, position)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    $ids = [];
    $pos = (int) $maxPos;
    foreach ($items as $it) {
        $stmt->execute([
            $deckId, $userId, $kind, $it['front'], $it['back'], $it['extra'] ?? '',
            json_encode($it['choices'] ?? [], JSON_UNESCAPED_UNICODE), ++$pos,
        ]);
        $ids[] = (int) $pdo->lastInsertId();
    }
    return $ids;
}

function card_find(int $userId, int $cardId): ?array
{
    $stmt = db()->prepare('SELECT * FROM cards WHERE id = ? AND user_id = ?');
    $stmt->execute([$cardId, $userId]);
    return $stmt->fetch() ?: null;
}

/** Copy a deck (content only, fresh review history) into a user's library. */
function deck_copy(array $deck, int $toUserId, string $source, ?string $title = null): int
{
    $copiedFrom = $source === 'shared' ? (int) $deck['id'] : null;
    $full = db()->prepare('SELECT kind, front, back, extra, choices_json FROM cards WHERE deck_id = ? ORDER BY position, id');
    $full->execute([$deck['id']]);
    $flash = $quiz = [];
    foreach ($full->fetchAll() as $c) {
        $item = ['front' => $c['front'], 'back' => $c['back'], 'extra' => $c['extra'], 'choices' => json_decode($c['choices_json'], true) ?: []];
        if ($c['kind'] === 'quiz') $quiz[] = $item; else $flash[] = $item;
    }
    $id = deck_create($toUserId, [
        'title'       => $title ?? $deck['title'],
        'subject'     => $deck['subject'],
        'description' => $deck['description'],
        'color'       => $deck['color'],
        'notes'       => $deck['notes'],
        'summary'     => $deck['summary'],
        'mindmap'     => $deck['mindmap_json'] !== '' ? json_decode($deck['mindmap_json'], true) : null,
        'cloze'       => json_decode($deck['cloze_json'], true) ?: [],
        'cards'       => $flash,
        'quiz'        => $quiz,
        'source'      => $source,
    ]);
    if ($copiedFrom) {
        db()->prepare('UPDATE decks SET copied_from = ? WHERE id = ?')->execute([$copiedFrom, $id]);
    }
    return $id;
}

/** Id the study page uses for a shared deck a guest is trying (it isn't in anyone's library). */
const SHARED_STUDY_ID = -1;

/**
 * A shared deck, ready for a guest to study without an account: everything the
 * session needs, every card new (the owner's review progress stays private),
 * and nothing saved on the server. Returns [deck, summary] or null.
 */
function shared_deck_for_study(string $token): ?array
{
    if (!preg_match('/^[a-f0-9]{24}$/', $token)) return null;
    $stmt = db()->prepare('SELECT * FROM decks WHERE share_token = ?');
    $stmt->execute([$token]);
    $d = $stmt->fetch();
    if (!$d) return null;
    $rows = db()->prepare('SELECT * FROM cards WHERE deck_id = ? ORDER BY position, id');
    $rows->execute([$d['id']]);
    $flash = $quiz = [];
    foreach ($rows->fetchAll() as $c) {
        $c = array_merge($c, ['id' => 0, 'state' => 0, 'step' => null, 'stability' => null, 'difficulty' => null, 'due_at' => null,
                              'interval_days' => 0, 'reps' => 0, 'lapses' => 0, 'last_reviewed_at' => null]);
        if ($c['kind'] === 'quiz') $quiz[] = card_public($c); else $flash[] = card_public($c);
    }
    $deck = ['id' => SHARED_STUDY_ID, 'shared' => true, 'share_token' => null] + deck_public($d) + ['cards' => $flash, 'quiz' => $quiz];
    $summary = [
        'id' => SHARED_STUDY_ID, 'title' => $d['title'], 'subject' => $d['subject'], 'color' => $d['color'],
        'flash_count' => count($flash), 'quiz_count' => count($quiz), 'due_count' => 0, 'new_count' => count($flash), 'mastered_count' => 0, 'mastery' => 0,
        'has_mindmap' => $d['mindmap_json'] !== '' ? 1 : 0, 'cloze_count' => count($deck['cloze']), 'has_notes' => $d['notes'] !== '' ? 1 : 0,
        'profile' => $deck['profile'], 'shared' => true,
    ];
    return [$deck, $summary];
}

/** How many people copied this deck into their library from its share link. */
function deck_copy_count(int $deckId): int
{
    $stmt = db()->prepare('SELECT COUNT(*) FROM decks WHERE copied_from = ?');
    $stmt->execute([$deckId]);
    return (int) $stmt->fetchColumn();
}

// ---- Stats ----------------------------------------------------------------

/** Minutes between UTC and the user's timezone right now (for day bucketing in SQL). */
function tz_offset_minutes(string $tz): int
{
    try {
        return intdiv((new DateTime('now', new DateTimeZone($tz)))->getOffset(), 60);
    } catch (Throwable $e) {
        return 0;
    }
}

/**
 * Dashboard numbers: streak, today vs goal, activity heatmap, totals, due cards.
 */
function user_stats(int $userId, string $tz, int $days = 119): array
{
    $pdo = db();
    $off = tz_offset_minutes($tz);
    $since = gmdate('Y-m-d H:i:s', time() - ($days + 1) * 86400);

    $activity = [];
    $stmt = $pdo->prepare('SELECT ' . sql_local_date('COALESCE(started_at, completed_at)', $off) . " AS d, SUM(active_sec) AS secs, COUNT(*) AS n
                             FROM study_sessions WHERE user_id = ? AND completed_at >= ? GROUP BY d ORDER BY d");
    $stmt->execute([$userId, $since]);
    foreach ($stmt->fetchAll() as $r) {
        $activity[$r['d']] = ['min' => (int) round($r['secs'] / 60), 'sessions' => (int) $r['n'], 'reviews' => 0];
    }
    $stmt = $pdo->prepare('SELECT ' . sql_local_date('created_at', $off) . " AS d, COUNT(*) AS n FROM reviews
                            WHERE user_id = ? AND created_at >= ? GROUP BY d ORDER BY d");
    $stmt->execute([$userId, $since]);
    foreach ($stmt->fetchAll() as $r) {
        $activity[$r['d']] ??= ['min' => 0, 'sessions' => 0, 'reviews' => 0];
        $activity[$r['d']]['reviews'] = (int) $r['n'];
    }

    $today = gmdate('Y-m-d', time() + $off * 60);
    $isActive = static fn(?array $a) => $a && ($a['min'] > 0 || $a['reviews'] > 0);

    // Streak: consecutive active days ending today (or yesterday, as today isn't over yet).
    $streak = 0;
    $cursor = time() + $off * 60;
    if (!$isActive($activity[$today] ?? null)) {
        $cursor -= 86400;
    }
    while ($isActive($activity[gmdate('Y-m-d', $cursor)] ?? null)) {
        $streak++;
        $cursor -= 86400;
    }

    $best = 0;
    $run = 0;
    for ($i = $days; $i >= 0; $i--) {
        $d = gmdate('Y-m-d', time() + $off * 60 - $i * 86400);
        $run = $isActive($activity[$d] ?? null) ? $run + 1 : 0;
        $best = max($best, $run);
    }

    $week = 0;
    for ($i = 0; $i < 7; $i++) {
        $week += $activity[gmdate('Y-m-d', time() + $off * 60 - $i * 86400)]['min'] ?? 0;
    }

    $totals = $pdo->prepare('SELECT COUNT(*) AS sessions, COALESCE(SUM(active_sec), 0) AS secs FROM study_sessions WHERE user_id = ?');
    $totals->execute([$userId]);
    $t = $totals->fetch();

    $cards = $pdo->prepare(<<<SQL
        SELECT COUNT(*) AS total,
               COALESCE(SUM(CASE WHEN kind = 'flash' AND due_at IS NOT NULL AND due_at <= ? THEN 1 ELSE 0 END), 0) AS due,
               COALESCE(SUM(CASE WHEN kind = 'flash' AND due_at IS NULL THEN 1 ELSE 0 END), 0) AS new,
               COALESCE(SUM(CASE WHEN state = 2 AND stability >= ? THEN 1 ELSE 0 END), 0) AS mastered
          FROM cards WHERE user_id = ?
    SQL);
    $cards->execute([now_utc(), SRS_MASTERED_DAYS, $userId]);
    $c = $cards->fetch();

    $reviewsTotal = $pdo->prepare('SELECT COUNT(*) FROM reviews WHERE user_id = ?');
    $reviewsTotal->execute([$userId]);

    return [
        'today'         => $today,
        'today_min'     => $activity[$today]['min'] ?? 0,
        'today_reviews' => $activity[$today]['reviews'] ?? 0,
        'week_min'      => $week,
        'streak'        => $streak,
        'best_streak'   => $best,
        'activity'      => $activity,
        'sessions'      => (int) $t['sessions'],
        'total_min'     => (int) round($t['secs'] / 60),
        'reviews'       => (int) $reviewsTotal->fetchColumn(),
        'cards'         => (int) $c['total'],
        'due'           => (int) $c['due'],
        'new'           => (int) $c['new'],
        'mastered'      => (int) $c['mastered'],
    ];
}

/**
 * Learning insights for the dashboard. Learners are poor judges of their own
 * learning (they rate massed, fluent study as more effective than it is;
 * Kornell & Bjork, 2008), so these give objective feedback instead.
 */
function user_insights(int $userId, string $tz, array $stats): array
{
    $pdo = db();
    $now = time();
    $retention = (float) get_user_settings($userId)['desired_retention'];
    $fsrs = srs_scheduler();

    // Memory: average predicted recall right now across studied cards.
    $rows = $pdo->prepare('SELECT c.id, c.deck_id, c.front, c.state, c.step, c.stability, c.difficulty, c.last_reviewed_at, c.due_at, c.lapses, c.reps, d.title AS deck_title
                             FROM cards c JOIN decks d ON d.id = c.deck_id
                            WHERE c.user_id = ? AND c.last_reviewed_at IS NOT NULL');
    $rows->execute([$userId]);
    $sum = 0.0;
    $n = $below = 0;
    $struggling = [];
    foreach ($rows->fetchAll() as $r) {
        $p = $fsrs->retrievability(srs_card($r), $now);
        $sum += $p;
        $n++;
        if ($p < $retention) $below++;
        // "Leeches": cards forgotten again and again are usually badly worded or too big.
        if ((int) $r['lapses'] >= 3 || ((int) $r['reps'] >= 5 && (float) $r['difficulty'] >= 8.5)) {
            $struggling[] = ['id' => (int) $r['id'], 'deck_id' => (int) $r['deck_id'], 'front' => $r['front'], 'deck' => $r['deck_title'], 'lapses' => (int) $r['lapses']];
        }
    }
    usort($struggling, fn($a, $b) => $b['lapses'] <=> $a['lapses']);

    // Upcoming reviews per local day (overdue counts toward today).
    $off = tz_offset_minutes($tz);
    $forecast = [];
    $todayLocal = gmdate('Y-m-d', $now + $off * 60);
    for ($i = 0; $i < 7; $i++) {
        $forecast[gmdate('Y-m-d', $now + $off * 60 + $i * 86400)] = 0;
    }
    $due = $pdo->prepare('SELECT ' . sql_local_date('due_at', $off) . " AS d, COUNT(*) AS c FROM cards
                           WHERE user_id = ? AND kind = 'flash' AND due_at IS NOT NULL AND due_at < ? GROUP BY d ORDER BY d");
    $due->execute([$userId, gmdate('Y-m-d H:i:s', $now + 7 * 86400)]);
    foreach ($due->fetchAll() as $r) {
        $key = $r['d'] < $todayLocal ? $todayLocal : $r['d'];
        if (isset($forecast[$key])) $forecast[$key] += (int) $r['c'];
    }

    // Calibration: how often each confidence level was actually right (last 30 days).
    $cal = $pdo->prepare("SELECT confidence, COUNT(*) AS n, SUM(CASE WHEN rating > 1 THEN 1 ELSE 0 END) AS correct FROM reviews
                           WHERE user_id = ? AND confidence IS NOT NULL AND created_at >= ? GROUP BY confidence");
    $cal->execute([$userId, gmdate('Y-m-d H:i:s', $now - 30 * 86400)]);
    $calibration = [];
    foreach ($cal->fetchAll() as $r) {
        $calibration[$r['confidence']] = ['n' => (int) $r['n'], 'pct' => (int) round($r['correct'] / max(1, $r['n']) * 100)];
    }

    // Consistency + cramming check over the last 7 / 14 days.
    $activeDays = 0;
    $week = [];
    for ($i = 0; $i < 14; $i++) {
        $d = gmdate('Y-m-d', $now + $off * 60 - $i * 86400);
        $a = $stats['activity'][$d] ?? null;
        if ($a && ($a['min'] > 0 || $a['reviews'] > 0)) $activeDays++;
        if ($i < 7) $week[] = (int) ($a['min'] ?? 0);
    }
    $weekTotal = array_sum($week);
    $massed = $weekTotal >= 60 && max($week) / max(1, $weekTotal) > 0.7;

    return [
        'memory'      => $n ? (int) round($sum / $n * 100) : null,
        'studied'     => $n,
        'below'       => $below,
        'retention'   => (int) round($retention * 100),
        'forecast'    => $forecast,
        'calibration' => $calibration,
        'active_days' => $activeDays,
        'massed'      => $massed,
        'struggling'  => array_slice($struggling, 0, 5),
    ];
}
