<?php
/**
 * Auth API (POST, JSON). Actions:
 *   register | login | logout | forgot | reset            (public)
 *   profile | password | delete | resend_verification     (logged in)
 */
require_once __DIR__ . '/../includes/config.php';

$body   = require_post_csrf();
$action = (string) ($body['action'] ?? '');

$respondWithUser = static function (array $extra = []): never {
    $user = current_user(true);
    json_response([
        'ok'   => true,
        'user' => ['id' => (int) $user['id'], 'username' => $user['username'], 'email' => $user['email']],
        'csrf' => csrf_token(),
    ] + $extra);
};

switch ($action) {
    case 'register':
        $result = register_user(
            (string) ($body['username'] ?? ''),
            (string) ($body['email'] ?? ''),
            (string) ($body['password'] ?? '')
        );
        if (!$result['ok']) json_error($result['error'], 422);
        // Came through a friend's invite or a shared deck: credit them, and land on what they shared.
        $landing = referral_apply((int) $result['user_id']);
        $respondWithUser(['redirect' => $landing ?? safe_next($body['next'] ?? null), 'verify_sent' => true, 'landing' => $landing !== null]);

    case 'login':
        $result = login_user(
            (string) ($body['email'] ?? ''),
            (string) ($body['password'] ?? ''),
            !empty($body['remember'])
        );
        if (!$result['ok']) json_error($result['error'], 422);
        $respondWithUser(['redirect' => safe_next($body['next'] ?? null)]);

    case 'logout':
        logout_user();
        json_response(['ok' => true]);

    case 'forgot':
        $email = (string) ($body['email'] ?? '');
        if (!filter_var(trim($email), FILTER_VALIDATE_EMAIL)) {
            json_error('Enter a full email address, like name@example.com.', 422);
        }
        $devLink = request_password_reset($email);
        json_response([
            'ok' => true,
            'message' => "If an account exists for that email, we've sent a reset link.",
            'dev_link' => $devLink,
        ]);

    case 'reset':
        $result = reset_password((string) ($body['token'] ?? ''), (string) ($body['password'] ?? ''));
        if (!$result['ok']) json_error($result['error'], 422);
        $respondWithUser();
}

// ---- Logged-in account actions ----------------------------------------
$user = require_login_api();
$uid  = (int) $user['id'];

switch ($action) {
    case 'profile':
        $result = update_profile($uid, (string) ($body['username'] ?? ''), (string) ($body['email'] ?? ''));
        if (!$result['ok']) json_error($result['error'], 422);
        $respondWithUser(['verify_sent' => !empty($result['verify_sent'])]);

    case 'resend_verification':
        if (user_is_verified($user)) json_response(['ok' => true, 'already' => true]);
        if (!rate_limit_hit('verify:' . $uid, 3, 3600)) json_error("We've sent a few links already. Check your spam folder, or try again in an hour.", 429);
        send_verification_email($uid, $user['email'], $user['username']);
        json_response(['ok' => true, 'message' => 'Sent. Check your inbox (and spam folder) for ' . $user['email'] . '.', 'dev_link' => is_dev() ? ($_SESSION['dev_verify_link'] ?? null) : null]);

    case 'password':
        $result = change_password($uid, (string) ($body['current'] ?? ''), (string) ($body['new'] ?? ''));
        if (!$result['ok']) json_error($result['error'], 422);
        json_response(['ok' => true]);

    case 'delete':
        if (!verify_user_password($uid, (string) ($body['password'] ?? ''))) {
            json_error('Incorrect password.', 422);
        }
        delete_account($uid);
        json_response(['ok' => true]);
}

json_error('Unknown action.');
