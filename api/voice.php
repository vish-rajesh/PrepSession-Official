<?php
/**
 * Voice API (ElevenLabs, server-side).
 *   GET  ?action=status             {configured, available, remaining{chars, seconds}}
 *   GET  ?action=voices             [{id, name, accent, tone}]
 *   POST JSON {action: tts, text, voice?, speed?}           → audio/mpeg
 *   POST multipart {action: stt, file, duration, language?}  → {text}
 * Guests and unconfigured installs get {available: false}; the client then
 * uses the browser's own speechSynthesis / SpeechRecognition.
 */
require_once __DIR__ . '/../includes/config.php';
require_once __DIR__ . '/../includes/voice.php';

$user = current_user();

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $action = (string) ($_GET['action'] ?? 'status');
    if ($action === 'voices') {
        if (!$user || !voice_configured()) json_error("AI voice isn't available. Your browser's own voice still works.", $user ? 503 : 401);
        try {
            json_response(['ok' => true, 'voices' => voice_list(), 'default' => (string) config('ELEVENLABS_VOICE_ID')]);
        } catch (VoiceException $e) {
            json_error($e->getMessage(), $e->getCode() ?: 502);
        }
    }
    json_response([
        'ok'         => true,
        'configured' => voice_configured(),
        'available'  => voice_configured() && user_is_verified($user),
        'remaining'  => $user && voice_configured() ? voice_remaining((int) $user['id']) : null,
    ]);
}

if ($user === null) {
    json_error('Log in to use AI voices.', 401);
}
if (!voice_configured()) {
    json_error("AI voice isn't available. Your browser's own voice still works.", 503);
}
if (!user_is_verified($user)) {
    json_error('Confirm your email to use AI voices. Your browser\'s own voice works until then.', 403, ['fallback' => true]);
}
$userId = (int) $user['id'];
$body = require_post_csrf();
session_write_close();

if (!rate_limit_hit('voice:' . $userId, 40, 60)) {
    json_error('Too many voice requests. Slow down for a moment.', 429);
}

try {
    switch ((string) ($body['action'] ?? '')) {
        case 'tts':
            $text = voice_clean_text(clean_text($body['text'] ?? '', TTS_MAX_CHARS * 2));
            if ($text === '') json_error('Nothing to read.', 422);
            $path = voice_tts_file($userId, $text, voice_id($body['voice'] ?? null), (float) ($body['speed'] ?? 1.0));
            // Raw MP3: no output compression, private caching only.
            if (function_exists('ini_set')) @ini_set('zlib.output_compression', '0');
            header('Content-Type: audio/mpeg');
            header('Content-Length: ' . filesize($path));
            header('Cache-Control: private, max-age=86400');
            header('X-Voice-Remaining: ' . voice_remaining($userId)['chars']);
            readfile($path);
            exit;

        case 'stt':
            $out = voice_stt($userId, $_FILES['file'] ?? [], (float) ($body['duration'] ?? 0), (string) ($body['language'] ?? ''));
            json_response(['ok' => true] + $out + ['remaining' => voice_remaining($userId)]);

        default:
            json_error('Unknown action.', 400);
    }
} catch (VoiceException $e) {
    json_error($e->getMessage(), $e->getCode() ?: 502, ['fallback' => true]);
}
