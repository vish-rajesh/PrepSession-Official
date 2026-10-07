<?php
/**
 * AI API (Gemini, server-side).
 *   GET  ?action=status
 *   POST multipart {action: generate, notes, outputs[], amount, difficulty, focus, files[]}
 *   POST JSON {action: more | recall | feynman | feynman_followup | explain | grade | fix_card
 *              | elaborate_check | contrast | spot_error | sketch_feedback | worked
 *              | hints | check | why_wrong | variants | tutor | debrief}
 */
require_once __DIR__ . '/../includes/config.php';
require_once __DIR__ . '/../includes/ai_tasks.php';
require_once __DIR__ . '/../includes/extract.php';

$user   = require_login_api();
$userId = (int) $user['id'];

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    json_response([
        'ok'         => true,
        'configured' => ai_configured(),
        'remaining'  => ai_quota_remaining($userId),
        'limit'      => ai_daily_limit($userId),
    ]);
}

// An oversized multipart upload arrives with empty $_POST/$_FILES (post_max_size).
if (empty($_POST) && empty($_FILES) && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 0
    && str_starts_with((string) ($_SERVER['CONTENT_TYPE'] ?? ''), 'multipart/')) {
    json_error('Those files are too big to upload together. Try fewer or smaller files.', 413);
}

$body   = require_post_csrf();
$action = (string) ($body['action'] ?? '');

// AI calls can take a while: release the session lock so the user's other tabs keep working.
session_write_close();
set_time_limit(200);

