<?php
/**
 * Authentication: accounts, sessions, "remember me", password resets, CSRF,
 * and login throttling. Passwords use password_hash() (bcrypt/argon per PHP
 * default). No third-party libraries required.
 */

declare(strict_types=1);

const REMEMBER_COOKIE = 'PREPREMEMBER';
const REMEMBER_DAYS   = 30;
const MIN_PASSWORD    = 8;

/** Currently logged-in user row, or null. Cached per request. */
function current_user(bool $refresh = false): ?array
{
    static $cached = false;
    static $user = null;
    if ($cached && !$refresh) {
        return $user;
    }
    $cached = true;

    $uid = $_SESSION['user_id'] ?? null;
    if (!$uid) {
        return $user = null;
    }
    $stmt = db()->prepare('SELECT id, username, email, created_at, email_verified_at FROM users WHERE id = ?');
    $stmt->execute([$uid]);
    $row = $stmt->fetch();
    if (!$row) {
        unset($_SESSION['user_id']);
    }
    return $user = ($row ?: null);
}

function is_logged_in(): bool
{
    return current_user() !== null;
}

/** Guard a page: send visitors to the login modal, then back here. */
function require_login(): void
{
    if (!is_logged_in()) {
        $next = $_SERVER['REQUEST_URI'] ?? '';
        redirect('home.php?auth=login' . ($next ? '&next=' . rawurlencode($next) : ''));
    }
}

/** Guard an API endpoint: 401 JSON if not authenticated. */
function require_login_api(): array
{
    $user = current_user();
    if ($user === null) {
        json_error('Log in to continue.', 401);
    }
    return $user;
}

/** Only allow same-site relative redirects after login (no open redirects). */
function safe_next(?string $next): string
{
    $next = (string) $next;
    if ($next === '' || !preg_match('#^/?[A-Za-z0-9_\-./?=&%]*$#', $next) || str_starts_with($next, '//')) {
        return 'dashboard.php';
    }
    return $next;
}

// ---- CSRF ---------------------------------------------------------------

function csrf_token(): string
{
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf'];
}

function csrf_check(?string $token): bool
{
    return is_string($token) && !empty($_SESSION['csrf'])
        && hash_equals($_SESSION['csrf'], $token);
}

// ---- Rate limiting --------------------------------------------------------

/**
 * Fixed-window counter. Returns true if the action is allowed (and records it).
 */
function rate_limit_hit(string $bucket, int $max, int $windowSec): bool
{
    $pdo = db();
    $stmt = $pdo->prepare('SELECT hits, window_at FROM rate_limits WHERE bucket = ?');
    $stmt->execute([$bucket]);
    $row = $stmt->fetch();
    $now = time();

    if (!$row || strtotime($row['window_at'] . ' UTC') + $windowSec < $now) {
        $pdo->prepare('INSERT INTO rate_limits (bucket, hits, window_at) VALUES (?, 1, ?)
                       ON CONFLICT (bucket) DO UPDATE SET hits = 1, window_at = excluded.window_at')
            ->execute([$bucket, now_utc()]);
        return true;
    }
    if ((int) $row['hits'] >= $max) {
        return false;
    }
    $pdo->prepare('UPDATE rate_limits SET hits = hits + 1 WHERE bucket = ?')->execute([$bucket]);
    return true;
}

function rate_limit_clear(string $bucket): void
{
    db()->prepare('DELETE FROM rate_limits WHERE bucket = ?')->execute([$bucket]);
}

// ---- Registration / login -----------------------------------------------

function validate_password(string $password): ?string
{
    if (strlen($password) < MIN_PASSWORD) {
        return 'Use a password with at least ' . MIN_PASSWORD . ' characters.';
    }
    if (strlen($password) > 200) {
        return "That password is too long. Use 200 characters or fewer.";
    }
    return null;
}

/**
 * @return array{ok:bool, error?:string, user_id?:int}
 */
function register_user(string $username, string $email, string $password): array
{
    $username = clean_text($username, 50);
    $email = strtolower(trim($email));

    if ($username === '') {
        return ['ok' => false, 'error' => 'Enter a username.'];
    }
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 254) {
        return ['ok' => false, 'error' => 'Enter a full email address, like name@example.com.'];
    }
    if ($err = validate_password($password)) {
        return ['ok' => false, 'error' => $err];
    }
    if (!rate_limit_hit('register:' . client_ip(), 10, 3600)) {
        return ['ok' => false, 'error' => 'Too many sign-ups from this network. Try again later.'];
    }

    $check = db()->prepare('SELECT 1 FROM users WHERE email = ?');
    $check->execute([$email]);
    if ($check->fetch()) {
        return ['ok' => false, 'error' => 'An account with that email already exists. Try logging in.'];
    }

    $hash = password_hash($password, PASSWORD_DEFAULT);
    $stmt = db()->prepare('INSERT INTO users (username, email, password_hash, last_login_at) VALUES (?, ?, ?, ?)');
    $stmt->execute([$username, $email, $hash, now_utc()]);
    $userId = (int) db()->lastInsertId();

    db()->prepare('INSERT INTO settings (user_id) VALUES (?)')->execute([$userId]);

    start_user_session($userId);
    send_verification_email($userId, $email, $username);
    return ['ok' => true, 'user_id' => $userId];
}

