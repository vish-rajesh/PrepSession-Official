<?php
/**
 * Guestbook reviews. Nothing goes public without a check: quick local rules
 * first (links, contact details, strong language), then Gemini moderation
 * (appropriate? the writer's own words? about PrepSession?). If AI isn't
 * available, reviews wait for an admin (ADMIN_EMAILS) to approve them.
 */

declare(strict_types=1);

const GUESTBOOK_MAX_WORDS = 100;
const GUESTBOOK_MAX_CHARS = 800;

function guestbook_published(int $limit = 12): array
{
    $stmt = db()->prepare("SELECT id, name, rating, body, published_at FROM guestbook WHERE status = 'published' ORDER BY published_at DESC, id DESC LIMIT ?");
    $stmt->execute([$limit]);
    return $stmt->fetchAll();
}

function guestbook_is_admin(?array $user): bool
{
    if (!$user) return false;
    $admins = array_filter(array_map(fn($e) => mb_strtolower(trim($e)), explode(',', (string) config('ADMIN_EMAILS'))));
    return in_array(mb_strtolower((string) $user['email']), $admins, true);
}

function guestbook_ip_hash(): string
{
    return substr(hash('sha256', client_ip() . '|' . DB_PATH), 0, 32);
}

function guestbook_word_count(string $text): int
{
    return preg_match_all('/\S+/u', $text);
}

/** Fast checks that don't need AI. Each flag quotes the exact words to change. */
function guestbook_local_flags(string $name, string $text): array
{
    $flags = [];
    $both = $name . "\n" . $text;
    $noEmails = preg_replace('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i', ' ', $both) ?? $both; // an email's domain isn't a link
    if (preg_match('~(https?://\S+|www\.\S+|\b[a-z0-9-]+\.(?:com|net|org|io|co|ly|gg|xyz|me|info|biz|ru|cn|tk)\b\S*)~i', $noEmails, $m)) {
        $flags[] = ['type' => 'spam', 'label' => 'Link', 'quote' => $m[1], 'reason' => "Links aren't allowed in the guestbook."];
    }
    if (preg_match('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i', $both, $m)) {
        $flags[] = ['type' => 'personal_info', 'label' => 'Personal information', 'quote' => $m[0], 'reason' => "Please don't post email addresses."];
    }
    if (preg_match('/\+?\d[\d\s().-]{8,}\d/', $both, $m) && preg_match_all('/\d/', $m[0]) >= 9) {
        $flags[] = ['type' => 'personal_info', 'label' => 'Personal information', 'quote' => trim($m[0]), 'reason' => "Please don't post phone numbers."];
    }
    if (preg_match('/\b(f+u+c+k\w*|sh[i1]t\w*|c+u+n+t\w*|b[i1]tch\w*|a+s+s+h+o+l+e\w*|wh[o0]re\w*|d[i1]ckhead\w*)\b/iu', $both, $m)) {
        $flags[] = ['type' => 'profanity', 'label' => 'Strong language', 'quote' => $m[1], 'reason' => 'Please keep the guestbook free of strong language.'];
    }
    return $flags;
}

function guestbook_insert(?int $userId, string $name, int $rating, string $text, string $status, array $moderation): int
{
    db()->prepare('INSERT INTO guestbook (user_id, name, rating, body, status, moderation, ip_hash, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$userId, $name, $rating, $text, $status, json_encode($moderation, JSON_UNESCAPED_UNICODE), guestbook_ip_hash(), $status === 'published' ? now_utc() : null]);
    return (int) db()->lastInsertId();
}

/** "June 2, 2026" for a UTC timestamp. */
function guestbook_date(?string $utc): string
{
    $ts = $utc ? strtotime($utc . ' UTC') : time();
    return date('F j, Y', $ts ?: time());
}
