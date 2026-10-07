<?php
/**
 * FSRS-6 spaced-repetition scheduler: a line-by-line port of the official
 * reference implementation, py-fsrs (MIT License, © 2022 Open Spaced Repetition,
 * https://github.com/open-spaced-repetition/py-fsrs).
 *
 * Why FSRS instead of SM-2: on the open srs-benchmark (~10k Anki collections)
 * FSRS-6 predicts whether you'll remember a card more accurately than SM-2 in
 * 99.6% of collections, so it can space reviews further apart for the same
 * retention. It models each card with:
 *   D  difficulty    1 to 10, how hard this card is for you
 *   S  stability     days until recall probability falls to 90%
 *   R  retrievability probability you can recall it right now
 *
 * Card states: 0 New · 1 Learning · 2 Review · 3 Relearning (py-fsrs has no
 * separate "new"; we treat New as Learning step 0 with no memory state yet).
 *
 * assets/js/fsrs.js mirrors this file for guests and button previews;
 * scratchpad parity tests compare both against py-fsrs. Keep them in sync.
 */

declare(strict_types=1);

final class Fsrs
{
    public const STATE_NEW = 0;
    public const STATE_LEARNING = 1;
    public const STATE_REVIEW = 2;
    public const STATE_RELEARNING = 3;

    /** FSRS-6 default parameters (trained on ~10k users' review histories). */
    public const DEFAULT_W = [
        0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
        1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
    ];
    private const STABILITY_MIN = 0.001;
    private const FUZZ_RANGES = [[2.5, 7.0, 0.15], [7.0, 20.0, 0.1], [20.0, INF, 0.05]];

    private array $w;
    private float $decay;
    private float $factor;

    /**
     * @param int[] $learningSteps   seconds (default 1 min, 10 min)
     * @param int[] $relearningSteps seconds (default 10 min)
     */
    public function __construct(
        private float $desiredRetention = 0.9,
        private array $learningSteps = [60, 600],
        private array $relearningSteps = [600],
        private int $maxInterval = 36500,
        private bool $fuzz = true,
        ?array $w = null,
    ) {
        $this->w = $w ?? self::DEFAULT_W;
        $this->decay = -$this->w[20];
        $this->factor = 0.9 ** (1 / $this->decay) - 1;
        $this->desiredRetention = max(0.7, min(0.99, $desiredRetention));
    }

    // ---- Public API ---------------------------------------------------------------

    /**
     * Probability of recalling the card at $now (0 for cards never reviewed).
     * Uses whole elapsed days, like the reference implementation.
     */
    public function retrievability(array $card, int $now): float
    {
        if (empty($card['last_review']) || $card['stability'] === null) {
            return 0.0;
        }
        $elapsedDays = max(0, intdiv($now - (int) $card['last_review'], 86400));
        return $this->forgettingCurve($elapsedDays, (float) $card['stability']);
    }

    /** Recall probability after $elapsedDays for stability $s. */
    public function forgettingCurve(float $elapsedDays, float $s): float
    {
        return (1 + $this->factor * $elapsedDays / $s) ** $this->decay;
    }

    /**
     * Apply a rating (1 Again, 2 Hard, 3 Good, 4 Easy) at time $now.
     *
     * @param array $card {state, step, stability, difficulty, last_review (unix ts|null)}
     * @return array {state, step, stability, difficulty, due, last_review, interval}  interval in seconds
     */
    public function review(array $card, int $rating, int $now): array
    {
        $rating = max(1, min(4, $rating));
        $state = (int) ($card['state'] ?? self::STATE_NEW);
        $step = $card['step'] ?? null;
        $s = isset($card['stability']) ? (float) $card['stability'] : null;
        $d = isset($card['difficulty']) ? (float) $card['difficulty'] : null;
        $last = !empty($card['last_review']) ? (int) $card['last_review'] : null;
        $daysSince = $last !== null ? intdiv($now - $last, 86400) : null;

        if ($state === self::STATE_NEW) {
            $state = self::STATE_LEARNING;
            $step = 0;
        }

        $interval = 0;

        if ($state === self::STATE_LEARNING || $state === self::STATE_RELEARNING) {
            $steps = $state === self::STATE_LEARNING ? $this->learningSteps : $this->relearningSteps;
            $step = (int) ($step ?? 0);

            if ($s === null || $d === null) {
                $s = $this->initialStability($rating);
                $d = $this->clampD($this->initialDifficulty($rating));
            } elseif ($daysSince !== null && $daysSince < 1) {
                $s = $this->shortTermStability($s, $rating);
                $d = $this->nextDifficulty($d, $rating);
            } else {
                $s = $this->nextStability($d, $s, $this->retrievability(['last_review' => $last, 'stability' => $s], $now), $rating);
                $d = $this->nextDifficulty($d, $rating);
            }

            if (!$steps || ($step >= count($steps) && $rating >= 2)) {
                $state = self::STATE_REVIEW;
                $step = null;
                $interval = $this->nextIntervalDays($s) * 86400;
            } else {
                switch ($rating) {
                    case 1:
                        $step = 0;
                        $interval = $steps[0];
                        break;
                    case 2:
                        if ($step === 0 && count($steps) === 1) {
                            $interval = (int) round($steps[0] * 1.5);
                        } elseif ($step === 0 && count($steps) >= 2) {
                            $interval = (int) round(($steps[0] + $steps[1]) / 2);
                        } else {
                            $interval = $steps[$step];
                        }
                        break;
                    case 3:
                        if ($step + 1 === count($steps)) {
                            $state = self::STATE_REVIEW;
                            $step = null;
                            $interval = $this->nextIntervalDays($s) * 86400;
                        } else {
                            $step++;
                            $interval = $steps[$step];
                        }
                        break;
                    case 4:
                        $state = self::STATE_REVIEW;
                        $step = null;
                        $interval = $this->nextIntervalDays($s) * 86400;
                        break;
                }
            }
        } else { // Review
            if ($daysSince !== null && $daysSince < 1) {
                $s = $this->shortTermStability($s, $rating);
            } else {
                $s = $this->nextStability($d, $s, $this->retrievability(['last_review' => $last, 'stability' => $s], $now), $rating);
            }
            $d = $this->nextDifficulty($d, $rating);

            if ($rating === 1) {
                if (!$this->relearningSteps) {
                    $interval = $this->nextIntervalDays($s) * 86400;
                } else {
                    $state = self::STATE_RELEARNING;
                    $step = 0;
                    $interval = $this->relearningSteps[0];
                }
            } else {
                $interval = $this->nextIntervalDays($s) * 86400;
            }
        }

        if ($this->fuzz && $state === self::STATE_REVIEW) {
            $interval = $this->fuzzInterval(intdiv($interval, 86400)) * 86400;
        }

        return [
            'state'       => $state,
            'step'        => $step,
            'stability'   => $s,
            'difficulty'  => $d,
            'due'         => $now + $interval,
            'last_review' => $now,
            'interval'    => $interval,
        ];
    }

