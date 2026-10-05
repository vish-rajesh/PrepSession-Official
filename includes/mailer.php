<?php
/**
 * Outgoing email (verification + password reset). No libraries needed.
 *
 *   SMTP_HOST set   → SMTP with STARTTLS (587) or implicit TLS (465) + AUTH LOGIN.
 *                     Works with Gmail/Google Workspace (app password), Resend,
 *                     Brevo, Mailgun, SendGrid, Postmark, your host's mail server…
 *   MAIL_ENABLED    → PHP mail() (fine on hosts with a configured sendmail).
 *   neither         → written to DATA_DIR/mail.log (development; SMTP_HOST=off
 *                     forces this, e.g. for test servers).
 */

declare(strict_types=1);

/** How mail leaves: 'smtp', 'mail' (PHP mail()) or 'log' (DATA_DIR/mail.log). */
function mail_transport(): string
{
    $host = strtolower(trim((string) config('SMTP_HOST')));
    if ($host === 'off') return 'log';
    if ($host !== '') return 'smtp';
    return config('MAIL_ENABLED') ? 'mail' : 'log';
}

/** Send a plain-text email with an optional HTML version. Returns true when handed off. */
function send_mail(string $to, string $subject, string $text, ?string $html = null): bool
{
    // No line breaks may reach SMTP commands or headers.
    $fromEmail = preg_replace('/\s+/', '', (string) config('MAIL_FROM')) ?? '';
    $fromName  = trim(preg_replace('/[\r\n]+/', ' ', (string) (config('MAIL_FROM_NAME') ?: 'PrepSession')) ?? 'PrepSession');
    if (!filter_var($fromEmail, FILTER_VALIDATE_EMAIL)) {
        error_log('[PrepSession mail] MAIL_FROM is not a valid email address');
        return false;
    }
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) return false;
    $subject = trim(preg_replace('/[\r\n]+/', ' ', $subject) ?? $subject);

    $boundary = 'ps_' . bin2hex(random_bytes(12));
    $headers = [
        'From'         => mail_encode_name($fromName) . " <$fromEmail>",
        'Reply-To'     => $fromEmail,
        'MIME-Version' => '1.0',
        'Date'         => date('r'),
        'Message-ID'   => '<' . bin2hex(random_bytes(16)) . '@' . (mail_domain($fromEmail) ?: 'prepsession.local') . '>',
        'X-Mailer'     => 'PrepSession',
    ];
    if ($html !== null) {
        $headers['Content-Type'] = "multipart/alternative; boundary=\"$boundary\"";
        $body = "--$boundary\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
              . chunk_split(base64_encode($text)) . "--$boundary\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
              . chunk_split(base64_encode($html)) . "--$boundary--\r\n";
    } else {
        $headers['Content-Type'] = 'text/plain; charset=UTF-8';
        $headers['Content-Transfer-Encoding'] = 'base64';
        $body = chunk_split(base64_encode($text));
    }

    $transport = mail_transport();
    if ($transport === 'smtp') {
        $ok = smtp_send($to, mail_encode_header($subject), $headers, $body);
        error_log('[PrepSession mail] ' . ($ok ? 'sent' : 'FAILED') . " \"$subject\" to $to via " . config('SMTP_HOST') . ' as ' . $fromEmail);
        return $ok;
    }
    if ($transport === 'mail') {
        $hdr = '';
        foreach ($headers as $k => $v) if ($k !== 'Date' && $k !== 'Message-ID') $hdr .= "$k: $v\r\n";
        return @mail($to, mail_encode_header($subject), $body, rtrim($hdr), '-f' . $fromEmail);
    }
    if (!is_dev()) {
        error_log("[PrepSession mail] NOT SENT \"$subject\" to $to: no email settings (set SMTP_HOST etc., then redeploy)");
    }
    @file_put_contents(DATA_DIR . '/mail.log', '[' . now_utc() . "] To: $to\nSubject: $subject\n$text\n\n", FILE_APPEND);
    return true;
}

function mail_domain(string $email): string
{
    return (string) substr(strrchr($email, '@') ?: '', 1);
}
function mail_encode_header(string $s): string
{
    return preg_match('/[^\x20-\x7e]/', $s) ? '=?UTF-8?B?' . base64_encode($s) . '?=' : $s;
}
function mail_encode_name(string $s): string
{
    return preg_match('/[^\x20-\x7e]/', $s) ? mail_encode_header($s) : '"' . addcslashes($s, '"\\') . '"';
}

