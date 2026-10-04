<?php
/**
 * Router for PHP's built-in dev server:
 *
 *     php -S 127.0.0.1:8000 router.php      (or ./serve.sh)
 *
 * The built-in server ignores .htaccess, so this blocks the same private
 * paths (database, includes, dotfiles, local config) that .htaccess does.
 *
 * It also serves static assets itself, because the built-in server sends them
 * with no caching headers and no compression: every page change re-downloaded
 * every stylesheet and script. Here, versioned URLs (?v=…) are cached for a
 * year, everything else is revalidated with ETags, and text is gzipped.
 */

$path = rawurldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?? '/');

$blocked = [
    '#^/(data|includes|_backup|assets/assetsimgs)(/|$)#',
    '#(^|/)\.#',
    '#\.(sqlite|sqlite-wal|sqlite-shm|sqlite-journal|log|md|sh|ini)$#i',
    '#^/config\.local(\.example)?\.php$#',
    '#^/router\.php$#',
];
foreach ($blocked as $pattern) {
    if (preg_match($pattern, $path)) {
        http_response_code(403);
        echo 'Forbidden';
        return true;
    }
}

if ($path === '/' || $path === '') {
    require __DIR__ . '/index.php';
    return true;
}

// ---- Static assets: caching + compression ----
const STATIC_TYPES = [
    'css' => ['text/css; charset=utf-8', true], 'js' => ['application/javascript; charset=utf-8', true],
    'svg' => ['image/svg+xml', true], 'json' => ['application/json', true], 'webmanifest' => ['application/manifest+json', true], 'txt' => ['text/plain; charset=utf-8', true],
    'png' => ['image/png', false], 'jpg' => ['image/jpeg', false], 'jpeg' => ['image/jpeg', false], 'webp' => ['image/webp', false],
    'gif' => ['image/gif', false], 'ico' => ['image/x-icon', false], 'woff2' => ['font/woff2', false], 'mp3' => ['audio/mpeg', false],
];
$ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
$file = realpath(__DIR__ . $path);
if (isset(STATIC_TYPES[$ext]) && $file && str_starts_with($file, __DIR__ . DIRECTORY_SEPARATOR) && is_file($file)) {
    [$type, $compressible] = STATIC_TYPES[$ext];
    header_remove('X-Powered-By');
    header('X-Content-Type-Options: nosniff');
    $mtime = filemtime($file);
    $etag = '"' . dechex($mtime) . '-' . dechex(filesize($file)) . '"';
    header('Content-Type: ' . $type);
    header('ETag: ' . $etag);
    header('Last-Modified: ' . gmdate('D, d M Y H:i:s', $mtime) . ' GMT');
    // Versioned URLs never change; others are revalidated (cheap 304s).
    $immutable = isset($_GET['v']) || preg_match('#^/assets/vendor/[^/]*\d#', $path); // vendor folders carry their version
    header($immutable ? 'Cache-Control: public, max-age=31536000, immutable' : 'Cache-Control: public, max-age=0, must-revalidate');
    header('Vary: Accept-Encoding');
    if (trim($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === $etag) {
        http_response_code(304);
        return true;
    }
    $body = file_get_contents($file);
    if ($compressible && strlen($body) > 1024 && str_contains($_SERVER['HTTP_ACCEPT_ENCODING'] ?? '', 'gzip')) {
        $body = gzencode($body, 6);
        header('Content-Encoding: gzip');
    }
    header('Content-Length: ' . strlen($body));
    echo $body;
    return true;
}

// Missing files are a 404 (the built-in server would otherwise fall back to index.php).
if ($path !== '/' && !is_file(__DIR__ . $path) && !is_dir(__DIR__ . $path)) {
    http_response_code(404);
    require __DIR__ . '/404.php';
    return true;
}

// PHP pages: compress the HTML too.
if (str_ends_with($path, '.php') && !str_starts_with($path, '/api/voice.php') && str_contains($_SERVER['HTTP_ACCEPT_ENCODING'] ?? '', 'gzip')) {
    ini_set('zlib.output_compression', '1');
}

// Let the built-in server handle everything else (PHP pages).
return false;
