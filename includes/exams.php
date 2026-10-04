<?php
/**
 * Exams: a date + the decks it covers → a spaced study plan, an exam-day
 * readiness forecast, exam-aware card scheduling, and a calendar export.
 *
 * The research behind it:
 *  - The best gap between study sessions depends on how far away the test is:
 *    roughly 10–20% of the remaining time (Cepeda et al., 2008, Psychological
 *    Science). The plan uses gaps of ~15% of the days left, so sessions are
 *    weekly when the exam is far away and daily in the final stretch.
 *  - Recalling material in several spaced sessions beats the same practice in
 *    one sitting (successive relearning; Rawson & Dunlosky), so every plan has
 *    at least three sessions when time allows, the last one the day before.
 *  - Sleep between study sessions consolidates learning (Mazza et al., 2016):
 *    one session per day, and a final review the day before, not the night of.
 *  - "If-then" plans that fix when and where you'll act roughly double
 *    follow-through (Gollwitzer & Sheeran, 2006, d = 0.65) → time + place +
 *    calendar export.
 *  - Each day gets a session type: learning sessions while there are new cards,
 *    then review and deep-understanding days, with mock exams (practice tests
 *    under test conditions; Agarwal et al., 2014 found they also cut test
 *    nerves) in the second half, one two sessions out, and a light review the
 *    day before.
 */

declare(strict_types=1);

const EXAM_GAP_RATIO = 0.15;

function exam_find(int $userId, int $examId): ?array
{
    $stmt = db()->prepare('SELECT * FROM exams WHERE id = ? AND user_id = ?');
    $stmt->execute([$examId, $userId]);
    return $stmt->fetch() ?: null;
}

function user_tz(int $userId): string
{
    $tz = get_user_settings($userId)['timezone'] ?? 'UTC';
    try {
        new DateTimeZone($tz);
        return $tz;
    } catch (Throwable $e) {
        return 'UTC';
    }
}

function local_today(string $tz): DateTimeImmutable
{
    return new DateTimeImmutable('today', new DateTimeZone($tz));
}

/** Calendar days from today (user's time zone) until the exam date. */
function exam_days_left(string $examDate, string $tz): int
{
    $today = local_today($tz);
    $exam = DateTimeImmutable::createFromFormat('!Y-m-d', $examDate, new DateTimeZone($tz));
    return $exam ? (int) $today->diff($exam)->format('%r%a') : 0;
}

/** Unix timestamp of a local date + time. */
function local_ts(string $date, string $time, string $tz): int
{
    $dt = DateTimeImmutable::createFromFormat('!Y-m-d H:i', $date . ' ' . $time, new DateTimeZone($tz));
    return $dt ? $dt->getTimestamp() : time();
}

function exam_deck_ids(array $exam): array
{
    return array_values(array_filter(array_map('intval', json_decode($exam['deck_ids'], true) ?: [])));
}

/**
 * Exam-day readiness: FSRS's predicted recall for each card at 9am on exam
 * day if you did no more studying. Never-studied cards count as 0.
 */
