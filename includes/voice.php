<?php
/**
 * Voice (ElevenLabs, server-side): text-to-speech for read-aloud and
 * speech-to-text for spoken answers. The API key never leaves the server.
 *
 * Costs are kept down three ways: a per-user daily quota (characters read,
 * seconds transcribed), a disk cache so the same flashcard read twice is only
 * paid for once, and the fast/cheap Flash model by default. When voice isn't
 * configured the browser falls back to its built-in speech engines.
 */

declare(strict_types=1);

const TTS_MAX_CHARS  = 2500;   // per request (a long answer or a short passage)
const STT_MAX_BYTES  = 12 * 1024 * 1024;
const STT_MAX_SECONDS = 180;   // per clip
const TTS_CACHE_KEEP = 600;    // newest files kept in the cache

class VoiceException extends RuntimeException {}

/** ElevenLabs' standard voices (used when the key can't list voices). */
const VOICE_STANDARD = [
    ['id' => 'JBFqnCBsd6RMkjVDRZzb', 'name' => 'George', 'accent' => 'British', 'tone' => 'warm storyteller'],
    ['id' => 'EXAVITQu4vr4xnSDxMaL', 'name' => 'Sarah', 'accent' => 'American', 'tone' => 'calm'],
    ['id' => 'Xb7hH8MSUJpSbSDYk0k2', 'name' => 'Alice', 'accent' => 'British', 'tone' => 'clear'],
    ['id' => 'onwK4e9ZLuTAKqWW03F9', 'name' => 'Daniel', 'accent' => 'British', 'tone' => 'steady'],
    ['id' => 'XrExE9yKIg1WjnnlVkGX', 'name' => 'Matilda', 'accent' => 'American', 'tone' => 'friendly'],
    ['id' => 'nPczCjzI2devNBz1zQrb', 'name' => 'Brian', 'accent' => 'American', 'tone' => 'deep'],
    ['id' => 'pFZP5JQG7iQjIQuC4Bku', 'name' => 'Lily', 'accent' => 'British', 'tone' => 'soft'],
    ['id' => 'cjVigY5qzO86Huf0OWal', 'name' => 'Eric', 'accent' => 'American', 'tone' => 'smooth'],
    ['id' => 'FGY2WhTYpPnrIDTdsKH5', 'name' => 'Laura', 'accent' => 'American', 'tone' => 'upbeat'],
    ['id' => 'IKne3meq5aSn9XLyUdCD', 'name' => 'Charlie', 'accent' => 'Australian', 'tone' => 'natural'],
    ['id' => 'cgSgspJ2msm6clMCkdW9', 'name' => 'Jessica', 'accent' => 'American', 'tone' => 'expressive'],
    ['id' => 'N2lVS1w4EtoT3dr4eOWO', 'name' => 'Callum', 'accent' => 'Transatlantic', 'tone' => 'gravelly'],
];

function voice_configured(): bool
{
    $key = trim((string) config('ELEVENLABS_API_KEY'));
    return $key !== '' && !str_starts_with($key, 'PASTE_');
}

