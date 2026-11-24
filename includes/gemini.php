<?php
/**
 * Gemini client (REST, no SDK), server-side only, so the API key is never
 * exposed to the browser.
 *
 *  - Structured JSON output via generationConfig.responseJsonSchema.
 *  - Automatic fallback through GEMINI_FALLBACK_MODEL (a comma-separated
 *    list, tried in order) when a model is missing, rate-limited, or overloaded.
 *  - If a model rejects the schema, retries once in plain JSON mode (the
 *    prompt still describes the shape, and callers validate the result).
 *  - Per-user daily quota (AI_DAILY_LIMIT) recorded in ai_usage.
 */

declare(strict_types=1);

final class AiException extends RuntimeException
{
    public function __construct(string $message, public readonly int $status = 502)
    {
        parent::__construct($message);
    }
}

function ai_configured(): bool
{
    $key = trim((string) config('GEMINI_API_KEY'));
    return $key !== '' && !str_starts_with($key, 'PASTE_');
}

function ai_usage_today(int $userId): int
{
    $stmt = db()->prepare('SELECT COUNT(*) FROM ai_usage WHERE user_id = ? AND created_at >= ?');
    $stmt->execute([$userId, gmdate('Y-m-d H:i:s', time() - 86400)]);
    return (int) $stmt->fetchColumn();
}

/** Daily AI requests for this user: the site limit plus anything earned by inviting friends. */
function ai_daily_limit(int $userId): int
{
    $stmt = db()->prepare('SELECT bonus_ai FROM users WHERE id = ?');
    $stmt->execute([$userId]);
    return (int) config('AI_DAILY_LIMIT') + (int) $stmt->fetchColumn();
}

function ai_quota_remaining(int $userId): int
{
    return max(0, ai_daily_limit($userId) - ai_usage_today($userId));
}

/** Throw if AI can't be used right now (not configured / out of quota). */
/** Should AI features be offered to this account? (Pages hide AI buttons when not.) */
/** What learners see when the AI setup itself is broken (details are only shown in development). */
const AI_DOWN_MESSAGE = "AI features aren't working right now. Everything else still works, so try AI again later.";

/**
 * Free AI decks left before the email is confirmed. A new account can turn its
 * notes into a deck straight away (the moment that shows what PrepSession does);
 * every other AI feature waits for the confirmed email, so throwaway sign-ups
 * can't run up the bill. Only successful generations count.
 */
function ai_trial_left(int $userId): int
{
    $stmt = db()->prepare("SELECT COUNT(*) FROM ai_usage WHERE user_id = ? AND kind = 'generate' AND ok = 1");
    $stmt->execute([$userId]);
    return max(0, (int) config('AI_TRIAL_DECKS') - (int) $stmt->fetchColumn());
}

/** Can this account generate a deck with AI right now (confirmed, or still in its free trial)? */
function ai_can_generate(?array $user): bool
{
    return ai_allowed_for($user) || ($user !== null && ai_configured() && ai_trial_left((int) $user['id']) > 0);
}

function ai_allowed_for(?array $user): bool
{
    return $user !== null && ai_configured() && (user_is_verified($user) || (int) config('AI_UNVERIFIED_LIMIT') > 0);
}

function ai_assert_available(int $userId, string $kind = ''): void
{
    if (!ai_configured()) {
        throw new AiException(
            is_dev()
                ? 'AI is not set up yet. Copy config.local.example.php to config.local.php and paste your Gemini API key.'
                : "AI features aren't available right now. Everything else still works, so carry on and try AI again later.",
            503
        );
    }
    // No AI until the email is verified (apart from the free trial decks, or a small daily
    // allowance if AI_UNVERIFIED_LIMIT > 0), so throwaway sign-ups can't run up the bill.
    $verified = db()->prepare('SELECT email_verified_at FROM users WHERE id = ?');
    $verified->execute([$userId]);
    if (!$verified->fetchColumn() && ai_usage_today($userId) >= (int) config('AI_UNVERIFIED_LIMIT')
        && !($kind === 'generate' && ai_trial_left($userId) > 0)) {
        throw new AiException($kind === 'generate'
            ? "You've used your free AI decks. Confirm your email to keep making them: open the link we emailed you, or send a new one from the banner at the top of the page."
            : 'Confirm your email to unlock AI features. Open the link we emailed you, or send a new one from the banner at the top of the page.', 403);
    }
    if (ai_quota_remaining($userId) <= 0) {
        throw new AiException("You've used today's " . ai_daily_limit($userId) . ' AI requests. More unlock over the next 24 hours. Everything that works without AI is still yours to use.', 429);
    }
}

