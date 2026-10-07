<?php
/**
 * Decks API.
 *   GET  ?action=list | get&id= | export&id=&format=csv|tsv|json
 *   POST {action: create | update | delete | duplicate | share | import | import_shared}
 */
require_once __DIR__ . '/../includes/config.php';

$user   = require_login_api();
$userId = (int) $user['id'];

// ---- Reads ----------------------------------------------------------------
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $action = $_GET['action'] ?? 'list';

    if ($action === 'list') {
        json_response(['ok' => true, 'decks' => deck_summaries($userId)]);
    }

    if ($action === 'get') {
        $deck = deck_full($userId, (int) ($_GET['id'] ?? 0));
        if (!$deck) json_error("We couldn't find that deck. It may have been deleted.", 404);
        json_response(['ok' => true, 'deck' => $deck]);
    }

    if ($action === 'export_all') {
        // Everything this account owns, as one JSON file (data portability).
        $decks = [];
        foreach (deck_summaries($userId) as $d) {
            $full = deck_full($userId, (int) $d['id']);
            unset($full['share_token']);
            $decks[] = $full;
        }
        $sessions = db()->prepare('SELECT name, mode, status, methods, planned_min, active_sec, tasks_done, tasks_total, cards_reviewed,
                                          correct, incorrect, focus_rating, reflection, started_at, completed_at
                                     FROM study_sessions WHERE user_id = ? ORDER BY completed_at');
        $sessions->execute([$userId]);
        header('Content-Type: application/json; charset=utf-8');
        header('Content-Disposition: attachment; filename="prepsession-export-' . gmdate('Y-m-d') . '.json"');
        echo json_encode([
            'format'      => 'prepsession-export',
            'version'     => 2,
            'exported_at' => now_utc(),
            'account'     => ['username' => $user['username'], 'email' => $user['email'], 'created_at' => $user['created_at']],
            'settings'    => public_settings(get_user_settings($userId)),
            'decks'       => $decks,
            'sessions'    => $sessions->fetchAll(),
        ], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
        exit;
    }

    if ($action === 'export') {
        $deck = deck_full($userId, (int) ($_GET['id'] ?? 0));
        if (!$deck) json_error("We couldn't find that deck. It may have been deleted.", 404);
        $format = $_GET['format'] ?? 'csv';
        $slug = trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($deck['title'])) ?? 'deck', '-') ?: 'deck';

        if ($format === 'json') {
            unset($deck['id'], $deck['share_token']);
            header('Content-Type: application/json; charset=utf-8');
            header("Content-Disposition: attachment; filename=\"$slug.prepsession.json\"");
            echo json_encode(['format' => 'prepsession-deck', 'version' => 2, 'deck' => $deck], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
            exit;
        }

        // CSV (Excel/Google Sheets) or TSV (Anki / Quizlet import: "front<TAB>back").
        $tsv = $format === 'tsv';
        header('Content-Type: ' . ($tsv ? 'text/tab-separated-values' : 'text/csv') . '; charset=utf-8');
        header("Content-Disposition: attachment; filename=\"$slug." . ($tsv ? 'txt' : 'csv') . '"');
        $out = fopen('php://output', 'w');
        if (!$tsv) {
            fwrite($out, "\xEF\xBB\xBF"); // BOM so Excel reads UTF-8
            fputcsv($out, ['type', 'front', 'back', 'extra', 'choices'], ',', '"', '');
        }
        foreach (array_merge($deck['cards'], $deck['quiz']) as $c) {
            if ($tsv) {
                $clean = static fn($s) => str_replace(["\t", "\r\n", "\n"], [' ', '<br>', '<br>'], $s);
                fwrite($out, $clean($c['front']) . "\t" . $clean($c['back']) . "\n");
            } else {
                fputcsv($out, [$c['kind'], $c['front'], $c['back'], $c['extra'], implode(' | ', $c['choices'])], ',', '"', '');
            }
        }
        fclose($out);
        exit;
    }

    json_error('Unknown action.');
}

// ---- Writes ---------------------------------------------------------------
$body   = require_post_csrf();
$action = (string) ($body['action'] ?? '');