// ---- Email verification -------------------------------------------------

const VERIFY_TTL = 172800; // 48 hours

function user_is_verified(?array $user): bool
{
    return $user !== null && !empty($user['email_verified_at']);
}

/**
 * Email a fresh verification link (older unused links for the user stop working).
 * In development without mail, the link is kept in the session so the banner can show it.
 */
function send_verification_email(int $userId, string $email, string $username): bool
{
    $pdo = db();
    $pdo->prepare('DELETE FROM email_verifications WHERE user_id = ? AND used_at IS NULL')->execute([$userId]);
    $token = bin2hex(random_bytes(32));
    $pdo->prepare('INSERT INTO email_verifications (user_id, email, token_hash, expires_at) VALUES (?, ?, ?, ?)')
        ->execute([$userId, $email, hash('sha256', $token), gmdate('Y-m-d H:i:s', time() + VERIFY_TTL)]);
    $link = app_url('verify.php?token=' . $token);
    if (is_dev() && mail_transport() === 'log') {
        $_SESSION['dev_verify_link'] = $link;
    }
    $text = "Hi $username,\n\nWelcome to PrepSession! Confirm this is your email address so we can keep your account safe:\n\n$link\n\n"
          . "The link works for 48 hours. If you didn't create an account, you can ignore this email.";
    $html = mail_html('Confirm your email', "Hi $username, welcome to PrepSession! Confirm this is your email address so we can keep your account safe and send you password resets.",
        'Confirm my email', $link, "This link works for 48 hours. If you didn't create a PrepSession account, you can ignore this email.");
    return send_mail($email, 'Confirm your PrepSession email', $text, $html);
}

/** @return array{ok:bool, error?:string, user_id?:int} */
function verify_email_token(string $token): array
{
    $stmt = db()->prepare('SELECT v.*, u.email AS current_email FROM email_verifications v JOIN users u ON u.id = v.user_id WHERE v.token_hash = ?');
    $stmt->execute([hash('sha256', $token)]);
    $row = $stmt->fetch();
    if (!$row) return ['ok' => false, 'error' => "This link doesn't work anymore. A newer one may have been sent: use the latest email, or send a fresh link from your account."];
    if ($row['used_at']) return ['ok' => true, 'user_id' => (int) $row['user_id'], 'already' => true];
    if (strtotime($row['expires_at'] . ' UTC') < time()) return ['ok' => false, 'error' => 'This link has expired. Log in and send yourself a new one.'];
    if (strtolower($row['email']) !== strtolower($row['current_email'])) return ['ok' => false, 'error' => 'This link was for a different email address. Send a new one from your account.'];
    $pdo = db();
    // First confirmation ever (not a changed email): reward whoever invited them.
    $before = $pdo->prepare('SELECT COUNT(*) FROM email_verifications WHERE user_id = ? AND used_at IS NOT NULL');
    $before->execute([$row['user_id']]);
    $first = (int) $before->fetchColumn() === 0;
    $pdo->prepare('UPDATE users SET email_verified_at = ? WHERE id = ?')->execute([now_utc(), $row['user_id']]);
    $pdo->prepare('UPDATE email_verifications SET used_at = ? WHERE id = ?')->execute([now_utc(), $row['id']]);
    unset($_SESSION['dev_verify_link']);
    if ($first) referral_reward((int) $row['user_id']);
    return ['ok' => true, 'user_id' => (int) $row['user_id']];
}