function ai_log(int $userId, string $kind, string $model, array $usage, bool $ok): void
{
    if ($userId <= 0) return;
    db()->prepare('INSERT INTO ai_usage (user_id, kind, model, input_tokens, output_tokens, ok) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([
            $userId, $kind, $model,
            (int) ($usage['promptTokenCount'] ?? 0),
            (int) ($usage['candidatesTokenCount'] ?? 0) + (int) ($usage['thoughtsTokenCount'] ?? 0),
            $ok ? 1 : 0,
        ]);
}

/**
 * Call Gemini and return the decoded JSON object.
 *
 * @param string $system      system instruction
 * @param array  $parts       content parts: ['text' => ...] or ['inline_data' => ['mime_type' => ..., 'data' => base64]]
 * @param array  $schema      JSON Schema for the response
 */
function gemini_json(int $userId, string $kind, string $system, array $parts, array $schema, float $temperature = 0.4): array
{
    // $userId 0 = a site-level call (e.g. moderating a guest's review): no per-user
    // quota or usage log; callers rate-limit those by IP instead.
    if ($userId > 0) {
        ai_assert_available($userId, $kind);
    } elseif (!ai_configured()) {
        throw new AiException("AI features aren't available right now. Try again later.", 503);
    }

    $models = array_values(array_unique(array_filter(array_map('trim', [
        (string) config('GEMINI_MODEL'),
        ...explode(',', (string) config('GEMINI_FALLBACK_MODEL')),
    ]))));

    $lastError = null;
    foreach ($models as $i => $model) {
        $useSchema = true;
        for ($attempt = 0; $attempt < 2; $attempt++) {
            $body = [
                'systemInstruction' => ['parts' => [['text' => $system]]],
                'contents' => [['role' => 'user', 'parts' => $parts]],
                'generationConfig' => [
                    'temperature'      => $temperature,
                    'responseMimeType' => 'application/json',
                    'maxOutputTokens'  => 32768,
                ],
            ];
            if ($useSchema) {
                $body['generationConfig']['responseJsonSchema'] = $schema;
            } else {
                // Plain JSON mode: spell out the shape in the prompt instead.
                $body['contents'][0]['parts'][] = ['text' => 'Respond ONLY with a JSON object that matches this JSON Schema exactly (same property names):'
                    . "\n" . json_encode($schema, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)];
            }

            [$status, $res, $netError] = gemini_post($model, $body);

            if ($netError !== null) {
                $lastError = new AiException("Couldn't reach the AI. Check your internet connection and try again.", 502);
                break; // try the next model
            }
            if ($status === 200) {
                $usage = $res['usageMetadata'] ?? [];
                try {
                    $json = gemini_extract_json($res);
                } catch (AiException $e) {
                    ai_log($userId, $kind, $model, $usage, false);
                    throw $e;
                }
                ai_log($userId, $kind, $model, $usage, true);
                return $json;
            }

            $message = (string) ($res['error']['message'] ?? '');
            $statusText = (string) ($res['error']['status'] ?? '');

            if ($status === 400 && (stripos($message, 'API key') !== false || $statusText === 'INVALID_ARGUMENT' && stripos($message, 'key') !== false)) {
                throw new AiException(is_dev() ? 'Your Gemini API key was rejected. Double-check GEMINI_API_KEY in config.local.php.' : AI_DOWN_MESSAGE, 502);
            }
            if ($status === 403) {
                throw new AiException(is_dev() ? 'This Gemini API key does not have permission to use the model. Check the key in Google AI Studio.' : AI_DOWN_MESSAGE, 502);
            }
            if ($status === 400 && $useSchema && preg_match('/schema|responseJsonSchema|response_json_schema|Unknown name/i', $message)) {
                $useSchema = false; // retry once in plain JSON mode
                continue;
            }
            if (in_array($status, [404, 429, 500, 503, 504], true)) {
                $lastError = match ($status) {
                    404 => new AiException(is_dev() ? "The AI model \"$model\" is not available. Set GEMINI_MODEL in config.local.php to a current model." : AI_DOWN_MESSAGE, 502),
                    429 => new AiException('The AI is getting a lot of requests right now. Wait a minute, then try again.', 429),
                    default => new AiException('The AI is busy right now. Wait a moment, then try again.', 503),
                };
                break; // try the fallback model
            }
            throw new AiException(is_dev() ? 'The AI request failed' . ($message !== '' ? ': ' . $message : " (HTTP $status).") : "The AI couldn't answer this time. Try again.", 502);
        }
    }
    throw $lastError ?? new AiException("The AI couldn't answer this time. Try again.", 502);
}

