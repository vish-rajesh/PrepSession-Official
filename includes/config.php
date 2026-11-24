<?php
/**
 * Central bootstrap: configuration, error handling, sessions, shared paths.
 * Every PHP entry point (pages + API) includes this first.
 *
 * Secrets live in config.local.php (git-ignored). It is a PHP file on purpose:
 * if a misconfigured web server ever serves it directly, PHP executes it and
 * nothing is printed, unlike a .env file, which would be sent as plain text.
 * Real environment variables override anything in that file.
 */

declare(strict_types=1);

define('APP_ROOT', dirname(__DIR__));

// ---- Configuration ------------------------------------------------------
$__defaults = [
    'APP_ENV'           => 'development',      // 'production' hides errors + dev helpers
    'APP_NAME'          => 'PrepSession',
    'APP_URL'           => '',                 // e.g. https://prepsession.app (used in emails/share links)
    'DATA_DIR'          => APP_ROOT . '/data', // move outside the web root in production
    'DATABASE_URL'      => '',                 // postgresql://… to use Postgres instead of SQLite (needed on Vercel)
    'UPLOAD_MAX_MB'     => 20,                 // largest note upload per file (Vercel caps whole requests near 4.5 MB)

    // Gemini (https://aistudio.google.com/app/apikey)
    'GEMINI_API_KEY'    => '',
    'GEMINI_MODEL'      => 'gemini-3.6-flash',
    'GEMINI_FALLBACK_MODEL' => 'gemini-3.5-flash,gemini-3.5-flash-lite', // comma-separated, tried in order
    'GEMINI_API_BASE'   => 'https://generativelanguage.googleapis.com/v1beta',
    'AI_DAILY_LIMIT'    => 60,                 // AI requests per user per day

    // ElevenLabs voice (https://elevenlabs.io/app/settings/api-keys). Without a key,
    // read-aloud and voice input fall back to the browser's built-in speech.
    'ELEVENLABS_API_KEY'   => '',
    'ELEVENLABS_VOICE_ID'  => 'JBFqnCBsd6RMkjVDRZzb',  // a default premade voice; any voice id works
    'ELEVENLABS_TTS_MODEL' => 'eleven_flash_v2_5',     // low latency, half the cost of multilingual_v2
    'ELEVENLABS_STT_MODEL' => 'scribe_v2',
    'ELEVENLABS_API_BASE'  => 'https://api.elevenlabs.io/v1',
    'VOICE_DAILY_CHARS'    => 20000,                   // read-aloud characters per user per day
    'VOICE_DAILY_SECONDS'  => 900,                     // voice-input seconds per user per day

    // Spotify (https://developer.spotify.com/dashboard). Only the public client id is
    // needed (PKCE). Without it, the music player uses Spotify's embeddable players.
    'SPOTIFY_CLIENT_ID'    => '',
    'SPOTIFY_REDIRECT_URI' => '',                      // default: <APP_URL>/spotify_callback.php

    // Email (sign-up verification + password reset). SMTP_HOST wins; else MAIL_ENABLED uses
    // PHP mail(); with neither, emails go to data/mail.log (and links show on screen in dev).
    'MAIL_ENABLED'      => false,
    'MAIL_FROM'         => 'no-reply@prepsession.local',
    'MAIL_FROM_NAME'    => 'PrepSession',
    'SMTP_HOST'         => '',
    'SMTP_PORT'         => 587,
    'SMTP_USER'         => '',
    'SMTP_PASS'         => '',
    'SMTP_SECURE'       => '',                 // tls (STARTTLS, port 587) | ssl (port 465); blank = by port
    'AI_TRIAL_DECKS'    => 2,                // AI decks a new account can make before confirming its email
    'AI_UNVERIFIED_LIMIT' => 0,                // AI requests per day before an account verifies its email (0 = none)
    'ADMIN_EMAILS'      => '',                 // comma-separated: these accounts can approve or remove guestbook reviews
    'GUESTBOOK_DAILY_AI' => 300,               // site-wide cap on AI review checks per day (guests included)
];

$__local = [];
if (is_file(APP_ROOT . '/config.local.php')) {
    $__loaded = require APP_ROOT . '/config.local.php';
    if (is_array($__loaded)) {
        $__local = $__loaded;
    }
}

$GLOBALS['__CONFIG'] = [];
foreach ($__defaults as $__key => $__default) {
    $__env = getenv($__key);
    if ($__env !== false && $__env !== '') {
        $value = $__env;
    } elseif (array_key_exists($__key, $__local)) {
        $value = $__local[$__key];
    } else {
        $value = $__default;
    }
    if (is_string($value)) {
        $value = trim($value); // values pasted into a host's settings often carry a stray newline or space
    }
    if (is_bool($__default)) {
        $value = filter_var($value, FILTER_VALIDATE_BOOLEAN);
    } elseif (is_int($__default)) {
        $value = (int) $value;
    }
    $GLOBALS['__CONFIG'][$__key] = $value;
}
unset($__defaults, $__local, $__loaded, $__key, $__default, $__env, $value);

