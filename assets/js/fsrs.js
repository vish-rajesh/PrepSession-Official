/**
 * FSRS-6 scheduler — JavaScript mirror of includes/fsrs.php (itself a port of
 * py-fsrs, MIT © 2022 Open Spaced Repetition). Used to label the rating
 * buttons with their next intervals and to schedule guests' cards locally.
 * The server is the source of truth for signed-in users.
 *
 * Card shape: { state, step, stability, difficulty, last_review (unix seconds|null) }
 * States: 0 New · 1 Learning · 2 Review · 3 Relearning
 */
(function (root) {
  "use strict";

  const DEFAULT_W = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
    1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
  ];
  const STABILITY_MIN = 0.001;
  const FUZZ_RANGES = [[2.5, 7.0, 0.15], [7.0, 20.0, 0.1], [20.0, Infinity, 0.05]];

  /** Python-style round-half-to-even (matches py-fsrs and PHP_ROUND_HALF_EVEN). */
  function roundHalfEven(x) {
    const r = Math.round(x);
    return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
  }

  function createScheduler(opts = {}) {
    const w = opts.w || DEFAULT_W;
    const desired = Math.max(0.7, Math.min(0.99, opts.desiredRetention || 0.9));
    const learningSteps = opts.learningSteps || [60, 600];
    const relearningSteps = opts.relearningSteps || [600];
    const maxInterval = opts.maxInterval || 36500;
    let fuzz = opts.fuzz !== false;
    const decay = -w[20];
    const factor = Math.pow(0.9, 1 / decay) - 1;

    const clampD = (d) => Math.min(Math.max(d, 1), 10);
    const clampS = (s) => Math.max(s, STABILITY_MIN);
    const initialStability = (g) => clampS(w[g - 1]);
    const initialDifficulty = (g) => w[4] - Math.exp(w[5] * (g - 1)) + 1;
    const forgettingCurve = (t, s) => Math.pow(1 + (factor * t) / s, decay);

    function retrievability(card, now) {
      if (!card.last_review || card.stability == null) return 0;
      const elapsed = Math.max(0, Math.floor((now - card.last_review) / 86400));
      return forgettingCurve(elapsed, card.stability);
    }

    function nextIntervalDays(s) {
      const ivl = roundHalfEven((s / factor) * (Math.pow(desired, 1 / decay) - 1));
      return Math.max(1, Math.min(ivl, maxInterval));
    }

    function shortTermStability(s, g) {
      let inc = Math.exp(w[17] * (g - 3 + w[18])) * Math.pow(s, -w[19]);
      if (g >= 2) inc = Math.max(inc, 1);
      return clampS(s * inc);
    }

    function nextDifficulty(d, g) {
      const delta = -(w[6] * (g - 3));
      const damped = d + ((10 - d) * delta) / 9;
      return clampD(w[7] * initialDifficulty(4) + (1 - w[7]) * damped);
    }

    function nextStability(d, s, r, g) {
      if (g === 1) {
        const long = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]);
        const short = s / Math.exp(w[17] * w[18]);
        return clampS(Math.min(long, short));
      }
      const hard = g === 2 ? w[15] : 1;
      const easy = g === 4 ? w[16] : 1;
      return clampS(s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) * (Math.exp((1 - r) * w[10]) - 1) * hard * easy));
    }

    function fuzzInterval(days) {
      if (days < 2.5) return days;
      let delta = 1;
      for (const [start, end, f] of FUZZ_RANGES) delta += f * Math.max(Math.min(days, end) - start, 0);
      let min = Math.max(2, roundHalfEven(days - delta));
      const max = Math.min(roundHalfEven(days + delta), maxInterval);
      min = Math.min(min, max);
      return Math.min(roundHalfEven(Math.random() * (max - min + 1) + min), maxInterval);
    }

    function review(card, g, now) {
      g = Math.max(1, Math.min(4, g));
      let state = card.state || 0;
      let step = card.step ?? null;
      let s = card.stability ?? null;
      let d = card.difficulty ?? null;
      const last = card.last_review || null;
      const daysSince = last ? Math.floor((now - last) / 86400) : null;
      let interval = 0;
      if (state === 0) {
        state = 1;
        step = 0;
      }

      if (state === 1 || state === 3) {
        const steps = state === 1 ? learningSteps : relearningSteps;
        step = step ?? 0;
        if (s == null || d == null) {
          s = initialStability(g);
          d = clampD(initialDifficulty(g));
        } else if (daysSince !== null && daysSince < 1) {
          s = shortTermStability(s, g);
          d = nextDifficulty(d, g);
        } else {
          s = nextStability(d, s, retrievability({ last_review: last, stability: s }, now), g);
          d = nextDifficulty(d, g);
        }
        if (!steps.length || (step >= steps.length && g >= 2)) {
          state = 2;
          step = null;
          interval = nextIntervalDays(s) * 86400;
        } else if (g === 1) {
          step = 0;
          interval = steps[0];
        } else if (g === 2) {
          if (step === 0 && steps.length === 1) interval = Math.round(steps[0] * 1.5);
          else if (step === 0 && steps.length >= 2) interval = Math.round((steps[0] + steps[1]) / 2);
          else interval = steps[step];
        } else if (g === 3) {
          if (step + 1 === steps.length) {
            state = 2;
            step = null;
            interval = nextIntervalDays(s) * 86400;
          } else {
            step++;
            interval = steps[step];
          }
        } else {
          state = 2;
          step = null;
          interval = nextIntervalDays(s) * 86400;
        }
      } else {
        if (daysSince !== null && daysSince < 1) s = shortTermStability(s, g);
        else s = nextStability(d, s, retrievability({ last_review: last, stability: s }, now), g);
        d = nextDifficulty(d, g);
        if (g === 1) {
          if (!relearningSteps.length) interval = nextIntervalDays(s) * 86400;
          else {
            state = 3;
            step = 0;
            interval = relearningSteps[0];
          }
        } else {
          interval = nextIntervalDays(s) * 86400;
        }
      }
      if (fuzz && state === 2) interval = fuzzInterval(Math.floor(interval / 86400)) * 86400;
      return { state, step, stability: s, difficulty: d, due: now + interval, last_review: now, interval };
    }

    function preview(card, now) {
      const saved = fuzz;
      fuzz = false;
      const out = {};
      for (const g of [1, 2, 3, 4]) out[g] = review(card, g, now).interval;
      fuzz = saved;
      return out;
    }

    return { review, preview, retrievability, forgettingCurve, nextIntervalDays };
  }

  const api = { createScheduler, DEFAULT_W };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FSRS = api;
})(typeof window !== "undefined" ? window : globalThis);