/**
 * Seconds left before the host stops this request. Vercel ends functions at
 * maxDuration (60 s in vercel.json), so AI calls must finish a little earlier
 * to answer with a clear message instead of a bare platform error.
 */
function ai_seconds_left(): float
{
    $budget = ON_VERCEL ? 55.0 : 200.0;
    $start = (float) ($_SERVER['REQUEST_TIME_FLOAT'] ?? microtime(true));
    return $budget - (microtime(true) - $start);
}

const AI_TOO_LONG_MESSAGE = 'The AI needed more time than the server allows for this much material. Try shorter notes, or split the file into smaller parts.';

/** @return array{0:int, 1:array, 2:?string} [status, decoded body, network error] */
function gemini_post(string $model, array $body): array
{
    $left = ai_seconds_left();
    if ($left < 8) {
        throw new AiException(AI_TOO_LONG_MESSAGE, 504);
    }
    $url = rtrim((string) config('GEMINI_API_BASE'), '/') . '/models/' . rawurlencode($model) . ':generateContent';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST           => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER     => [
            'Content-Type: application/json',
            'x-goog-api-key: ' . config('GEMINI_API_KEY'),
        ],
        CURLOPT_POSTFIELDS     => json_encode($body, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE),
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_TIMEOUT        => (int) min(170, floor($left - 2)),
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = $raw === false ? curl_error($ch) : null;
    if ($err !== null && curl_errno($ch) === CURLE_OPERATION_TIMEDOUT) {
        throw new AiException(AI_TOO_LONG_MESSAGE, 504);
    }
    if ($err !== null) {
        return [0, [], $err];
    }
    $decoded = json_decode((string) $raw, true);
    return [$status, is_array($decoded) ? $decoded : [], null];
}

function gemini_extract_json(array $res): array
{
    if (!empty($res['promptFeedback']['blockReason'])) {
        throw new AiException("The AI couldn't work with this material. Try different notes or a smaller part of them.", 422);
    }
    $cand = $res['candidates'][0] ?? null;
    if (!$cand) {
        throw new AiException('The AI sent back an empty answer. Try again.', 502);
    }
    $finish = $cand['finishReason'] ?? 'STOP';
    $text = '';
    foreach ($cand['content']['parts'] ?? [] as $p) {
        if (empty($p['thought']) && isset($p['text'])) {
            $text .= $p['text'];
        }
    }
    if (in_array($finish, ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'], true)) {
        throw new AiException("The AI's safety filter stopped this request. Try rewording it or using different notes.", 422);
    }

    $json = json_decode(strip_json_fences($text), true);
    if (!is_array($json)) {
        if ($finish === 'MAX_TOKENS') {
            throw new AiException('The AI ran out of room before it finished. Ask for fewer items or use shorter notes.', 422);
        }
        throw new AiException("The AI's answer came back garbled. Try again.", 502);
    }
    return ai_strip_dashes($json);
}

/**
 * The model is told not to use em-dashes; this catches any that slip through
 * so learners only ever see commas, colons and full stops.
 */
function ai_strip_dashes(array $data): array
{
    array_walk_recursive($data, function (&$v) {
        if (is_string($v) && str_contains($v, "\u{2014}")) {
            $v = preg_replace(['/\s*\x{2014}\s*(?=[\]\)}.,;:!?]|$)/u', '/(\S)\s*\x{2014}\s*/u', '/\x{2014}\s*/u'], ['', '$1, ', ''], $v) ?? $v;
        }
    });
    return $data;
}

function strip_json_fences(string $text): string
{
    $t = trim($text);
    if (preg_match('/^```(?:json)?\s*(.*?)\s*```$/s', $t, $m)) {
        $t = $m[1];
    }
    if ($t !== '' && $t[0] !== '{' && $t[0] !== '[') {
        $start = strpos($t, '{');
        $end = strrpos($t, '}');
        if ($start !== false && $end !== false && $end > $start) {
            $t = substr($t, $start, $end - $start + 1);
        }
    }
    return $t;
}