/**
 * @return array{ok:bool, error?:string, user_id?:int}
 */
function login_user(string $email, string $password, bool $remember = false): array
{
    $email = strtolower(trim($email));
    $bucket = 'login:' . sha1($email . '|' . client_ip());
    $emailBucket = 'login-email:' . sha1($email);

    // Per email+IP (fast lockout) and per email across all IPs (stops IP rotation).
    if (!rate_limit_hit($bucket, 6, 900) || !rate_limit_hit($emailBucket, 30, 3600)) {
        return ['ok' => false, 'error' => 'Too many tries in a row. Wait 15 minutes, then try again.'];
    }

    $stmt = db()->prepare('SELECT id, password_hash FROM users WHERE email = ?');
    $stmt->execute([$email]);
    $row = $stmt->fetch();

    // Verify against a dummy hash when the user doesn't exist so timing doesn't leak accounts.
    $hash = $row['password_hash'] ?? '$2y$12$lyBTaNYws0Rg6hicVFvXy.g7mdbuWOXyjcr9ScRQOogYUwIkTEiOu';
    if (!password_verify($password, $hash) || !$row) {
        return ['ok' => false, 'error' => "That email and password don't match. Check for typos, or reset your password."];
    }

    rate_limit_clear($bucket);
    rate_limit_clear($emailBucket);
    $userId = (int) $row['id'];

    if (password_needs_rehash($row['password_hash'], PASSWORD_DEFAULT)) {
        db()->prepare('UPDATE users SET password_hash = ? WHERE id = ?')
            ->execute([password_hash($password, PASSWORD_DEFAULT), $userId]);
    }
    db()->prepare('UPDATE users SET last_login_at = ? WHERE id = ?')->execute([now_utc(), $userId]);

    start_user_session($userId);
    if ($remember) {
        issue_remember_token($userId);
    }
    return ['ok' => true, 'user_id' => $userId];
}

function start_user_session(int $userId): void
{
    session_regenerate_id(true);
    $_SESSION['user_id'] = $userId;
    current_user(true);
}

function logout_user(): void
{
    clear_remember_token();
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $params = session_get_cookie_params();
        setcookie(session_name(), '', time() - 42000, $params['path'], $params['domain'], $params['secure'], $params['httponly']);
    }
    session_destroy();
}

// ---- Remember me (selector/validator pattern) ---------------------------

function set_remember_cookie(string $value, int $expires): void
{
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
    setcookie(REMEMBER_COOKIE, $value, [
        'expires'  => $expires,
        'path'     => '/',
        'httponly' => true,
        'secure'   => $https,
        'samesite' => 'Lax',
    ]);
}

function issue_remember_token(int $userId): void
{
    $selector  = bin2hex(random_bytes(9));
    $validator = bin2hex(random_bytes(32));
    $expires   = time() + REMEMBER_DAYS * 86400;
    db()->prepare('INSERT INTO auth_tokens (user_id, selector, validator_hash, expires_at) VALUES (?, ?, ?, ?)')
        ->execute([$userId, $selector, hash('sha256', $validator), gmdate('Y-m-d H:i:s', $expires)]);
    set_remember_cookie($selector . ':' . $validator, $expires);
}