try {
    switch ($action) {
        case 'generate':
            $notes = clean_text($body['notes'] ?? '', UPLOAD_MAX_TEXT_CHARS);
            $upload = extract_uploads($_FILES['files'] ?? []);
            $text = trim($notes . ($upload['text'] !== '' ? "\n\n" . $upload['text'] : ''));
            if ($text === '' && !$upload['parts']) {
                json_error('Add some notes or upload a file first.', 422);
            }
            if ($text !== '' && !$upload['parts'] && mb_strlen($text) < 80) {
                json_error('Those notes are very short. Add a bit more detail so the AI has something to work with.', 422);
            }
            $outputs = $body['outputs'] ?? [];
            if (is_string($outputs)) $outputs = array_filter(explode(',', $outputs));
            $preview = ai_generate_deck($userId, [
                'outputs'    => $outputs,
                'amount'     => (string) ($body['amount'] ?? 'standard'),
                'difficulty' => (string) ($body['difficulty'] ?? 'standard'),
                'focus'      => (string) ($body['focus'] ?? ''),
            ], $text, $upload['parts']);

            // Keep the student's own text as the deck notes; append the AI transcript of any PDFs/images.
            $preview['notes'] = trim($text . ($preview['notes'] !== '' ? "\n\n" . $preview['notes'] : ''));
            $title = clean_text($body['title'] ?? '', 120);
            if ($title !== '') $preview['title'] = $title;
            json_response(['ok' => true, 'preview' => $preview, 'files' => $upload['files'], 'remaining' => ai_quota_remaining($userId),
                'trial_left' => user_is_verified($user) ? null : ai_trial_left($userId)]);

        case 'more':
            $deck = deck_full($userId, (int) ($body['deck_id'] ?? 0));
            if (!$deck) json_error("We couldn't find that deck. It may have been deleted.", 404);
            $kind = in_array($body['kind'] ?? '', ['flash', 'quiz', 'cloze', 'mindmap'], true) ? $body['kind'] : 'flash';
            $existing = match ($kind) {
                // Mind maps only use these as source material when the deck has no notes.
                'mindmap' => array_map(fn($c) => $c['front'] . ': ' . $c['back'], array_merge($deck['cards'], $deck['quiz'])),
                'quiz'  => array_column($deck['quiz'], 'front'),
                'cloze' => array_column($deck['cloze'], 'text'),
                default => array_column($deck['cards'], 'front'),
            };
            $items = ai_generate_more($userId, $deck, $kind, (int) ($body['count'] ?? 10), $existing);
            json_response(['ok' => true, 'items' => $items, 'remaining' => ai_quota_remaining($userId)]);

        case 'recall':
            $recall = clean_text($body['recall'] ?? '', 20000);
            $source = deck_source_text($userId, $body);
            if (mb_strlen($recall) < 10) json_error('Write down what you remember first.', 422);
            if ($source === '') json_error('There are no notes to compare against. Paste your original notes first.', 422);
            json_response(['ok' => true, 'result' => ai_analyze_recall($userId, $source, $recall), 'remaining' => ai_quota_remaining($userId)]);

        case 'feynman':
            $concept = clean_text($body['concept'] ?? '', 200);
            $explanation = clean_text($body['explanation'] ?? '', 12000);
            if ($concept === '') json_error('Pick a concept to explain.', 422);
            if (mb_strlen($explanation) < 40) json_error('Write a few sentences explaining it first.', 422);
            $source = deck_source_text($userId, $body);
            json_response(['ok' => true, 'result' => ai_feynman($userId, $concept, $explanation, $source), 'remaining' => ai_quota_remaining($userId)]);

        case 'explain':
            $front = clean_text($body['front'] ?? '', 1000);
            $back = clean_text($body['back'] ?? '', 2000);
            if (!empty($body['card_id'])) {
                $card = card_find($userId, (int) $body['card_id']);
                if (!$card) json_error("We couldn't find that card. It may have been deleted.", 404);
                $front = $card['front'];
                $back = $card['back'];
                $body['deck_id'] = $card['deck_id'];
            }
            if ($front === '' || $back === '') json_error('Nothing to explain.', 422);
            $context = deck_source_text($userId, $body, 20000);
            json_response(['ok' => true, 'result' => ai_explain_card($userId, $front, $back, $context), 'remaining' => ai_quota_remaining($userId)]);

        case 'fix_card':
            $card = card_find($userId, (int) ($body['card_id'] ?? 0));
            if (!$card) json_error("We couldn't find that card. It may have been deleted.", 404);
            $context = deck_source_text($userId, ['deck_id' => $card['deck_id']], 20000);
            json_response(['ok' => true, 'result' => ai_fix_card($userId, $card['front'], $card['back'], $context), 'remaining' => ai_quota_remaining($userId)]);

        case 'feynman_followup':
            $concept = clean_text($body['concept'] ?? '', 200);
            $explanation = clean_text($body['explanation'] ?? '', 12000);
            $history = is_array($body['history'] ?? null) ? array_values(array_filter($body['history'], 'is_array')) : [];
            if ($concept === '' || !$history) json_error('Nothing to follow up on yet.', 422);
            $last = end($history);
            if (mb_strlen(trim((string) ($last['a'] ?? ''))) < 3) json_error('Type an answer to the question first.', 422);
            $source = deck_source_text($userId, $body);
            json_response(['ok' => true, 'result' => ai_feynman_followup($userId, $concept, $explanation, $history, $source), 'remaining' => ai_quota_remaining($userId)]);

        case 'elaborate_check':
            $type = in_array($body['type'] ?? '', ['why', 'connect', 'example'], true) ? $body['type'] : 'why';
            $front = clean_text($body['front'] ?? '', 1000);
            $back = clean_text($body['back'] ?? '', 2000);
            $response = clean_text($body['response'] ?? '', 4000);
            if ($front === '' || $back === '') json_error('Nothing to check.', 422);
            if (mb_strlen($response) < 10) json_error('Write a sentence or two first.', 422);
            $source = deck_source_text($userId, $body, 30000);
            json_response(['ok' => true, 'result' => ai_elaborate_check($userId, $type, $front, $back,
                clean_text($body['related_front'] ?? '', 1000), clean_text($body['related_back'] ?? '', 2000), $response, $source),
                'remaining' => ai_quota_remaining($userId)]);

        case 'contrast':
            $concepts = array_slice(ai_string_list(is_array($body['concepts'] ?? null) ? $body['concepts'] : [], 3, 80), 0, 3);
            if (count($concepts) === 1) $concepts = [];
            json_response(['ok' => true, 'result' => ai_contrast($userId, study_material($userId, $body), $concepts), 'remaining' => ai_quota_remaining($userId)]);

        case 'spot_error':
            json_response(['ok' => true, 'result' => ai_spot_error($userId, study_material($userId, $body), (int) ($body['count'] ?? 3)), 'remaining' => ai_quota_remaining($userId)]);

        case 'sketch_feedback':
            $concept = clean_text($body['concept'] ?? '', 200);
            if ($concept === '') json_error('Say what you drew first.', 422);
            if (!preg_match('#^data:(image/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$#', (string) ($body['image'] ?? ''), $m)) {
                json_error('The drawing could not be read. Try again.', 422);
            }
            $bin = base64_decode($m[2], true);
            if ($bin === false || strlen($bin) > 4 * 1024 * 1024) json_error('The drawing is too large to send.', 413);
            $info = @getimagesizefromstring($bin);
            if (!$info || $info[0] > 5000 || $info[1] > 5000 || $info['mime'] !== $m[1]) json_error('The drawing could not be read. Try again.', 422);
            $source = study_material($userId, $body, 30000, false);
            json_response(['ok' => true, 'result' => ai_sketch_feedback($userId, $concept, $m[1], base64_encode($bin), $source), 'remaining' => ai_quota_remaining($userId)]);

        case 'worked':
            json_response(['ok' => true, 'result' => ai_worked_examples($userId, study_material($userId, $body), clean_text($body['topic'] ?? '', 200)), 'remaining' => ai_quota_remaining($userId)]);

        case 'profile':
            // A deck's study profile is worked out once and saved; it's redone only when
            // the deck changes a lot (see deck_profile_signature).
            $deck = deck_full($userId, (int) ($body['deck_id'] ?? 0));
            if (!$deck) json_error("We couldn't find that deck. It may have been deleted.", 404);
            $sig = deck_profile_signature($deck['title'], $deck['subject'], count($deck['cards']) + count($deck['quiz']), mb_strlen($deck['notes']));
            if ($deck['profile'] && ($deck['profile']['sig'] ?? '') === $sig) {
                json_response(['ok' => true, 'profile' => $deck['profile'], 'cached' => true]);
            }
            if (!$deck['cards'] && !$deck['quiz'] && trim($deck['notes'] . $deck['summary']) === '') json_error('This deck is empty. Add notes or a few cards first.', 422);
            $profile = ai_study_profile($userId, $deck) + ['sig' => $sig];
            db()->prepare('UPDATE decks SET profile_json = ? WHERE id = ? AND user_id = ?')
                ->execute([json_encode($profile, JSON_UNESCAPED_UNICODE), $deck['id'], $userId]);
            json_response(['ok' => true, 'profile' => $profile, 'remaining' => ai_quota_remaining($userId)]);

        case 'hints':
            // Cached on the card: a card's hints cost one AI call, ever (cleared when the card is edited).
            $card = !empty($body['card_id']) ? card_find($userId, (int) $body['card_id']) : null;
            if ($card && $card['hints']) {
                $cached = json_decode($card['hints'], true);
                if (is_array($cached) && $cached) json_response(['ok' => true, 'hints' => $cached, 'cached' => true, 'remaining' => ai_quota_remaining($userId)]);
            }
            $front = $card ? $card['front'] : clean_text($body['front'] ?? '', 1000);
            $back = $card ? $card['back'] : clean_text($body['back'] ?? '', 2000);
            if ($front === '' || $back === '') json_error('Nothing to hint at.', 422);
            $hints = ai_card_hints($userId, $front, $back, deck_source_text($userId, $card ? ['deck_id' => $card['deck_id']] : $body, 12000));
            if ($card && $hints) db()->prepare('UPDATE cards SET hints = ? WHERE id = ?')->execute([json_encode($hints, JSON_UNESCAPED_UNICODE), $card['id']]);
            json_response(['ok' => true, 'hints' => $hints, 'remaining' => ai_quota_remaining($userId)]);

        case 'check':
            $card = !empty($body['card_id']) ? card_find($userId, (int) $body['card_id']) : null;
            $front = $card ? $card['front'] : clean_text($body['front'] ?? '', 1000);
            $back = $card ? $card['back'] : clean_text($body['back'] ?? '', 2000);
            $given = clean_text($body['given'] ?? '', 2000);
            if ($front === '' || $back === '' || $given === '') json_error('Nothing to check.', 422);
            json_response(['ok' => true, 'result' => ai_check_recall($userId, $front, $back, $given), 'remaining' => ai_quota_remaining($userId)]);

        case 'why_wrong':
            $card = !empty($body['card_id']) ? card_find($userId, (int) $body['card_id']) : null;
            $question = $card ? $card['front'] : clean_text($body['question'] ?? '', 1000);
            $correct = $card ? $card['back'] : clean_text($body['correct'] ?? '', 500);
            $choices = $card ? (json_decode($card['choices_json'], true) ?: []) : ai_string_list($body['choices'] ?? [], 6, 300);
            $chosen = clean_text($body['chosen'] ?? '', 500);
            if ($question === '' || $correct === '' || $chosen === '') json_error('Nothing to explain.', 422);
            $context = deck_source_text($userId, $card ? ['deck_id' => $card['deck_id']] : $body, 15000);
            json_response(['ok' => true, 'result' => ai_why_wrong($userId, $question, ai_string_list($choices, 6, 300), $chosen, $correct, $card ? (string) $card['extra'] : clean_text($body['explanation'] ?? '', 600), $context), 'remaining' => ai_quota_remaining($userId)]);

        case 'variants':
            $cards = [];
            foreach (array_slice(array_map('intval', is_array($body['card_ids'] ?? null) ? $body['card_ids'] : []), 0, 8) as $id) {
                if ($c = card_find($userId, $id)) $cards[] = ['id' => (int) $c['id'], 'front' => $c['front'], 'back' => $c['back'], 'deck_id' => (int) $c['deck_id']];
            }
            if (!$cards) json_error('There are no missed cards to test again.', 422);
            $context = study_material($userId, ['deck_ids' => array_values(array_unique(array_column($cards, 'deck_id')))], 20000, false);
            json_response(['ok' => true, 'items' => ai_variants($userId, $cards, $context), 'remaining' => ai_quota_remaining($userId)]);

        case 'tutor':
            $message = clean_text($body['message'] ?? '', 1500);
            if (mb_strlen($message) < 2) json_error('Ask the tutor something first.', 422);
            $mode = ($body['mode'] ?? '') === 'explain' ? 'explain' : 'socratic';
            $material = study_material($userId, $body, 40000, false);
            $current = '';
            if (is_array($body['card'] ?? null)) {
                $f = clean_text($body['card']['front'] ?? '', 600);
                $b = !empty($body['card']['revealed']) ? clean_text($body['card']['back'] ?? '', 800) : '';
                if ($f !== '') $current = "Question: $f" . ($b !== '' ? "
Answer (already shown to the student): $b" : "
(The student has not seen the answer yet.)");
            }
            json_response(['ok' => true, 'result' => ai_tutor($userId, $mode, $material, is_array($body['history'] ?? null) ? $body['history'] : [], $message, $current), 'remaining' => ai_quota_remaining($userId)]);

        case 'debrief':
            $summary = session_debrief_data($userId, (int) ($body['session_id'] ?? 0));
            if ($summary === null) json_error("We couldn't find that study session.", 404);
            json_response(['ok' => true, 'result' => ai_session_debrief($userId, $summary), 'remaining' => ai_quota_remaining($userId)]);

        case 'grade':
            $q = clean_text($body['question'] ?? '', 1000);
            $expected = clean_text($body['expected'] ?? '', 1000);
            $given = clean_text($body['given'] ?? '', 1000);
            if ($q === '' || $expected === '' || $given === '') json_error('Missing answer to grade.', 422);
            json_response(['ok' => true, 'result' => ai_grade_answer($userId, $q, $expected, $given), 'remaining' => ai_quota_remaining($userId)]);
    }
} catch (AiException $e) {
    json_error($e->getMessage(), $e->status);
}

json_error('Unknown action.');

/** The study text to ground feedback in: explicit source, else the deck's notes/summary. */
function deck_source_text(int $userId, array $body, int $max = 60000): string
{
    $source = clean_text($body['source'] ?? '', $max);
    if ($source !== '') return $source;
    if (!empty($body['deck_id']) && ($deck = deck_find($userId, (int) $body['deck_id']))) {
        return mb_substr(trim($deck['notes']) !== '' ? $deck['notes'] : $deck['summary'], 0, $max);
    }
    return '';
}

/**
 * Study material for the generative methods: the notes (or summary) of every
 * deck in the session, plus its cards, so decks without notes still work.
 * Throws a 422 if there's nothing to work from (unless $required is false).
 */
function study_material(int $userId, array $body, int $max = 50000, bool $required = true): string
{
    $ids = array_map('intval', is_array($body['deck_ids'] ?? null) ? $body['deck_ids'] : []);
    if (!empty($body['deck_id'])) array_unshift($ids, (int) $body['deck_id']);
    $out = [];
    foreach (array_slice(array_values(array_unique(array_filter($ids))), 0, 6) as $id) {
        $deck = deck_full($userId, $id);
        if (!$deck) continue;
        $text = trim($deck['notes']) !== '' ? $deck['notes'] : $deck['summary'];
        $cards = array_map(fn($c) => '- ' . $c['front'] . ' → ' . $c['back'], array_slice(array_merge($deck['cards'], $deck['quiz']), 0, 150));
        $out[] = '## ' . $deck['title'] . "\n" . trim($text) . ($cards ? "\n\nCards:\n" . implode("\n", $cards) : '');
    }
    $material = mb_substr(trim(implode("\n\n", $out)), 0, $max);
    if ($required && mb_strlen($material) < 40) {
        json_error('This deck has too little material to work from. Add notes or a few cards first.', 422);
    }
    return $material;
}

/**
 * A compact, factual account of one study session for the AI debrief:
 * methods and time, accuracy, missed cards, confident mistakes, tool scores.
 */
function session_debrief_data(int $userId, int $sessionId): ?string
{
    $stmt = db()->prepare('SELECT s.*, d.title AS deck_title FROM study_sessions s LEFT JOIN decks d ON d.id = s.deck_id WHERE s.id = ? AND s.user_id = ?');
    $stmt->execute([$sessionId, $userId]);
    $s = $stmt->fetch();
    if (!$s) return null;
    $stats = json_decode($s['stats_json'] ?? '{}', true) ?: [];
    $lines = [];
    $lines[] = 'Deck: ' . ($s['deck_title'] ?: 'mixed / spaced review') . ' · active minutes: ' . round(((int) $s['active_sec']) / 60) . ' of ' . (int) $s['planned_min'] . ' planned';
    if (trim((string) $s['goal']) !== '') $lines[] = 'Goal set at the start: ' . $s['goal'] . ($s['goal_met'] ? ' (student says: ' . $s['goal_met'] . ')' : '');
    $lines[] = 'Answers: ' . (int) $s['correct'] . ' correct, ' . (int) $s['incorrect'] . ' incorrect, ' . (int) $s['cards_reviewed'] . ' cards reviewed';
    if (is_array($stats['methods'] ?? null)) {
        $m = [];
        foreach ($stats['methods'] as $k => $sec) if (is_numeric($sec) && $sec > 30) $m[] = $k . ' ' . round($sec / 60) . 'm';
        if ($m) $lines[] = 'Time by method: ' . implode(', ', $m);
    }
    foreach (['typed' => 'Typed answers', 'elaborate' => 'Elaboration', 'contrast' => 'Contrast', 'spoterror' => 'Spot the error', 'sketch' => 'Sketch', 'worked' => 'Worked examples', 'warmup' => 'Warm-up', 'pretest' => 'Pre-test', 'mock' => 'Mock exam', 'exit' => 'Wrap-up', 'hints' => 'Hints used', 'variants' => 'Re-test from a new angle'] as $k => $label) {
        if (isset($stats[$k]) && (is_array($stats[$k]) || is_numeric($stats[$k]))) $lines[] = $label . ': ' . mb_substr(json_encode($stats[$k], JSON_UNESCAPED_UNICODE), 0, 300);
    }
    $r = db()->prepare("SELECT c.front, c.back, c.kind, r.rating, r.confidence FROM reviews r JOIN cards c ON c.id = r.card_id
                         WHERE r.session_id = ? AND r.user_id = ? ORDER BY r.id LIMIT 400");
    $r->execute([$sessionId, $userId]);
    $missed = $confident = $hard = [];
    foreach ($r->fetchAll() as $row) {
        $item = mb_substr($row['front'], 0, 140) . ' → ' . mb_substr($row['back'], 0, 140);
        if ((int) $row['rating'] === 1) {
            $missed[$item] = ($missed[$item] ?? 0) + 1;
            if ($row['confidence'] === 'sure') $confident[$item] = true;
        } elseif ((int) $row['rating'] === 2) {
            $hard[$item] = true;
        }
    }
    arsort($missed);
    if ($missed) $lines[] = "Missed (times):\n" . implode("\n", array_map(fn($k, $v) => "- $k ($v)", array_slice(array_keys($missed), 0, 25), array_slice(array_values($missed), 0, 25)));
    if ($confident) $lines[] = "Confident mistakes (said 'sure', got it wrong):\n- " . implode("\n- ", array_slice(array_keys($confident), 0, 10));
    if ($hard) $lines[] = "Recalled only with effort:\n- " . implode("\n- ", array_slice(array_keys($hard), 0, 15));
    if (!$missed && !$hard && !(int) $s['incorrect']) $lines[] = 'No misses recorded.';
    return implode("\n", $lines);
}
