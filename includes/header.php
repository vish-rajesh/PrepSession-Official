<?php
/**
 * Shared page head + top navigation + auth modal.
 *
 * Set these before including:
 *   $page_title  string           (defaults to "PrepSession")
 *   $page_css    string|string[]  legacy page stylesheet(s), loaded BEFORE theme.css
 *   $extra_css   string[]         stylesheets loaded AFTER theme.css + app.css (new pages)
 *   $active      string           nav highlight: home | about | study | dashboard | create | account
 *   $body_class  string           e.g. 'app' for the light app shell
 *   $extra_head  string           optional raw HTML injected into <head>
 *   $bare        bool             no navigation or auth modal (pop-out windows)
 */

if (!defined('APP_ROOT')) {
    require_once __DIR__ . '/config.php';
}
require_once __DIR__ . '/voice.php';

$page_title = $page_title ?? 'PrepSession';
$page_css   = $page_css ?? [];
$extra_css  = $extra_css ?? [];
$active     = $active ?? '';
$body_class = $body_class ?? '';
$extra_head = $extra_head ?? '';
$bare       = $bare ?? false;
$cssFiles   = is_array($page_css) ? $page_css : [$page_css];
$user       = current_user();
$userSettings = $user ? public_settings(get_user_settings((int) $user['id'])) : null;
$theme      = $userSettings['theme'] ?? 'light';
$initial    = $user ? mb_strtoupper(mb_substr($user['username'], 0, 1)) : '';
// Friends: new requests and room invites for the nav badge, and the room you're in (its window follows you).
$social = null;
if ($user && !$bare) {
    touch_presence((int) $user['id']);
    $social = social_pulse((int) $user['id']) + ['room' => room_active_for((int) $user['id'])];
}
$social_badge = $social ? $social['requests'] + count($social['invites']) : 0;
// Cache-busting version: changes whenever any stylesheet or script changes, so a
// browser can never keep an old theme (versioned assets are cached as immutable).
$asset_v    = (static function (): string {
    if (($sha = (string) getenv('VERCEL_GIT_COMMIT_SHA')) !== '') return substr($sha, 0, 8); // file times aren't kept on Vercel
    $latest = 0;
    foreach (array_merge(glob(APP_ROOT . '/assets/css/*.css') ?: [], glob(APP_ROOT . '/assets/js/*.js') ?: [], [APP_ROOT . '/theme.css', APP_ROOT . '/auth.js']) as $f) {
        $latest = max($latest, (int) @filemtime($f));
    }
    return base_convert((string) $latest, 10, 36);
})();
?>
<!DOCTYPE html>
<html lang="en" data-theme="<?= e($theme) ?>">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title><?= e($page_title) ?></title>
    <?php
      // Link previews (LinkedIn, iMessage, Discord, X…): title, description and a 1200×627 card.
      $page_description = $page_description ?? 'A workout circuit for your brain: turn notes, slides or a photo of your handwriting into flashcards, quizzes and mind maps, then follow a guided, science-backed study session.';
      $share_url = app_url(ltrim((string) parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH), '/'));
    ?>
    <meta name="description" content="<?= e($page_description) ?>" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="PrepSession" />
    <meta property="og:title" content="<?= e($page_title) ?>" />
    <meta property="og:description" content="<?= e($page_description) ?>" />
    <meta property="og:url" content="<?= e($share_url) ?>" />
    <meta property="og:image" content="<?= e(app_url('assets/img/brand/og-image.jpg')) ?>" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="627" />
    <meta property="og:image:alt" content="PrepSession: a workout circuit for your brain. Flashcards, quizzes, mind maps and guided study sessions." />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="theme-color" content="#12302b" />
    <link rel="icon" href="favicon.ico" sizes="48x48" />
    <link rel="icon" type="image/png" sizes="32x32" href="assets/img/brand/icon-32.png" />
    <link rel="icon" type="image/png" sizes="96x96" href="assets/img/brand/icon-96.png" />
    <link rel="apple-touch-icon" href="assets/img/brand/apple-touch-icon.png" />
    <link rel="manifest" href="manifest.webmanifest" />
    <meta name="apple-mobile-web-app-title" content="PrepSession" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600..800&family=Pixelify+Sans:wght@500..700&family=Poppins:wght@400;500;600;700&family=VT323&display=swap" rel="stylesheet" />
    <?php foreach ($cssFiles as $css): ?>
    <link rel="stylesheet" href="<?= e($css) ?>" />
    <?php endforeach; ?>
    <!-- Shared design system: loaded after legacy page CSS so the chrome stays consistent site-wide. -->
    <link rel="stylesheet" href="theme.css?v=<?= $asset_v ?>" />
    <link rel="stylesheet" href="assets/css/app.css?v=<?= $asset_v ?>" />
    <?php foreach ($extra_css as $css): ?>
    <link rel="stylesheet" href="<?= e($css) ?>?v=<?= $asset_v ?>" />
    <?php endforeach; ?>
    <!-- The webcore theme layer goes last so it can restyle every component. -->
    <link rel="stylesheet" href="assets/css/webcore.css?v=<?= $asset_v ?>" />
    <link rel="stylesheet" href="assets/css/tools.css?v=<?= $asset_v ?>" />
    <?= $extra_head ?>
    <script>
      // Auth state, CSRF token and preferences for client scripts.
      window.PREP = {
        loggedIn: <?= $user ? 'true' : 'false' ?>,
        user: <?= $user ? json_encode(['id' => (int) $user['id'], 'username' => $user['username'], 'email' => $user['email']]) : 'null' ?>,
        csrf: <?= json_encode(csrf_token()) ?>,
        settings: <?= json_encode($userSettings) ?>,
        dev: <?= is_dev() ? 'true' : 'false' ?>,
        voice: <?= $user && user_is_verified($user) && voice_configured() ? 'true' : 'false' ?>,
        verified: <?= $user && user_is_verified($user) ? 'true' : 'false' ?>,
        social: <?= json_encode($social) ?>,
        uploadMaxMb: <?= max(1, (int) config('UPLOAD_MAX_MB')) ?>,
        spotify: <?= json_encode(trim((string) config('SPOTIFY_CLIENT_ID')) !== '' ? ['clientId' => (string) config('SPOTIFY_CLIENT_ID'), 'redirect' => (string) (config('SPOTIFY_REDIRECT_URI') ?: app_url('spotify_callback.php'))] : null) ?>
      };
    </script>
    <script>
      // Accessibility tool settings, applied before first paint (see dock.js).
      (function () {
        try {
          var a = JSON.parse(localStorage.getItem("ps_a11y") || "{}"), r = document.documentElement;
          if (a.scale && a.scale !== 1) r.style.setProperty("--a11y-scale", a.scale);
          if (a.font) r.classList.add("a11y-font");
          if (a.contrast) r.classList.add("a11y-contrast");
          if (a.motion) r.classList.add("a11y-reduce-motion");
          if (a.spacing) r.classList.add("a11y-spacing");
          if (a.links) r.classList.add("a11y-links");
          if (a.font) {
            var l = document.createElement("link");
            l.rel = "stylesheet"; l.setAttribute("data-a11y-font", "1");
            l.href = "https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&display=swap";
            document.head.appendChild(l);
          }
        } catch (e) {}
      })();
    </script>
    <script>
      // Motion layer opt-in (landing.js marks it ready; if it never loads, content shows after 3s).
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches && !document.documentElement.classList.contains("a11y-reduce-motion")) {
        document.documentElement.classList.add("js-anim");
        setTimeout(function () { if (!document.documentElement.classList.contains("anim-ready")) document.documentElement.classList.remove("js-anim"); }, 3000);
      }
    </script>
    <script src="assets/js/fsrs.js?v=<?= $asset_v ?>"></script>
    <script src="assets/js/core.js?v=<?= $asset_v ?>"></script>
  </head>
  <body class="<?= e($body_class) ?>">
    <?php if (!$bare): ?>
    <a class="skip-link" href="#main">Skip to content</a>
    <header class="site-header">
      <div class="left-nav">
        <a href="<?= $user ? 'dashboard.php' : 'home.php' ?>" class="logo-container<?= $active === 'home' ? ' active' : '' ?>" aria-label="PrepSession home">
          <picture><source srcset="assets/img/brand/wordmark.webp" type="image/webp" /><img class="logo-full" src="assets/img/brand/wordmark.png" alt="PrepSession" width="539" height="120" /></picture>
        </a>
      </div>
      <nav class="navigation" aria-label="Main">
        <?php if ($user): ?>
          <a href="dashboard.php" class="nav-link<?= $active === 'dashboard' ? ' current-page' : '' ?>">Dashboard</a>
          <a href="create.php" class="nav-link<?= $active === 'create' ? ' current-page' : '' ?>">
            <ion-icon name="sparkles-outline" aria-hidden="true"></ion-icon> New deck
          </a>
          <a href="friends.php" class="nav-link<?= $active === 'friends' ? ' current-page' : '' ?>" data-friends-link>
            <ion-icon name="people-outline" aria-hidden="true"></ion-icon> Friends<span class="nav-badge" data-friends-badge <?= $social_badge ? '' : 'hidden' ?>><?= (int) $social_badge ?></span>
          </a>
          <a href="prepSession.php" class="nav-study<?= $active === 'study' ? ' current-page' : '' ?>">STUDY</a>
          <div class="right-nav">
            <div class="user-menu">
              <button class="avatar-btn" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="Account menu">
                <span class="avatar"><?= e($initial) ?></span>
                <ion-icon name="chevron-down-outline" aria-hidden="true"></ion-icon>
              </button>
              <div class="menu" role="menu" hidden>
                <div class="menu-head">
                  <strong><?= e($user['username']) ?></strong>
                  <span><?= e($user['email']) ?></span>
                </div>
                <a role="menuitem" href="dashboard.php"><ion-icon name="grid-outline"></ion-icon> Dashboard</a>
                <a role="menuitem" href="friends.php"><ion-icon name="people-outline"></ion-icon> Friends &amp; study rooms</a>
                <a role="menuitem" href="account.php"><ion-icon name="settings-outline"></ion-icon> Account &amp; settings</a>
                <button role="menuitem" type="button" class="btnLogout"><ion-icon name="log-out-outline"></ion-icon> Log out</button>
              </div>
            </div>
          </div>
        <?php else: ?>
          <a href="create.php" class="nav-link<?= $active === 'create' ? ' current-page' : '' ?>">Upload notes</a>
          <a href="study.php" class="nav-study<?= $active === 'study' ? ' current-page' : '' ?>">STUDY</a>
          <div class="right-nav">
            <button class="btnLogin-popup" type="button">Log in</button>
            <button class="btnSignup-popup" type="button">Sign up</button>
          </div>
        <?php endif; ?>
      </nav>
    </header>

    <?php if (!$user): ?>
    <!-- Auth modal (only shown to logged-out visitors) -->
    <div class="auth-backdrop hidden" data-auth-backdrop></div>
    <div class="wrapper hidden" role="dialog" aria-modal="true" aria-labelledby="authTitle">
      <div class="win-bar" aria-hidden="true"><img src="assets/img/brand/icon-32.png" alt="" width="16" height="16" /><span class="win-title">PrepSession.exe</span></div>
      <button class="icon-close" type="button" aria-label="Close"><ion-icon name="close-outline"></ion-icon></button>

      <div class="form-box login">
        <h2 id="authTitle">Welcome back</h2>
        <p class="auth-sub">Log in to pick up where you left off.</p>
        <p class="auth-reason" hidden></p>
        <form id="loginForm" novalidate>
          <p class="auth-error" data-auth-error role="alert"></p>
          <div class="input-box">
            <span class="icon"><ion-icon name="mail-outline"></ion-icon></span>
            <input type="email" name="email" placeholder="Email" autocomplete="email" required />
          </div>
          <div class="input-box">
            <span class="icon"><ion-icon name="lock-closed-outline"></ion-icon></span>
            <input type="password" name="password" placeholder="Password" autocomplete="current-password" required />
          </div>
          <div class="remember-forgot">
            <label><input type="checkbox" name="remember" value="1" checked /> Remember me</label>
            <a href="#" class="forgot-link">Forgot password?</a>
          </div>
          <button type="submit" class="btn">Log in</button>
          <div class="login-register">
            <p>New to PrepSession? <a href="#" class="register-link">Create an account</a></p>
          </div>
        </form>
      </div>

      <div class="form-box register">
        <h2>Create your account</h2>
        <p class="auth-sub">Free. Your decks and progress sync to your account.</p>
        <p class="auth-reason" hidden></p>
        <form id="registerForm" novalidate>
          <p class="auth-error" data-auth-error role="alert"></p>
          <div class="input-box">
            <span class="icon"><ion-icon name="person-outline"></ion-icon></span>
            <input type="text" name="username" placeholder="Name" autocomplete="nickname" maxlength="50" required />
          </div>
          <div class="input-box">
            <span class="icon"><ion-icon name="mail-outline"></ion-icon></span>
            <input type="email" name="email" placeholder="Email" autocomplete="email" required />
          </div>
          <div class="input-box">
            <span class="icon"><ion-icon name="lock-closed-outline"></ion-icon></span>
            <input type="password" name="password" placeholder="Password (8+ characters)" autocomplete="new-password" minlength="8" required />
          </div>
          <div class="remember-forgot">
            <label><input type="checkbox" name="terms" required /> I agree to the terms &amp; conditions</label>
          </div>
          <button type="submit" class="btn">Create account</button>
          <div class="login-register">
            <p>Already have an account? <a href="#" class="login-link">Log in</a></p>
          </div>
        </form>
      </div>

      <div class="form-box forgot">
        <h2>Reset password</h2>
        <p class="auth-sub">Enter your email and we'll send you a reset link.</p>
        <form id="forgotForm" novalidate>
          <p class="auth-error" data-auth-error role="alert"></p>
          <p class="auth-ok" data-auth-ok role="status"></p>
          <div class="input-box">
            <span class="icon"><ion-icon name="mail-outline"></ion-icon></span>
            <input type="email" name="email" placeholder="Email" autocomplete="email" required />
          </div>
          <button type="submit" class="btn">Send reset link</button>
          <div class="login-register">
            <p><a href="#" class="login-link">Back to log in</a></p>
          </div>
        </form>
      </div>
    </div>
    <?php endif; ?>
    <?php endif; /* !$bare */ ?>
    <?php if ($user && !user_is_verified($user) && !$bare && basename((string) ($_SERVER['SCRIPT_NAME'] ?? '')) !== 'verify.php'): ?>
    <div class="verify-banner" role="status">
      <img src="assets/img/icons/notepad.png" class="px" alt="" width="16" height="16" />
      <span class="grow">Check your inbox: we sent a link to <strong><?= e($user['email']) ?></strong>. Open it to unlock AI features and voices.</span>
      <?php if (is_dev() && !empty($_SESSION['dev_verify_link'])): ?><a class="verify-dev" href="<?= e($_SESSION['dev_verify_link']) ?>">Dev: open the link</a><?php endif; ?>
      <button type="button" class="ui-btn sm ghost" data-resend-verify>Resend email</button>
    </div>
    <?php endif; ?>
    <main id="main">
