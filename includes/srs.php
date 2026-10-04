<?php
/**
 * Spaced repetition, built on the FSRS-6 scheduler (includes/fsrs.php).
 *
 * Four answer buttons, as in Anki:
 *   1 Again  forgot it           → short relearning step, memory stability drops
 *   2 Hard   recalled with effort → smaller stability gain
 *   3 Good   recalled             → normal gain
 *   4 Easy   instant recall       → large gain
 *
 * New cards go through learning steps (1 min, then 10 min) before graduating,
 * which matches the "recall it correctly more than once in the first session"
 * criterion recommended by successive-relearning research (Rawson & Dunlosky).
 * Each user picks a desired retention (default 90%); FSRS schedules each card
 * to come back when its predicted recall drops to that level.
 */

declare(strict_types=1);

require_once __DIR__ . '/fsrs.php';

/** A card counts as "mastered" once it should stay ≥90% recallable for 3 weeks. */
const SRS_MASTERED_DAYS = 21;

function srs_scheduler(float $desiredRetention = 0.9, bool $fuzz = true): Fsrs
{
    return new Fsrs($desiredRetention, [60, 600], [600], 36500, $fuzz);
}

function srs_ts(?string $utc): ?int
{
    if (!$utc) {
        return null;
    }
    $ts = strtotime($utc . ' UTC');
    return $ts === false ? null : $ts;
}

/** DB card row → FSRS card. */
function srs_card(array $row): array
{
    return [
        'state'       => (int) ($row['state'] ?? 0),
        'step'        => isset($row['step']) ? (int) $row['step'] : null,
        'stability'   => isset($row['stability']) ? (float) $row['stability'] : null,
        'difficulty'  => isset($row['difficulty']) ? (float) $row['difficulty'] : null,
        'last_review' => srs_ts($row['last_reviewed_at'] ?? null),
    ];
}

/**
 * Rate a card. Returns the column values to store plus the FSRS result.
 *
 * @return array{columns: array<string, mixed>, interval: int, prev_state: int, elapsed_days: ?float}
 */
function srs_apply(array $row, int $rating, float $desiredRetention, int $now): array
{
    $card = srs_card($row);
    $next = srs_scheduler($desiredRetention)->review($card, $rating, $now);
    $prevState = $card['state'];
    $lapse = $rating === 1 && $prevState === Fsrs::STATE_REVIEW;

    return [
        'columns' => [
            'state'            => $next['state'],
            'step'             => $next['step'],
            'stability'        => round($next['stability'], 6),
            'difficulty'       => round($next['difficulty'], 6),
            'due_at'           => gmdate('Y-m-d H:i:s', $next['due']),
            'last_reviewed_at' => gmdate('Y-m-d H:i:s', $now),
            'interval_days'    => round($next['interval'] / 86400, 4),
            'reps'             => (int) $row['reps'] + 1,
            'lapses'           => (int) $row['lapses'] + ($lapse ? 1 : 0),
        ],
        'interval'     => $next['interval'],
        'prev_state'   => $prevState,
        'elapsed_days' => $card['last_review'] ? round(($now - $card['last_review']) / 86400, 4) : null,
    ];
}

/**
 * Map a quiz answer to a rating. Confidence is used for calibration feedback;
 * for scheduling, only a lucky guess is downgraded (correct but not known).
 */
function srs_rating_from_quiz(bool $correct, ?string $confidence = null): int
{
    if (!$correct) {
        return 1;
    }
    return $confidence === 'guess' ? 2 : 3;
}

/** 'new' | 'learning' | 'mastered' — for badges and filters. */
function srs_state(array $row): string
{
    $state = (int) ($row['state'] ?? 0);
    if ($state === Fsrs::STATE_NEW || ($row['last_reviewed_at'] ?? null) === null) {
        return 'new';
    }
    if ($state === Fsrs::STATE_REVIEW && (float) $row['stability'] >= SRS_MASTERED_DAYS) {
        return 'mastered';
    }
    return 'learning';
}

/** Predicted probability of recalling the card right now (0 if never reviewed). */
function srs_retrievability(array $row, ?int $now = null): float
{
    return srs_scheduler()->retrievability(srs_card($row), $now ?? time());
}