    /** Next interval (seconds, unfuzzed) for each rating, for labelling the buttons. */
    public function preview(array $card, int $now): array
    {
        $fuzz = $this->fuzz;
        $this->fuzz = false;
        $out = [];
        foreach ([1, 2, 3, 4] as $r) {
            $out[$r] = $this->review($card, $r, $now)['interval'];
        }
        $this->fuzz = $fuzz;
        return $out;
    }

    /** Days until a card with stability $s should be reviewed for the desired retention. */
    public function nextIntervalDays(float $s): int
    {
        $ivl = ($s / $this->factor) * ($this->desiredRetention ** (1 / $this->decay) - 1);
        $ivl = (int) round($ivl, 0, PHP_ROUND_HALF_EVEN);
        return max(1, min($ivl, $this->maxInterval));
    }

    // ---- Model ----------------------------------------------------------------

    private function clampD(float $d): float
    {
        return min(max($d, 1.0), 10.0);
    }

    private function clampS(float $s): float
    {
        return max($s, self::STABILITY_MIN);
    }

    private function initialStability(int $rating): float
    {
        return $this->clampS($this->w[$rating - 1]);
    }

    private function initialDifficulty(int $rating): float
    {
        return $this->w[4] - exp($this->w[5] * ($rating - 1)) + 1;
    }

    private function shortTermStability(float $s, int $rating): float
    {
        $inc = exp($this->w[17] * ($rating - 3 + $this->w[18])) * ($s ** -$this->w[19]);
        if ($rating >= 2) {
            $inc = max($inc, 1.0);
        }
        return $this->clampS($s * $inc);
    }

    private function nextDifficulty(float $d, int $rating): float
    {
        $delta = -($this->w[6] * ($rating - 3));
        $damped = $d + (10.0 - $d) * $delta / 9.0;
        $reverted = $this->w[7] * $this->initialDifficulty(4) + (1 - $this->w[7]) * $damped;
        return $this->clampD($reverted);
    }

    private function nextStability(float $d, float $s, float $r, int $rating): float
    {
        if ($rating === 1) {
            $long = $this->w[11] * ($d ** -$this->w[12]) * ((($s + 1) ** $this->w[13]) - 1) * exp((1 - $r) * $this->w[14]);
            $short = $s / exp($this->w[17] * $this->w[18]);
            return $this->clampS(min($long, $short));
        }
        $hard = $rating === 2 ? $this->w[15] : 1;
        $easy = $rating === 4 ? $this->w[16] : 1;
        return $this->clampS($s * (1 + exp($this->w[8]) * (11 - $d) * ($s ** -$this->w[9]) * (exp((1 - $r) * $this->w[10]) - 1) * $hard * $easy));
    }

    private function fuzzInterval(int $days): int
    {
        if ($days < 2.5) {
            return $days;
        }
        $delta = 1.0;
        foreach (self::FUZZ_RANGES as [$start, $end, $factor]) {
            $delta += $factor * max(min((float) $days, $end) - $start, 0.0);
        }
        $min = (int) round($days - $delta, 0, PHP_ROUND_HALF_EVEN);
        $max = (int) round($days + $delta, 0, PHP_ROUND_HALF_EVEN);
        $min = max(2, $min);
        $max = min($max, $this->maxInterval);
        $min = min($min, $max);
        $fuzzed = (mt_rand() / mt_getrandmax()) * ($max - $min + 1) + $min;
        return min((int) round($fuzzed, 0, PHP_ROUND_HALF_EVEN), $this->maxInterval);
    }
}
