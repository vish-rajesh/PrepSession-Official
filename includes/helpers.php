<?php
/**
 * Small shared helpers used by pages and API endpoints.
 */

declare(strict_types=1);

/** Escape text for safe HTML output. */
function e(?string $value): string
{
    return htmlspecialchars($value ?? '', ENT_QUOTES, 'UTF-8');
}

/** Send a JSON response and stop. */
function json_response($data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

/** Convenience for API error responses. */
function json_error(string $message, int $status = 400, array $extra = []): never
{
    json_response(['ok' => false, 'error' => $message] + $extra, $status);
}

/** Read and decode a JSON request body (falls back to form POST). */
function read_json_body(): array
{
    static $body = null;
    if ($body !== null) {
        return $body;
    }
    $raw = file_get_contents('php://input');
    if ($raw !== false && $raw !== '') {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            return $body = $decoded;
        }
    }
    return $body = $_POST;
}

/** Guard a state-changing API request: POST + valid CSRF token. Returns the body. */
function require_post_csrf(): array
{
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        json_error('Method not allowed.', 405);
    }
    $body = read_json_body();
    $token = $body['csrf'] ?? ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? null);
    if (!csrf_check(is_string($token) ? $token : null)) {
        json_error('This page was open for a long time. Refresh it, then try again.', 419);
    }
    return $body;
}

/** Redirect helper. */
function redirect(string $path): never
{
    header('Location: ' . $path);
    exit;
}

/** Current UTC timestamp in SQLite's datetime() format. */
function now_utc(): string
{
    return gmdate('Y-m-d H:i:s');
}

/** Clamp a string to a max length (multibyte safe) after trimming. */
function clean_text($value, int $max): string
{
    $s = trim((string) ($value ?? ''));
    // Strip control chars except tab/newline.
    $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $s) ?? '';
    return mb_strlen($s) > $max ? mb_substr($s, 0, $max) : $s;
}

/** Base URL of the app (for share links + emails). */
function app_url(string $path = ''): string
{
    $base = (string) config('APP_URL');
    if ($base === '') {
        $https  = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
        $host   = $_SERVER['HTTP_HOST'] ?? 'localhost';
        $dir    = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/')), '/');
        // API scripts live one level down; share/reset links point at the root.
        if (str_ends_with($dir, '/api')) {
            $dir = substr($dir, 0, -4);
        }
        $base = ($https ? 'https' : 'http') . '://' . $host . $dir;
    }
    return rtrim($base, '/') . '/' . ltrim($path, '/');
}

/** "3 min ago", "yesterday", "Mar 4", for UTC datetime strings. */
function time_ago(?string $utc): string
{
    if (!$utc) {
        return 'never';
    }
    $ts = strtotime($utc . ' UTC');
    if ($ts === false) {
        return $utc;
    }
    $diff = time() - $ts;
    if ($diff < 60)        return 'just now';
    if ($diff < 3600)      return floor($diff / 60) . ' min ago';
    if ($diff < 86400)     return floor($diff / 3600) . ' h ago';
    if ($diff < 172800)    return 'yesterday';
    if ($diff < 7 * 86400) return floor($diff / 86400) . ' days ago';
    return gmdate('M j', $ts);
}

/** "1 card" / "3 cards". */
function plural(int $n, string $word, ?string $pluralWord = null): string
{
    return $n . ' ' . ($n === 1 ? $word : ($pluralWord ?? $word . 's'));
}

/** "1h 25m" / "25m" from minutes. */
function fmt_minutes(int $minutes): string
{
    $h = intdiv($minutes, 60);
    $m = $minutes % 60;
    if ($h && $m) return "{$h}h {$m}m";
    if ($h)       return "{$h}h";
    return "{$m}m";
}

/** Study methods available in a session. Key => [label, short description, ionicon]. */
function study_methods(): array
{
    return [
        'flashcards' => ['Flashcards', "Recall, flip, rate. Each card comes back right before you'd forget it.", 'albums-outline'],
        'quiz'       => ['Self-Quizzing', 'Answer, rate your confidence, then see. Mistakes come back until you get them.', 'help-circle-outline'],
        'mindmap'    => ['Mind Mapping', 'Map what you remember, then compare with the reference.', 'git-network-outline'],
        'speednotes' => ['Speed Notes', 'Write down everything you remember, then find the gaps.', 'flash-outline'],
        'cloze'      => ['Fill in the Blanks', 'Complete key passages from memory.', 'create-outline'],
        'feynman'    => ['Feynman Technique', "Explain a concept simply, then answer your student's questions.", 'chatbubbles-outline'],
        'elaborate'  => ['Why & How', 'Explain why each fact is true or how two ideas connect, then check your reasoning.', 'bulb-outline'],
        'contrast'   => ['Tell Them Apart', 'Sort examples between look-alike ideas until you can tell them apart.', 'git-compare-outline'],
        'spoterror'  => ['Spot the Error', 'Find and fix the mistakes hidden in a short explanation.', 'search-outline'],
        'sketch'     => ['Sketch It', 'Draw a diagram from memory, then compare it with the source.', 'brush-outline'],
        'worked'     => ['Worked Examples', 'Study a solved problem, finish a half-solved one, then solve one yourself.', 'footsteps-outline'],
        'mockexam'   => ['Mock Exam', 'A timed, mixed test with no hints. Results and review at the end.', 'school-outline'],
    ];
}

/** Map legacy method labels ("Flash Cards") to the current keys. */
function normalize_method_keys(array $methods): array
{
    $legacy = [
        'Flash Cards' => 'flashcards', 'Self-Quizzing' => 'quiz', 'Mindmapping' => 'mindmap',
        'Speed Notes' => 'speednotes', 'Fill in the Blanks' => 'cloze',
    ];
    $valid = array_keys(study_methods());
    $out = [];
    foreach ($methods as $m) {
        $m = $legacy[$m] ?? $m;
        if (in_array($m, $valid, true) && !in_array($m, $out, true)) {
            $out[] = $m;
        }
    }
    return $out;
}

/** Best-effort client IP (used only for rate limiting). */
function client_ip(): string
{
    return (string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
}