function exam_readiness(int $userId, array $exam, string $tz): array
{
    $deckIds = exam_deck_ids($exam);
    $empty = ['readiness' => 0, 'coverage' => 0, 'cards' => 0, 'new' => 0, 'at_risk' => 0, 'due' => 0, 'weak' => []];
    if (!$deckIds) {
        return $empty;
    }
    $in = implode(',', array_fill(0, count($deckIds), '?'));
    $stmt = db()->prepare("SELECT c.*, d.title AS deck_title FROM cards c JOIN decks d ON d.id = c.deck_id
                            WHERE c.user_id = ? AND c.deck_id IN ($in)");
    $stmt->execute([$userId, ...$deckIds]);
    $rows = $stmt->fetchAll();
    if (!$rows) {
        return $empty;
    }

    $fsrs = srs_scheduler();
    $examTs = local_ts($exam['exam_date'], '09:00', $tz);
    $now = time();
    $sum = 0.0;
    $studied = $atRisk = $due = 0;
    $weak = [];
    foreach ($rows as $r) {
        $card = srs_card($r);
        if ($card['last_review'] === null || $card['stability'] === null) {
            $p = 0.0;
        } else {
            $studied++;
            $p = $fsrs->forgettingCurve(max(0, intdiv($examTs - $card['last_review'], 86400)), $card['stability']);
            $weak[] = ['id' => (int) $r['id'], 'front' => $r['front'], 'deck' => $r['deck_title'], 'recall' => round($p, 3)];
        }
        if ($p < 0.8) $atRisk++;
        if ($r['due_at'] !== null && srs_ts($r['due_at']) <= $now) $due++;
        $sum += $p;
    }
    usort($weak, fn($a, $b) => $a['recall'] <=> $b['recall']);
    return [
        'readiness' => (int) round($sum / count($rows) * 100),
        'coverage'  => (int) round($studied / count($rows) * 100),
        'cards'     => count($rows),
        'new'       => count($rows) - $studied,
        'at_risk'   => $atRisk,
        'due'       => $due,
        'weak'      => array_slice($weak, 0, 6),
    ];
}

/**
 * Day offsets (0 = today) for study sessions before an exam N days away.
 *
 * Each gap is ~15% of the time remaining (Cepeda et al., 2008), clamped to
 * 1–7 days: the second session comes within 2 days so freshly learned cards
 * are consolidated (FSRS gives a new "Good" card ~2 days of stability), and no
 * gap exceeds a week so due cards never pile up. Between sessions, a few
 * minutes of due-card review keeps individual cards on schedule. The plan
 * always ends with the day before the exam.
 */
function exam_plan_offsets(int $daysLeft): array
{
    if ($daysLeft <= 0) {
        return [];
    }
    $days = [];
    $d = 0;
    while ($d < $daysLeft) {
        $days[] = $d;
        $gap = (int) round(EXAM_GAP_RATIO * ($daysLeft - $d), 0, PHP_ROUND_HALF_EVEN);
        $gap = max(1, min(count($days) === 1 ? 2 : 7, $gap));
        $d += $gap;
    }
    if (end($days) !== $daysLeft - 1) {
        $days[] = $daysLeft - 1;
    }
    // At least three spaced sessions when there's room (successive relearning).
    if (count($days) < 3 && $daysLeft >= 3) {
        $days = [0, intdiv($daysLeft - 1, 2), $daysLeft - 1];
    }
    return array_values(array_unique($days));
}

/**
 * The study plan from today until the exam.
 *
 * @param array $readiness from exam_readiness()
 * @param array $doneDates local dates (Y-m-d) with a finished session for this exam
 */
function exam_plan(array $exam, string $tz, array $readiness, array $doneDates = []): array
{
    $daysLeft = exam_days_left($exam['exam_date'], $tz);
    $offsets = exam_plan_offsets($daysLeft);
    $today = local_today($tz);
    $n = count($offsets);
    $learnSessions = max(1, count(array_filter($offsets, fn($o) => $o / max(1, $daysLeft) < 0.4)));
    $newPerSession = $readiness['new'] ? (int) ceil($readiness['new'] / $learnSessions) : 0;
    $aiMethods = function_exists('ai_configured') && ai_configured();

    $plan = [];
    $newLeft = (int) $readiness['new'];
    $lastType = 'learn';
    $typeLabels = ['learn' => 'Learn something new', 'review' => 'Review & remember', 'deepen' => 'Understand deeply', 'exam' => 'Exam practice'];
    foreach ($offsets as $i => $off) {
        $date = $today->modify("+$off day");
        $isLast = $i === $n - 1;
        $phase = $isLast && $n > 1 ? 'final' : (($off / max(1, $daysLeft) < 0.4 || $i === 0) ? 'learn' : 'practice');
        // Hand out new cards across the learning sessions until they run out.
        $take = $phase === 'learn' ? min($newLeft, $newPerSession) : 0;
        $newLeft -= $take;
        // Session type for the day: learn while there are new cards; then alternate
        // review and deep understanding, adding mock exams in the second half (test
        // simulation matters most near the exam), always with a mock exam two
        // sessions out and a light review last.
        if ($phase === 'learn' && $take > 0) {
            $type = 'learn';
        } elseif ($phase === 'final') {
            $type = 'custom'; // a light review: just due cards and a quiz
        } elseif ($i === $n - 2 && $n >= 3) {
            $type = 'exam';
        } elseif ($off / max(1, $daysLeft) < 0.5) {
            $type = $lastType === 'review' ? 'deepen' : 'review';
        } else {
            $type = ['review' => 'deepen', 'deepen' => 'exam'][$lastType] ?? 'review';
            if ($type === 'exam' && $i === $n - 3) $type = 'review'; // the next session is already a mock exam
        }
        $lastType = $type;
        [$focus, $methods] = match (true) {
            $phase === 'final' => ['Final review: everything due, plus a quiz on your weakest cards. Then sleep. Skip the all-nighter.', ['flashcards', 'quiz']],
            $type === 'learn' => [
                'Learn ' . ($take === 1 ? '1 new card' : "~$take new cards") . ': a pre-test, flashcards and a quiz, then an exit ticket',
                ['flashcards', 'quiz', 'cloze'],
            ],
            $type === 'review' => ['Review & remember: a warm-up brain dump, due cards, a quiz and spot-the-error', ['flashcards', 'quiz', 'spoterror']],
            $type === 'deepen' => [
                'Understand deeply: explain why, tell look-alike ideas apart' . ($aiMethods ? ', sketch it, teach it to the AI student' : ', sketch it'),
                array_values(array_filter(['elaborate', 'contrast', 'sketch', $aiMethods ? 'feynman' : null])),
            ],
            default => ['Mock exam under test conditions, then fix what you missed', ['mockexam', 'quiz', 'flashcards']],
        };
        $ymd = $date->format('Y-m-d');
        $plan[] = [
            'date'       => $ymd,
            'label'      => $off === 0 ? 'Today' : ($off === 1 ? 'Tomorrow' : $date->format('D, M j')),
            'offset'     => $off,
            'phase'      => $phase,
            'type'       => $type,
            'type_label' => $phase === 'final' ? 'Final review' : $typeLabels[$type],
            'focus'      => $focus,
            'methods'    => $methods,
            'minutes'    => (int) $exam['minutes_per_day'],
            'done'       => in_array($ymd, $doneDates, true),
        ];
    }
    return $plan;
}

/** Local dates on which a session linked to this exam (or its decks) was finished. */
function exam_done_dates(int $userId, array $exam, string $tz): array
{
    $mod = sprintf("'%+d minutes'", tz_offset_minutes($tz));
    $stmt = db()->prepare("SELECT DISTINCT date(completed_at, $mod) AS d FROM study_sessions
                            WHERE user_id = ? AND status != 'active' AND exam_id = ?");
    $stmt->execute([$userId, $exam['id']]);
    return array_column($stmt->fetchAll(), 'd');
}

/** Everything the UI needs about one exam. */
function exam_public(int $userId, array $exam, string $tz, bool $withPlan = true): array
{
    $readiness = exam_readiness($userId, $exam, $tz);
    $out = [
        'id'              => (int) $exam['id'],
        'title'           => $exam['title'],
        'exam_date'       => $exam['exam_date'],
        'days_left'       => exam_days_left($exam['exam_date'], $tz),
        'deck_ids'        => exam_deck_ids($exam),
        'minutes_per_day' => (int) $exam['minutes_per_day'],
        'study_time'      => $exam['study_time'],
        'study_place'     => $exam['study_place'],
        'readiness'       => $readiness,
    ];
    if ($withPlan) {
        $out['plan'] = exam_plan($exam, $tz, $readiness, exam_done_dates($userId, $exam, $tz));
    }
    return $out;
}

function exams_upcoming(int $userId, string $tz): array
{
    $stmt = db()->prepare('SELECT * FROM exams WHERE user_id = ? AND exam_date >= ? ORDER BY exam_date');
    $stmt->execute([$userId, local_today($tz)->modify('-1 day')->format('Y-m-d')]);
    return array_map(fn($e) => exam_public($userId, $e, $tz), $stmt->fetchAll());
}

/**
 * Exam-aware scheduling: if a review card would next come due after an
 * upcoming exam that covers its deck, bring it forward to the morning of the
 * day before — so everything gets one last review while it still matters.
 *
 * @return array{0:int, 1:?string} [due timestamp, exam title if capped]
 */
function exam_cap_due(int $userId, int $deckId, int $dueTs, int $now): array
{
    $tz = user_tz($userId);
    $stmt = db()->prepare('SELECT title, exam_date, deck_ids FROM exams WHERE user_id = ? AND exam_date > ? ORDER BY exam_date');
    $stmt->execute([$userId, local_today($tz)->format('Y-m-d')]);
    foreach ($stmt->fetchAll() as $e) {
        if (!in_array($deckId, exam_deck_ids($e), true)) {
            continue;
        }
        $examStart = local_ts($e['exam_date'], '00:00', $tz);
        $dayBefore = local_ts((new DateTimeImmutable($e['exam_date']))->modify('-1 day')->format('Y-m-d'), '08:00', $tz);
        if ($dueTs > $dayBefore && $dayBefore > $now + 3600 && $examStart - $now < 180 * 86400) {
            return [$dayBefore, $e['title']];
        }
        break; // only the soonest relevant exam matters
    }
    return [$dueTs, null];
}

// ---- Calendar export (RFC 5545) ------------------------------------------------

function ics_escape(string $s): string
{
    return str_replace(["\\", ';', ',', "\r\n", "\n"], ['\\\\', '\;', '\,', '\n', '\n'], $s);
}

function ics_fold(string $line): string
{
    $out = '';
    while (strlen($line) > 74) {
        $cut = 74;
        // Don't split a multibyte UTF-8 sequence.
        while ($cut > 0 && (ord($line[$cut]) & 0xC0) === 0x80) $cut--;
        $out .= substr($line, 0, $cut) . "\r\n ";
        $line = substr($line, $cut);
    }
    return $out . $line;
}

function exam_ics(array $exam, array $plan, string $tz = 'UTC'): string
{
    $lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PrepSession//Study Plan//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    [$h, $m] = array_map('intval', explode(':', $exam['study_time'] . ':0'));
    $place = trim($exam['study_place']);
    $stamp = gmdate('Ymd\THis\Z');
    $url = app_url('prepSession.php?exam=' . (int) $exam['id']);

    foreach ($plan as $day) {
        // Don't add a session whose start time has already passed today.
        if (local_ts($day['date'], sprintf('%02d:%02d', $h, $m), $tz) < time()) {
            continue;
        }
        $start = sprintf('%sT%02d%02d00', str_replace('-', '', $day['date']), $h, $m);
        $intention = 'If-then plan: When it is ' . $exam['study_time'] . ($place !== '' ? " and I am at $place" : '') . ', I open PrepSession and start.';
        $lines[] = 'BEGIN:VEVENT';
        $lines[] = 'UID:prepsession-exam-' . $exam['id'] . '-' . $day['date'] . '@prepsession';
        $lines[] = 'DTSTAMP:' . $stamp;
        $lines[] = 'DTSTART:' . $start;
        $lines[] = 'DURATION:PT' . max(5, (int) $exam['minutes_per_day']) . 'M';
        $lines[] = 'SUMMARY:' . ics_escape('Study: ' . $exam['title'] . ($day['phase'] === 'final' ? ' (final review)' : ''));
        $lines[] = 'DESCRIPTION:' . ics_escape($day['focus'] . "\n\n" . $intention . "\n" . $url);
        if ($place !== '') $lines[] = 'LOCATION:' . ics_escape($place);
        $lines[] = 'URL:' . $url;
        $lines[] = 'BEGIN:VALARM';
        $lines[] = 'TRIGGER:-PT10M';
        $lines[] = 'ACTION:DISPLAY';
        $lines[] = 'DESCRIPTION:' . ics_escape('PrepSession in 10 minutes: ' . $exam['title']);
        $lines[] = 'END:VALARM';
        $lines[] = 'END:VEVENT';
    }
    $examDay = str_replace('-', '', $exam['exam_date']);
    $lines[] = 'BEGIN:VEVENT';
    $lines[] = 'UID:prepsession-exam-' . $exam['id'] . '-exam@prepsession';
    $lines[] = 'DTSTAMP:' . $stamp;
    $lines[] = 'DTSTART;VALUE=DATE:' . $examDay;
    $lines[] = 'SUMMARY:' . ics_escape('Exam: ' . $exam['title']);
    $lines[] = 'END:VEVENT';
    $lines[] = 'END:VCALENDAR';
    return implode("\r\n", array_map('ics_fold', $lines)) . "\r\n";
}