function try_remember_login(): void
{
    $cookie = $_COOKIE[REMEMBER_COOKIE] ?? '';
    if (!is_string($cookie) || !str_contains($cookie, ':')) {
        return;
    }
    [$selector, $validator] = explode(':', $cookie, 2);
    try {
        $stmt = db()->prepare('SELECT * FROM auth_tokens WHERE selector = ?');
        $stmt->execute([$selector]);
        $row = $stmt->fetch();
    } catch (Throwable $e) {
        return;
    }
    if (!$row || strtotime($row['expires_at'] . ' UTC') < time()
        || !hash_equals($row['validator_hash'], hash('sha256', $validator))) {
        set_remember_cookie('', time() - 3600);
        return;
    }
    // Rotate the token on every use so a stolen cookie has a short shelf life.
    db()->prepare('DELETE FROM auth_tokens WHERE id = ?')->execute([$row['id']]);
    start_user_session((int) $row['user_id']);
    issue_remember_token((int) $row['user_id']);
}

function clear_remember_token(): void
{
    $cookie = $_COOKIE[REMEMBER_COOKIE] ?? '';
    if (is_string($cookie) && str_contains($cookie, ':')) {
        [$selector] = explode(':', $cookie, 2);
        db()->prepare('DELETE FROM auth_tokens WHERE selector = ?')->execute([$selector]);
    }
    set_remember_cookie('', time() - 3600);
}

// ---- Password reset -----------------------------------------------------

/**
 * Create a reset link for an email (if an account exists). Always reports
 * success to the caller so the endpoint can't be used to probe for accounts.
 * Returns the link in development mode only (for local testing).
 */
function request_password_reset(string $email): ?string
{
    $email = strtolower(trim($email));
    if (!rate_limit_hit('reset:' . client_ip(), 5, 3600)) {
        return null;
    }
    $stmt = db()->prepare('SELECT id, username FROM users WHERE email = ?');
    $stmt->execute([$email]);
    $user = $stmt->fetch();
    if (!$user) {
        return null;
    }

    $token = bin2hex(random_bytes(32));
    db()->prepare('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
        ->execute([$user['id'], hash('sha256', $token), gmdate('Y-m-d H:i:s', time() + 3600)]);
    $link = app_url('reset.php?token=' . $token);

    $body = "Hi {$user['username']},\n\nReset your password here (valid for 1 hour):\n$link\n\n"
          . "If you didn't ask for this, you can ignore this email.";
    send_mail($email, 'Reset your PrepSession password', $body,
        mail_html('Reset your password', "Hi {$user['username']}, someone (hopefully you) asked to reset your PrepSession password.", 'Choose a new password', $link,
            "This link works for 1 hour. If you didn't ask for this, you can ignore this email; your password won't change."));
    return is_dev() && mail_transport() === 'log' ? $link : null;
}

/** @return array{ok:bool, error?:string} */
function reset_password(string $token, string $password): array
{
    if ($err = validate_password($password)) {
        return ['ok' => false, 'error' => $err];
    }
    $stmt = db()->prepare('SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL');
    $stmt->execute([hash('sha256', $token)]);
    $row = $stmt->fetch();
    if (!$row || strtotime($row['expires_at'] . ' UTC') < time()) {
        return ['ok' => false, 'error' => 'This reset link has expired or was already used. Ask for a new one from the log-in page.'];
    }
    $pdo = db();
    $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ?')
        ->execute([password_hash($password, PASSWORD_DEFAULT), $row['user_id']]);
    $pdo->prepare('UPDATE password_resets SET used_at = ? WHERE id = ?')->execute([now_utc(), $row['id']]);
    // Log out everywhere else.
    $pdo->prepare('DELETE FROM auth_tokens WHERE user_id = ?')->execute([$row['user_id']]);
    start_user_session((int) $row['user_id']);
    return ['ok' => true];
}

// ---- Account management -------------------------------------------------

/** @return array{ok:bool, error?:string} */
function update_profile(int $userId, string $username, string $email): array
{
    $username = clean_text($username, 50);
    $email = strtolower(trim($email));
    if ($username === '') {
        return ['ok' => false, 'error' => 'Enter a username.'];
    }
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
        return ['ok' => false, 'error' => 'Enter a full email address, like name@example.com.'];
    }
    $check = db()->prepare('SELECT 1 FROM users WHERE email = ? AND id != ?');
    $check->execute([$email, $userId]);
    if ($check->fetch()) {
        return ['ok' => false, 'error' => 'That email is already used by another account.'];
    }
    $old = db()->prepare('SELECT email FROM users WHERE id = ?');
    $old->execute([$userId]);
    $changed = strtolower((string) $old->fetchColumn()) !== $email;
    // A new email address has to be verified again.
    db()->prepare('UPDATE users SET username = ?, email = ?' . ($changed ? ', email_verified_at = NULL' : '') . ' WHERE id = ?')->execute([$username, $email, $userId]);
    if ($changed) send_verification_email($userId, $email, $username);
    return ['ok' => true, 'verify_sent' => $changed];
}