// Vercel: no lasting disk (only /tmp is writable), uploads capped near 4.5 MB per request,
// Postgres URL may come from the Neon/Vercel integration as POSTGRES_URL.
define('ON_VERCEL', (string) getenv('VERCEL') !== '');
if ($GLOBALS['__CONFIG']['DATABASE_URL'] === '' && (string) getenv('POSTGRES_URL') !== '') {
    $GLOBALS['__CONFIG']['DATABASE_URL'] = (string) getenv('POSTGRES_URL');
}
if (ON_VERCEL) {
    if ((string) getenv('DATA_DIR') === '') $GLOBALS['__CONFIG']['DATA_DIR'] = sys_get_temp_dir() . '/prepsession';
    if ((string) getenv('UPLOAD_MAX_MB') === '') $GLOBALS['__CONFIG']['UPLOAD_MAX_MB'] = 4;
    // Behind Vercel's proxy: the real scheme and visitor IP arrive in headers.
    if (strtolower($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https') $_SERVER['HTTPS'] = 'on';
    $__ip = trim(explode(',', (string) ($_SERVER['HTTP_X_REAL_IP'] ?? $_SERVER['HTTP_X_FORWARDED_FOR'] ?? ''))[0]);
    if (filter_var($__ip, FILTER_VALIDATE_IP)) $_SERVER['REMOTE_ADDR'] = $__ip;
    unset($__ip);
}

/** Read a config value (see the defaults above for available keys). */
function config(string $key)
{
    return $GLOBALS['__CONFIG'][$key] ?? null;
}

function is_dev(): bool
{
    return config('APP_ENV') !== 'production';
}

// ---- Errors -------------------------------------------------------------
define('IS_API', str_contains(str_replace('\\', '/', $_SERVER['SCRIPT_FILENAME'] ?? ''), '/api/'));

error_reporting(E_ALL);
// API responses must always be valid JSON, so never print PHP notices into them.
ini_set('display_errors', is_dev() && !IS_API ? '1' : '0');
ini_set('log_errors', '1');

if (!IS_API) {
    // Pages: log the real error (Vercel/hosting logs) and show a friendly page instead of a blank one.
    set_exception_handler(static function (Throwable $e): void {
        error_log('[PrepSession] ' . $e);
        if (!headers_sent()) {
            http_response_code(500);
            header('Content-Type: text/html; charset=utf-8');
        }
        echo '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Something went wrong · PrepSession</title>'
            . '<body style="font-family:system-ui,sans-serif;background:#f6efd6;color:#1b2a25;display:grid;place-items:center;min-height:90vh;margin:0;padding:16px">'
            . '<div style="max-width:460px"><h1 style="font-size:1.5rem">Something went wrong on our side</h1><p>Please try again in a moment.</p>'
            . (is_dev() ? '<pre style="white-space:pre-wrap;font-size:12px">' . htmlspecialchars((string) $e, ENT_QUOTES) . '</pre>' : '')
            . '<p><a href="home.php" style="color:#12302b">Back to PrepSession</a></p></div></body>';
    });
} else {
    set_exception_handler(static function (Throwable $e): void {
        error_log('[PrepSession API] ' . $e);
        if (!headers_sent()) {
            http_response_code(500);
            header('Content-Type: application/json; charset=utf-8');
        }
        echo json_encode([
            'ok'    => false,
            'error' => is_dev() ? 'Server error: ' . $e->getMessage() : 'Something went wrong on our side. Please try again.',
        ]);
    });
}

// ---- Paths --------------------------------------------------------------
define('DATA_DIR', rtrim((string) config('DATA_DIR'), '/'));
define('DB_PATH', DATA_DIR . '/prepsession.sqlite');
define('DB_URL', trim((string) config('DATABASE_URL')));

if (!is_dir(DATA_DIR)) {
    @mkdir(DATA_DIR, 0775, true);
}

// ---- Security headers (every page and API response) ----------------------
if (PHP_SAPI !== 'cli' && !headers_sent()) {
    header_remove('X-Powered-By');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    header('X-Frame-Options: SAMEORIGIN');
    header('Permissions-Policy: camera=(), geolocation=(), payment=(), microphone=(self)');
    // No script-src here (pages use small inline bootstraps); these still block plugins,
    // <base> hijacking, clickjacking and form posts to other sites.
    header("Content-Security-Policy: object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'");
    if (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') {
        header('Strict-Transport-Security: max-age=15552000');
    }
}

// ---- Session ------------------------------------------------------------
if (session_status() === PHP_SESSION_NONE) {
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
    session_set_cookie_params([
        'lifetime' => 0,
        'path'     => '/',
        'httponly' => true,
        'secure'   => $https,
        'samesite' => 'Lax',
    ]);
    session_name('PREPSESSID');
    if (DB_URL !== '') {
        // No shared disk on serverless hosts, so sessions live in the database.
        require_once __DIR__ . '/session_db.php';
        session_set_save_handler(new DbSessionHandler(), true);
    }
    session_start();
}

require_once __DIR__ . '/helpers.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/mailer.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/srs.php';
require_once __DIR__ . '/decks.php';
require_once __DIR__ . '/exams.php';
require_once __DIR__ . '/social.php';
require_once __DIR__ . '/rooms.php';

// Restore a "remember me" login when the PHP session has expired.
if (empty($_SESSION['user_id'])) {
    try_remember_login();
}
