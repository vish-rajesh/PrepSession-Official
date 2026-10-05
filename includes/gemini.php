<?php
/**
 * Gemini client (REST, no SDK) — server-side only, so the API key is never
 * exposed to the browser.
 *
 *  - Structured JSON output via generationConfig.responseJsonSchema.
 *  - Automatic fallback to GEMINI_FALLBACK_MODEL when the primary model is
 *    missing, rate-limited, or overloaded.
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

function ai_quota_remaining(int $userId): int
{
    return max(0, (int) config('AI_DAILY_LIMIT') - ai_usage_today($userId));
}

/** Throw if AI can't be used right now (not configured / out of quota). */
/** Should AI features be offered to this account? (Pages hide AI buttons when not.) */
function ai_allowed_for(?array $user): bool
{
    return $user !== null && ai_configured() && (user_is_verified($user) || (int) config('AI_UNVERIFIED_LIMIT') > 0);
}

function ai_assert_available(int $userId): void
{
    if (!ai_configured()) {
        throw new AiException(
            is_dev()
                ? 'AI is not set up yet. Copy config.local.example.php to config.local.php and paste your Gemini API key.'
                : 'AI features are not available right now.',
            503
        );
    }
    // No AI until the email is verified (or a small daily trial if AI_UNVERIFIED_LIMIT > 0),
    // so throwaway sign-ups can't run up the bill.
    $verified = db()->prepare('SELECT email_verified_at FROM users WHERE id = ?');
    $verified->execute([$userId]);
    if (!$verified->fetchColumn() && ai_usage_today($userId) >= (int) config('AI_UNVERIFIED_LIMIT')) {
        throw new AiException('Verify your email to use AI features: check your inbox for the link (or resend it from the banner at the top of the page).', 403);
    }
    if (ai_quota_remaining($userId) <= 0) {
        throw new AiException("You've reached today's AI limit (" . config('AI_DAILY_LIMIT') . ' requests). It resets over the next 24 hours.', 429);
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
        ai_assert_available($userId);
    } elseif (!ai_configured()) {
        throw new AiException('AI features are not available right now.', 503);
    }

    $models = array_values(array_unique(array_filter([
        (string) config('GEMINI_MODEL'),
        (string) config('GEMINI_FALLBACK_MODEL'),
    ])));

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
                $lastError = new AiException('Could not reach the AI service (' . $netError . '). Check your internet connection.', 502);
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
                throw new AiException('Your Gemini API key was rejected. Double-check GEMINI_API_KEY in config.local.php.', 502);
            }
            if ($status === 403) {
                throw new AiException('This Gemini API key does not have permission to use the model. Check the key in Google AI Studio.', 502);
            }
            if ($status === 400 && $useSchema && preg_match('/schema|responseJsonSchema|response_json_schema|Unknown name/i', $message)) {
                $useSchema = false; // retry once in plain JSON mode
                continue;
            }
            if (in_array($status, [404, 429, 500, 503, 504], true)) {
                $lastError = match ($status) {
                    404 => new AiException("The AI model \"$model\" is not available. Set GEMINI_MODEL in config.local.php to a current model.", 502),
                    429 => new AiException('The AI is rate-limited right now (too many requests on this API key). Wait a minute and try again.', 429),
                    default => new AiException('The AI service is overloaded. Please try again in a moment.', 503),
                };
                break; // try the fallback model
            }
            throw new AiException('The AI request failed' . ($message !== '' ? ': ' . $message : " (HTTP $status)."), 502);
        }
    }
    throw $lastError ?? new AiException('The AI request failed.', 502);
}

/** @return array{0:int, 1:array, 2:?string} [status, decoded body, network error] */
function gemini_post(string $model, array $body): array
{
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
        CURLOPT_TIMEOUT        => 170,
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = $raw === false ? curl_error($ch) : null;
    if ($err !== null) {
        return [0, [], $err];
    }
    $decoded = json_decode((string) $raw, true);
    return [$status, is_array($decoded) ? $decoded : [], null];
}

function gemini_extract_json(array $res): array
{
    if (!empty($res['promptFeedback']['blockReason'])) {
        throw new AiException("The AI declined to process this content ({$res['promptFeedback']['blockReason']}). Try different material.", 422);
    }
    $cand = $res['candidates'][0] ?? null;
    if (!$cand) {
        throw new AiException('The AI returned an empty response. Please try again.', 502);
    }
    $finish = $cand['finishReason'] ?? 'STOP';
    $text = '';
    foreach ($cand['content']['parts'] ?? [] as $p) {
        if (empty($p['thought']) && isset($p['text'])) {
            $text .= $p['text'];
        }
    }
    if (in_array($finish, ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'], true)) {
        throw new AiException("The AI stopped because of a content filter ($finish). Try rephrasing or using different notes.", 422);
    }

    $json = json_decode(strip_json_fences($text), true);
    if (!is_array($json)) {
        if ($finish === 'MAX_TOKENS') {
            throw new AiException('The AI response was too long and got cut off. Ask for fewer items or use shorter notes.', 422);
        }
        throw new AiException('The AI returned something unexpected. Please try again.', 502);
    }
    return $json;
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
