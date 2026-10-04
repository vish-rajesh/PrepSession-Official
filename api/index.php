<?php
/**
 * Vercel entry point (see vercel.json). Vercel serves static files itself and
 * sends every other request here; this runs the matching page or API script
 * the way a normal PHP server would, and answers 404 for anything private
 * (includes/, data/, config, scripts) or missing.
 *
 * Not used on a normal server (Apache/nginx/php -S run the pages directly).
 */

declare(strict_types=1);

$root = dirname(__DIR__);
$path = (string) ($_GET['__path'] ?? '');
unset($_GET['__path'], $_REQUEST['__path']);
if ($path === '') {
    $path = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
}
$path = '/' . ltrim(rawurldecode($path), '/');
if (str_ends_with($path, '/')) {
    $path .= 'index.php';
}

$private = '#^/(includes|data|deploy|_backup|assets)/|^/api/index\.php$|(^|/)\.|^/(config\.local(\.example)?|router)\.php$#i';
$file = realpath($root . $path);
$found = preg_match('#^/[A-Za-z0-9_./-]+\.php$#', $path) && !preg_match($private, $path)
    && $file !== false && str_starts_with($file, $root . DIRECTORY_SEPARATOR) && is_file($file);
if (!$found) {
    $path = '/404.php';
    $file = $root . $path;
}

// The page should see itself as the script being run, not this file.
$query = http_build_query($_GET);
$_SERVER['SCRIPT_FILENAME'] = $file;
$_SERVER['SCRIPT_NAME'] = $_SERVER['PHP_SELF'] = $path;
$_SERVER['QUERY_STRING'] = $query;
$_SERVER['REQUEST_URI'] = $path . ($query !== '' ? '?' . $query : '');
unset($root, $private, $found, $query);
chdir(dirname($file));
require $file;
