<?php
/**
 * PrepSession local configuration.
 *
 *   1. Copy this file to config.local.php   (cp config.local.example.php config.local.php)
 *   2. Paste your Gemini API key below.     (free key: https://aistudio.google.com/app/apikey)
 *
 * config.local.php is git-ignored, so your key never gets committed.
 * Any value here can also be supplied as a real environment variable.
 */
return [
    // ---- AI (required for note → deck generation) ----------------------
    'GEMINI_API_KEY' => 'PASTE_YOUR_GEMINI_API_KEY_HERE',

    // Primary model, plus fallbacks (comma-separated, tried in order) used
    // automatically if a model is unavailable or overloaded. Change these if
    // Google renames models.
    'GEMINI_MODEL'          => 'gemini-3.6-flash',
    'GEMINI_FALLBACK_MODEL' => 'gemini-3.5-flash,gemini-3.5-flash-lite',

    // Max AI requests per user per day (protects your API bill).
    'AI_DAILY_LIMIT' => 60,

    // ---- Voice: ElevenLabs (optional) ------------------------------------
    // Read-aloud (flashcards, quizzes, the AI "student", the Read aloud tool) and
    // voice input. Leave empty to use the browser's built-in speech instead.
    'ELEVENLABS_API_KEY'  => '',
    'ELEVENLABS_VOICE_ID' => 'JBFqnCBsd6RMkjVDRZzb',
    'VOICE_DAILY_CHARS'   => 20000,   // per user per day (protects your credits)

    // ---- Music: Spotify (optional) --------------------------------------
    // Create an app at developer.spotify.com/dashboard, add the redirect URI
    // http://127.0.0.1:8000/spotify_callback.php (Spotify doesn't accept "localhost"),
    // and paste the Client ID here. No client secret is needed (PKCE).
    // Development-mode apps work for up to 5 allowlisted users, and playback
    // control needs Spotify Premium. Without this, the player uses Spotify embeds.
    'SPOTIFY_CLIENT_ID'    => '',
    'SPOTIFY_REDIRECT_URI' => '',

    // ---- App -----------------------------------------------------------
    // 'development' shows PHP errors and prints password-reset links on screen.
    // Set to 'production' when you deploy.
    'APP_ENV' => 'development',

    // Public base URL, used for share links + reset emails. Leave blank to auto-detect.
    'APP_URL' => '',

    // Accounts (by email) that can approve or remove guestbook reviews on review.php.
    // Reviews are checked by Gemini first; anything it can't decide waits for an admin.
    'ADMIN_EMAILS' => '',

    // Where the SQLite database lives. In production, point this OUTSIDE
    // the web root (e.g. '/var/lib/prepsession').
    // 'DATA_DIR' => '/var/lib/prepsession',

    // ---- Email (password resets) ---------------------------------------
    // Off = reset links are written to data/mail.log instead of being emailed.
    'MAIL_ENABLED' => false,
    'MAIL_FROM'    => 'no-reply@yourdomain.com',

    // Recommended for hosting: send through SMTP (sign-up verification + password resets).
    // Any provider works: Resend, Brevo, Mailgun, SendGrid, Postmark, or Gmail with an app password.
    // 'SMTP_HOST'   => 'smtp.resend.com',
    // 'SMTP_PORT'   => 587,          // 587 = STARTTLS, 465 = TLS
    // 'SMTP_USER'   => 'resend',
    // 'SMTP_PASS'   => 'your-smtp-password-or-api-key',
    // 'MAIL_FROM_NAME' => 'PrepSession',
];