/** Minimal SMTP client: EHLO, STARTTLS/implicit TLS, AUTH LOGIN, one message. */
function smtp_send(string $to, string $subject, array $headers, string $body): bool
{
    $host = (string) config('SMTP_HOST');
    $port = (int) (config('SMTP_PORT') ?: 587);
    $secure = strtolower((string) config('SMTP_SECURE')) ?: ($port === 465 ? 'ssl' : 'tls');
    $remote = ($secure === 'ssl' ? 'ssl://' : 'tcp://') . $host . ':' . $port;
    $ctx = stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true, 'SNI_enabled' => true]]);
    $fp = @stream_socket_client($remote, $errno, $errstr, 15, STREAM_CLIENT_CONNECT, $ctx);
    if (!$fp) {
        error_log("[PrepSession mail] connect $remote: $errstr");
        return false;
    }
    stream_set_timeout($fp, 20);
    $read = static function () use ($fp): array {
        $data = '';
        while (($line = fgets($fp, 1024)) !== false) {
            $data .= $line;
            if (strlen($line) < 4 || $line[3] === ' ') break;
        }
        return [(int) substr($data, 0, 3), $data];
    };
    // $label is what gets logged on failure; credential lines pass a label so they never reach the logs.
    $cmd = static function (string $line, array $expect, ?string $label = null) use ($fp, $read): bool {
        fwrite($fp, $line . "\r\n");
        [$code, $resp] = $read();
        if (!in_array($code, $expect, true)) {
            error_log('[PrepSession mail] SMTP ' . ($label ?? $line) . ' → ' . trim($resp));
            return false;
        }
        return true;
    };
    $helo = parse_url((string) config('APP_URL'), PHP_URL_HOST) ?: 'localhost';
    try {
        [$code, $resp] = $read();
        if ($code !== 220) {
            error_log("[PrepSession mail] $host greeting → " . trim($resp));
            return false;
        }
        if (!$cmd("EHLO $helo", [250])) return false;
        if ($secure === 'tls') {
            if (!$cmd('STARTTLS', [220])) return false;
            if (!stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) {
                error_log("[PrepSession mail] TLS handshake with $host failed");
                return false;
            }
            if (!$cmd("EHLO $helo", [250])) return false;
        }
        $user = (string) config('SMTP_USER');
        if ($user !== '') {
            if (!$cmd('AUTH LOGIN', [334])) return false;
            if (!$cmd(base64_encode($user), [334], 'username')) return false;
            if (!$cmd(base64_encode((string) config('SMTP_PASS')), [235], 'password (check SMTP_USER / SMTP_PASS)')) return false;
        }
        $from = preg_replace('/\s+/', '', (string) config('MAIL_FROM')) ?? '';
        if (!$cmd("MAIL FROM:<$from>", [250])) return false;
        if (!$cmd("RCPT TO:<$to>", [250, 251])) return false;
        if (!$cmd('DATA', [354])) return false;
        $msg = '';
        foreach ($headers + ['To' => $to, 'Subject' => $subject] as $k => $v) $msg .= "$k: $v\r\n";
        $msg .= "\r\n" . preg_replace('/^\./m', '..', $body);
        fwrite($fp, $msg . "\r\n.\r\n");
        [$code, $resp] = $read();
        if ($code !== 250) error_log('[PrepSession mail] message refused → ' . trim($resp));
        $cmd('QUIT', [221]);
        return $code === 250;
    } finally {
        fclose($fp);
    }
}

/** A simple, readable HTML email with one button. */
function mail_html(string $heading, string $intro, string $buttonText, string $url, string $footer): string
{
    $e = static fn(string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
    return '<!doctype html><html><body style="margin:0;background:#f3edd7;font-family:Arial,Helvetica,sans-serif;color:#1b2a25">'
        . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3edd7;padding:32px 12px"><tr><td align="center">'
        . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#fffdf6;border:1px solid #d8cfae;border-radius:6px">'
        . '<tr><td style="background:#12302b;color:#f2e6bd;padding:12px 20px;font-weight:bold;font-size:14px;border-radius:6px 6px 0 0">PrepSession</td></tr>'
        . '<tr><td style="padding:28px 28px 8px"><h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:24px;color:#12302b">' . $e($heading) . '</h1>'
        . '<p style="margin:0 0 22px;font-size:15px;line-height:1.6">' . $e($intro) . '</p>'
        . '<p style="margin:0 0 22px"><a href="' . $e($url) . '" style="display:inline-block;background:#12302b;color:#fdf9ec;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:5px">' . $e($buttonText) . '</a></p>'
        . '<p style="margin:0 0 6px;font-size:12px;color:#5c5a52">Or paste this link into your browser:</p><p style="margin:0 0 22px;font-size:12px;word-break:break-all"><a href="' . $e($url) . '" style="color:#2f6559">' . $e($url) . '</a></p>'
        . '</td></tr><tr><td style="padding:14px 28px 22px;border-top:1px solid #ece4c9;font-size:12px;color:#5c5a52">' . $e($footer) . '</td></tr></table>'
        . '</td></tr></table></body></html>';
}