switch ($action) {
    case 'create':
        $id = deck_create($userId, $body);
        json_response(['ok' => true, 'id' => $id, 'deck' => deck_full($userId, $id)]);

    case 'update':
        $id = (int) ($body['id'] ?? 0);
        deck_or_404($userId, $id);
        if (!is_array($body['fields'] ?? null)) json_error('Nothing to update.');
        deck_update($userId, $id, $body['fields']);
        json_response(['ok' => true, 'deck' => deck_public(deck_find($userId, $id))]);

    case 'delete':
        $id = (int) ($body['id'] ?? 0);
        db()->prepare('DELETE FROM decks WHERE id = ? AND user_id = ?')->execute([$id, $userId]);
        json_response(['ok' => true]);

    case 'duplicate':
        $deck = deck_or_404($userId, (int) ($body['id'] ?? 0));
        $newId = deck_copy($deck, $userId, $deck['source'], mb_substr($deck['title'] . ' (copy)', 0, 120));
        json_response(['ok' => true, 'id' => $newId]);

    case 'share':
        $deck = deck_or_404($userId, (int) ($body['id'] ?? 0));
        if (!empty($body['enabled'])) {
            $token = $deck['share_token'] ?: bin2hex(random_bytes(12));
            db()->prepare('UPDATE decks SET share_token = ? WHERE id = ?')->execute([$token, $deck['id']]);
            json_response(['ok' => true, 'url' => app_url('shared.php?t=' . $token)]);
        }
        db()->prepare('UPDATE decks SET share_token = NULL WHERE id = ?')->execute([$deck['id']]);
        json_response(['ok' => true, 'url' => null]);

    case 'import_shared':
        $stmt = db()->prepare('SELECT * FROM decks WHERE share_token = ?');
        $stmt->execute([(string) ($body['token'] ?? '')]);
        $shared = $stmt->fetch();
        if (!$shared) json_error('This shared deck is no longer available.', 404);
        $newId = deck_copy($shared, $userId, 'shared');
        json_response(['ok' => true, 'id' => $newId]);

    case 'import':
        $parsed = parse_import((string) ($body['text'] ?? ''));
        if (!$parsed['cards'] && !$parsed['quiz']) {
            json_error('No cards found. Put one card per line as "front<TAB>back", "front, back", or "front - back".', 422);
        }
        $id = deck_create($userId, [
            'title'   => $body['title'] ?? 'Imported deck',
            'subject' => $body['subject'] ?? '',
            'cards'   => $parsed['cards'],
            'quiz'    => $parsed['quiz'],
            'source'  => 'import',
        ]);
        json_response(['ok' => true, 'id' => $id, 'count' => count($parsed['cards']) + count($parsed['quiz'])]);
}

json_error('Unknown action.');

/**
 * Parse pasted cards: Quizlet/Anki exports (tab-separated), CSV (incl. our own
 * export with a type column), or "front - back" / "front: back" lines.
 */
function parse_import(string $text): array
{
    $text = to_utf8_basic($text);
    $lines = preg_split('/\r\n|\r|\n/', trim($text)) ?: [];
    $cards = [];
    $quiz = [];

    // Our own CSV export: header "type,front,back,extra,choices".
    if ($lines && str_starts_with(strtolower(trim($lines[0], "\xEF\xBB\xBF ")), 'type,front,back')) {
        $fh = fopen('php://memory', 'r+');
        fwrite($fh, $text);
        rewind($fh);
        fgetcsv($fh, null, ',', '"', '');
        while (($row = fgetcsv($fh, null, ',', '"', '')) !== false) {
            if (count($row) < 3) continue;
            $item = ['front' => $row[1], 'back' => $row[2], 'extra' => $row[3] ?? ''];
            if (($row[0] ?? '') === 'quiz') {
                $item['choices'] = array_filter(array_map('trim', explode('|', $row[4] ?? '')));
                $quiz[] = $item;
            } else {
                $cards[] = $item;
            }
        }
        fclose($fh);
        return ['cards' => normalize_flash_items($cards), 'quiz' => normalize_quiz_items($quiz)];
    }

    foreach ($lines as $line) {
        $line = trim($line);
        if ($line === '') continue;
        $pair = null;
        if (str_contains($line, "\t")) {
            $pair = explode("\t", $line, 2);
        } elseif (preg_match('/^(.+?)\s+[-\x{2013}\x{2014}]\s+(.+)$/u', $line, $m)) {
            $pair = [$m[1], $m[2]];
        } elseif (preg_match('/^([^:]{1,120}):\s+(.+)$/u', $line, $m)) {
            $pair = [$m[1], $m[2]];
        } elseif (str_contains($line, ',')) {
            $row = str_getcsv($line, ',', '"', '');
            if (count($row) >= 2) $pair = [$row[0], implode(', ', array_slice($row, 1))];
        }
        if ($pair) {
            $cards[] = ['front' => str_replace('<br>', "\n", $pair[0]), 'back' => str_replace('<br>', "\n", $pair[1])];
        }
    }
    return ['cards' => normalize_flash_items($cards), 'quiz' => []];
}

function to_utf8_basic(string $s): string
{
    return mb_check_encoding($s, 'UTF-8') ? $s : mb_convert_encoding($s, 'UTF-8', 'Windows-1252');
}