/** ['chars' => used, 'seconds' => used] over the last 24 hours. */
function voice_usage_today(int $userId): array
{
    $stmt = db()->prepare("SELECT COALESCE(SUM(chars), 0), COALESCE(SUM(seconds), 0) FROM voice_usage
                            WHERE user_id = ? AND created_at >= ?");
    $stmt->execute([$userId, gmdate('Y-m-d H:i:s', time() - 86400)]);
    [$chars, $seconds] = $stmt->fetch(PDO::FETCH_NUM);
    return ['chars' => (int) $chars, 'seconds' => (float) $seconds];
}

function voice_remaining(int $userId): array
{
    $used = voice_usage_today($userId);
    return [
        'chars'   => max(0, (int) config('VOICE_DAILY_CHARS') - $used['chars']),
        'seconds' => max(0, (int) round((int) config('VOICE_DAILY_SECONDS') - $used['seconds'])),
    ];
}

function voice_log(int $userId, string $kind, int $chars, float $seconds): void
{
    db()->prepare('INSERT INTO voice_usage (user_id, kind, chars, seconds) VALUES (?, ?, ?, ?)')
        ->execute([$userId, $kind, $chars, round($seconds, 2)]);
}

function voice_cache_dir(): string
{
    $dir = DATA_DIR . '/tts_cache';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir;
}

/** Voice ids are short alphanumeric strings; anything else falls back to the default. */
function voice_id(?string $requested): string
{
    $id = trim((string) $requested);
    return preg_match('/^[A-Za-z0-9]{8,40}$/', $id) ? $id : (string) config('ELEVENLABS_VOICE_ID');
}

/** Tidy text for speech: collapse whitespace, drop cloze braces and markdown symbols. */
function voice_clean_text(string $text): string
{
    $text = preg_replace('/\{\{([^{}]+)\}\}/u', '$1', $text) ?? $text;
    $text = preg_replace('/[*_#`>|]+/u', ' ', $text) ?? $text;
    $text = preg_replace('/\s+/u', ' ', $text) ?? $text;
    return trim(mb_substr($text, 0, TTS_MAX_CHARS));
}

/**
 * Return the path to an MP3 of $text, from cache or freshly generated.
 * Only newly generated audio counts against the quota.
 */
function voice_tts_file(int $userId, string $text, string $voiceId, float $speed): string
{
    $model = (string) config('ELEVENLABS_TTS_MODEL');
    $speed = max(0.7, min(1.2, round($speed, 2)));
    $key = hash('sha256', implode("\x1f", [$model, $voiceId, $speed, $text]));
    $path = voice_cache_dir() . '/' . $key . '.mp3';
    if (is_file($path) && filesize($path) > 0) {
        @touch($path); // keep popular clips from being pruned
        return $path;
    }

    $chars = mb_strlen($text);
    if (voice_remaining($userId)['chars'] < $chars) {
        throw new VoiceException("You've used today's read-aloud allowance. Your browser's voice will be used instead.", 429);
    }

    [$status, $body, $err] = voice_request('POST', '/text-to-speech/' . rawurlencode($voiceId) . '?output_format=mp3_44100_128', [
        'json' => [
            'text'           => $text,
            'model_id'       => $model,
            'voice_settings' => ['stability' => 0.5, 'similarity_boost' => 0.75, 'speed' => $speed],
        ],
        'accept' => 'audio/mpeg',
    ]);
    if ($err !== null || $status !== 200 || $body === '' || str_starts_with(ltrim($body), '{')) {
        voice_fail($status, $body, $err);
    }

    $tmp = $path . '.' . bin2hex(random_bytes(4)) . '.part';
    file_put_contents($tmp, $body);
    rename($tmp, $path);
    voice_log($userId, 'tts', $chars, 0);
    if (random_int(1, 25) === 1) {
        voice_prune_cache();
    }
    return $path;
}

/** Transcribe an uploaded clip. $clientSeconds is the recorder's own measurement. */
function voice_stt(int $userId, array $file, float $clientSeconds, string $language = ''): array
{
    if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name'] ?? '')) {
        throw new VoiceException("We didn't get a recording. Try again.", 422);
    }
    if ((int) $file['size'] > STT_MAX_BYTES) {
        throw new VoiceException('That recording is too long. Keep spoken answers under 3 minutes.', 413);
    }
    $mime = (string) (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
    if (!preg_match('#^(audio|video)/#', $mime) && $mime !== 'application/octet-stream') {
        throw new VoiceException("That file isn't a recording. Try recording again.", 415);
    }
    $estimate = max(1.0, min(STT_MAX_SECONDS, $clientSeconds));
    if (voice_remaining($userId)['seconds'] < $estimate) {
        throw new VoiceException("You've used today's voice-input allowance. Your browser's dictation will be used instead.", 429);
    }

    $ext = match (true) {
        str_contains($mime, 'mp4'), str_contains($mime, 'm4a'), str_contains($mime, 'aac') => 'm4a',
        str_contains($mime, 'ogg') => 'ogg',
        str_contains($mime, 'wav') => 'wav',
        str_contains($mime, 'mpeg') => 'mp3',
        default => 'webm',
    };
    $fields = ['file' => new CURLFile($file['tmp_name'], $mime ?: 'audio/webm', 'answer.' . $ext), 'tag_audio_events' => 'false'];
    if (preg_match('/^[a-z]{2,3}$/', $language)) {
        $fields['language_code'] = $language;
    }
    $model = (string) config('ELEVENLABS_STT_MODEL');
    [$status, $body, $err] = voice_request('POST', '/speech-to-text', ['multipart' => $fields + ['model_id' => $model]]);
    // Older accounts/regions may not have the newest Scribe model yet.
    if ($err === null && in_array($status, [400, 404, 422], true) && $model !== 'scribe_v1' && stripos($body, 'model') !== false) {
        [$status, $body, $err] = voice_request('POST', '/speech-to-text', ['multipart' => $fields + ['model_id' => 'scribe_v1']]);
    }
    if ($err !== null || $status !== 200) {
        voice_fail($status, $body, $err);
    }
    $res = json_decode($body, true);
    if (!is_array($res)) {
        throw new VoiceException("Couldn't turn your recording into text. Try again.", 502);
    }
    // Bill by what the service actually heard when it tells us, else by the recorder's clock.
    $seconds = $estimate;
    $words = $res['words'] ?? [];
    if (is_array($words) && $words) {
        $end = (float) (end($words)['end'] ?? 0);
        if ($end > 0) $seconds = max($seconds, min(STT_MAX_SECONDS, $end));
    }
    voice_log($userId, 'stt', 0, $seconds);
    return ['text' => trim((string) ($res['text'] ?? '')), 'language' => (string) ($res['language_code'] ?? '')];
}

/** Premade + cloned voices on the account, cached for a day. */
function voice_list(): array
{
    $cache = voice_cache_dir() . '/voices.json';
    if (is_file($cache) && filemtime($cache) > time() - 86400) {
        $data = json_decode((string) file_get_contents($cache), true);
        if (is_array($data)) return $data;
    }
    [$status, $body, $err] = voice_request('GET', '/voices', []);
    // Keys created without the voices_read permission can still speak: offer the standard voices.
    if ($err === null && $status === 401 && str_contains($body, 'voices_read')) {
        file_put_contents($cache, json_encode(VOICE_STANDARD));
        return VOICE_STANDARD;
    }
    if ($err !== null || $status !== 200) {
        voice_fail($status, $body, $err);
    }
    $res = json_decode($body, true);
    $out = [];
    foreach (array_slice($res['voices'] ?? [], 0, 60) as $v) {
        if (!is_array($v) || empty($v['voice_id'])) continue;
        $labels = is_array($v['labels'] ?? null) ? $v['labels'] : [];
        $out[] = [
            'id'     => (string) $v['voice_id'],
            'name'   => mb_substr((string) ($v['name'] ?? 'Voice'), 0, 60),
            'accent' => mb_substr((string) ($labels['accent'] ?? ''), 0, 30),
            'tone'   => mb_substr((string) ($labels['description'] ?? $labels['descriptive'] ?? ''), 0, 30),
        ];
    }
    file_put_contents($cache, json_encode($out));
    return $out;
}

function voice_request(string $method, string $path, array $opts): array
{
    $ch = curl_init(rtrim((string) config('ELEVENLABS_API_BASE'), '/') . $path);
    $headers = ['xi-api-key: ' . config('ELEVENLABS_API_KEY'), 'Accept: ' . ($opts['accept'] ?? 'application/json')];
    $set = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT        => 90,
    ];
    if ($method === 'POST') {
        $set[CURLOPT_POST] = true;
        if (isset($opts['json'])) {
            $headers[] = 'Content-Type: application/json';
            $set[CURLOPT_POSTFIELDS] = json_encode($opts['json'], JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        } elseif (isset($opts['multipart'])) {
            $set[CURLOPT_POSTFIELDS] = $opts['multipart'];
        }
    }
    $set[CURLOPT_HTTPHEADER] = $headers;
    curl_setopt_array($ch, $set);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    return $raw === false ? [0, '', curl_error($ch)] : [$status, (string) $raw, null];
}

function voice_fail(int $status, string $body, ?string $err): never
{
    $detail = '';
    $res = json_decode($body, true);
    if (is_array($res)) {
        $d = $res['detail'] ?? null;
        $detail = is_array($d) ? (string) ($d['message'] ?? $d['status'] ?? '') : (string) ($d ?? '');
    }
    error_log('[PrepSession voice] HTTP ' . $status . ' ' . ($err ?? mb_substr($detail ?: $body, 0, 300)));
    $msg = match (true) {
        $err !== null      => "Couldn't reach the AI voice. Your browser's own voice will be used instead.",
        $status === 401    => is_dev() ? 'ElevenLabs rejected the API key (401). Check ELEVENLABS_API_KEY in config.local.php.' : "AI voice isn't available right now. Your browser's own voice will be used instead.",
        $status === 429    => 'The AI voice is busy. Wait a moment, then try again.',
        default            => is_dev() && $detail !== '' ? 'Voice service error: ' . mb_substr($detail, 0, 200) : "The AI voice had a problem. Your browser's own voice will be used instead.",
    };
    throw new VoiceException($msg, $status === 429 ? 429 : 502);
}

function voice_prune_cache(): void
{
    $files = glob(voice_cache_dir() . '/*.mp3') ?: [];
    if (count($files) <= TTS_CACHE_KEEP) return;
    usort($files, static fn ($a, $b) => filemtime($b) <=> filemtime($a));
    foreach (array_slice($files, TTS_CACHE_KEEP) as $f) {
        @unlink($f);
    }
}
