<?php
/**
 * PHP sessions stored in the database (table php_sessions). Used with Postgres
 * (DATABASE_URL), because serverless hosts like Vercel run each request on a
 * fresh machine with no shared disk for PHP's usual session files.
 */

declare(strict_types=1);

require_once __DIR__ . '/db.php';

final class DbSessionHandler implements SessionHandlerInterface
{
    private const LIFETIME = 86400;      // idle sessions expire after a day ("remember me" outlasts this)
    private const TOUCH_EVERY = 300;     // refresh an unchanged session at most every 5 minutes

    private string $loaded = '';
    private int $loadedAt = 0;

    public function open(string $path, string $name): bool
    {
        return true;
    }

    public function close(): bool
    {
        return true;
    }

    public function read(string $id): string|false
    {
        $stmt = db()->prepare('SELECT data, updated_at FROM php_sessions WHERE id = ? AND updated_at > ?');
        $stmt->execute([$id, time() - self::LIFETIME]);
        $row = $stmt->fetch();
        $this->loaded = $row ? (string) $row['data'] : '';
        $this->loadedAt = $row ? (int) $row['updated_at'] : 0;
        return $this->loaded;
    }

    public function write(string $id, string $data): bool
    {
        // Most requests don't change the session: skip the write unless it's getting old.
        if ($data === $this->loaded && $this->loadedAt > time() - self::TOUCH_EVERY) {
            return true;
        }
        db()->prepare('INSERT INTO php_sessions (id, data, updated_at) VALUES (?, ?, ?)
                       ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
            ->execute([$id, $data, time()]);
        return true;
    }

    public function destroy(string $id): bool
    {
        db()->prepare('DELETE FROM php_sessions WHERE id = ?')->execute([$id]);
        return true;
    }

    public function gc(int $max_lifetime): int|false
    {
        $stmt = db()->prepare('DELETE FROM php_sessions WHERE updated_at < ?');
        $stmt->execute([time() - self::LIFETIME]);
        return $stmt->rowCount();
    }
}