function verify_user_password(int $userId, string $password): bool
{
    $stmt = db()->prepare('SELECT password_hash FROM users WHERE id = ?');
    $stmt->execute([$userId]);
    $hash = $stmt->fetchColumn();
    return $hash && password_verify($password, $hash);
}

/** @return array{ok:bool, error?:string} */
function change_password(int $userId, string $current, string $new): array
{
    if (!verify_user_password($userId, $current)) {
        return ['ok' => false, 'error' => "That isn't your current password. Try again."];
    }
    if ($err = validate_password($new)) {
        return ['ok' => false, 'error' => $err];
    }
    db()->prepare('UPDATE users SET password_hash = ? WHERE id = ?')
        ->execute([password_hash($new, PASSWORD_DEFAULT), $userId]);
    db()->prepare('DELETE FROM auth_tokens WHERE user_id = ?')->execute([$userId]);
    return ['ok' => true];
}

function delete_account(int $userId): void
{
    // ON DELETE CASCADE removes decks, cards, reviews, sessions, settings, tokens.
    db()->prepare('DELETE FROM users WHERE id = ?')->execute([$userId]);
    logout_user();
}

// ---- Settings -----------------------------------------------------------

/** Fetch a user's settings row (creating defaults if missing). */
function get_user_settings(int $userId): array
{
    $stmt = db()->prepare('SELECT * FROM settings WHERE user_id = ?');
    $stmt->execute([$userId]);
    $row = $stmt->fetch();
    if (!$row) {
        db()->prepare('INSERT INTO settings (user_id) VALUES (?)')->execute([$userId]);
        $stmt->execute([$userId]);
        $row = $stmt->fetch();
    }
    return $row;
}

/** Settings shaped for the client. */
function public_settings(array $s): array
{
    $methods = normalize_method_keys(json_decode($s['methods'], true) ?: []);
    return [
        'session_minutes'   => (int) $s['session_minutes'],
        'break_min'         => (int) $s['break_min'],
        'daily_goal_min'    => (int) $s['daily_goal_min'],
        'methods'           => $methods ?: ['flashcards', 'quiz'],
        'interleave'        => (bool) $s['interleave'],
        'sound'             => (bool) $s['sound'],
        'new_cards_per_day' => (int) $s['new_cards_per_day'],
        'theme'             => in_array($s['theme'], ['light', 'dark', 'system'], true) ? $s['theme'] : 'light',
        'desired_retention' => (float) ($s['desired_retention'] ?? 0.9),
        'focus_block_min'   => (int) ($s['focus_block_min'] ?? 25),
        'confidence_check'  => (bool) ($s['confidence_check'] ?? 1),
        'show_presence'     => (bool) ($s['show_presence'] ?? 1),
    ];
}
