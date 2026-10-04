<?php
/**
 * SQLite (PDO) connection + versioned schema migrations.
 *
 * SQLite ships with PHP, keeps everything in one file under DATA_DIR, and is
 * plenty for a study app. Migrations are gated by PRAGMA user_version so they
 * run once per database, and every step is safe to re-run.
 */

declare(strict_types=1);

const SCHEMA_VERSION = 7;

function db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $pdo = new PDO('sqlite:' . DB_PATH);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $pdo->exec('PRAGMA foreign_keys = ON');
    $pdo->exec('PRAGMA busy_timeout = 5000');

    $version = (int) $pdo->query('PRAGMA user_version')->fetchColumn();
    if ($version < SCHEMA_VERSION) {
        $pdo->exec('PRAGMA journal_mode = WAL');
        migrate($pdo, $version);
        $pdo->exec('PRAGMA user_version = ' . SCHEMA_VERSION);
    }
    return $pdo;
}

function table_has_column(PDO $pdo, string $table, string $column): bool
{
    foreach ($pdo->query("PRAGMA table_info($table)")->fetchAll() as $col) {
        if ($col['name'] === $column) {
            return true;
        }
    }
    return false;
}

function add_column_if_missing(PDO $pdo, string $table, string $column, string $definition): void
{
    if (!table_has_column($pdo, $table, $column)) {
        $pdo->exec("ALTER TABLE $table ADD COLUMN $column $definition");
    }
}

function migrate(PDO $pdo, int $from): void
{
    $pdo->beginTransaction();
    try {
        // ---- v1: accounts, settings, session history (original schema) ----
        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS users (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                username      TEXT    NOT NULL,
                email         TEXT    NOT NULL UNIQUE,
                password_hash TEXT    NOT NULL,
                created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
            );
        SQL);
        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS settings (
                user_id        INTEGER PRIMARY KEY,
                study_hours    TEXT    NOT NULL DEFAULT '00',
                study_minutes  TEXT    NOT NULL DEFAULT '30',
                break_minutes  TEXT    NOT NULL DEFAULT '05',
                methods        TEXT    NOT NULL DEFAULT '[]',
                structures     TEXT    NOT NULL DEFAULT '[]',
                theme          TEXT    NOT NULL DEFAULT 'light',
                updated_at     TEXT    NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);
        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS study_sessions (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id      INTEGER NOT NULL,
                name         TEXT    NOT NULL DEFAULT '',
                methods      TEXT    NOT NULL DEFAULT '[]',
                structures   TEXT    NOT NULL DEFAULT '[]',
                duration_min INTEGER NOT NULL DEFAULT 0,
                completed_at TEXT    NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);

        // ---- v2: decks, spaced-repetition cards, review log, auth tokens ----
        add_column_if_missing($pdo, 'users', 'last_login_at', 'TEXT');

        add_column_if_missing($pdo, 'settings', 'session_minutes', 'INTEGER NOT NULL DEFAULT 30');
        add_column_if_missing($pdo, 'settings', 'break_min', 'INTEGER NOT NULL DEFAULT 5');
        add_column_if_missing($pdo, 'settings', 'daily_goal_min', 'INTEGER NOT NULL DEFAULT 30');
        add_column_if_missing($pdo, 'settings', 'interleave', 'INTEGER NOT NULL DEFAULT 1');
        add_column_if_missing($pdo, 'settings', 'sound', 'INTEGER NOT NULL DEFAULT 1');
        add_column_if_missing($pdo, 'settings', 'new_cards_per_day', 'INTEGER NOT NULL DEFAULT 20');
        add_column_if_missing($pdo, 'settings', 'timezone', "TEXT NOT NULL DEFAULT 'UTC'");

        add_column_if_missing($pdo, 'study_sessions', 'deck_id', 'INTEGER');
        add_column_if_missing($pdo, 'study_sessions', 'mode', "TEXT NOT NULL DEFAULT 'session'");
        add_column_if_missing($pdo, 'study_sessions', 'status', "TEXT NOT NULL DEFAULT 'completed'");
        add_column_if_missing($pdo, 'study_sessions', 'planned_min', 'INTEGER NOT NULL DEFAULT 0');
        add_column_if_missing($pdo, 'study_sessions', 'active_sec', 'INTEGER NOT NULL DEFAULT 0');
        add_column_if_missing($pdo, 'study_sessions', 'tasks_total', 'INTEGER NOT NULL DEFAULT 0');
        add_column_if_missing($pdo, 'study_sessions', 'tasks_done', 'INTEGER NOT NULL DEFAULT 0');
        add_column_if_missing($pdo, 'study_sessions', 'cards_reviewed', 'INTEGER NOT NULL DEFAULT 0');
        add_column_if_missing($pdo, 'study_sessions', 'correct', 'INTEGER NOT NULL DEFAULT 0');
        add_column_if_missing($pdo, 'study_sessions', 'incorrect', 'INTEGER NOT NULL DEFAULT 0');
        add_column_if_missing($pdo, 'study_sessions', 'focus_rating', 'INTEGER');
        add_column_if_missing($pdo, 'study_sessions', 'reflection', "TEXT NOT NULL DEFAULT ''");
        add_column_if_missing($pdo, 'study_sessions', 'stats_json', "TEXT NOT NULL DEFAULT '{}'");
        add_column_if_missing($pdo, 'study_sessions', 'started_at', 'TEXT');

        // Carry v1 preferences over to the v2 columns.
        if ($from < 2) {
            $pdo->exec("UPDATE settings SET
                session_minutes = MAX(5, CAST(study_hours AS INTEGER) * 60 + CAST(study_minutes AS INTEGER)),
                break_min = CAST(break_minutes AS INTEGER)");
            $pdo->exec("UPDATE study_sessions SET started_at = completed_at, active_sec = duration_min * 60,
                planned_min = duration_min WHERE started_at IS NULL");
        }

        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS decks (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id         INTEGER NOT NULL,
                title           TEXT    NOT NULL,
                subject         TEXT    NOT NULL DEFAULT '',
                description     TEXT    NOT NULL DEFAULT '',
                color           TEXT    NOT NULL DEFAULT 'sage',
                notes           TEXT    NOT NULL DEFAULT '',
                summary         TEXT    NOT NULL DEFAULT '',
                mindmap_json    TEXT    NOT NULL DEFAULT '',
                cloze_json      TEXT    NOT NULL DEFAULT '[]',
                source          TEXT    NOT NULL DEFAULT 'manual',
                share_token     TEXT    UNIQUE,
                created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
                updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
                last_studied_at TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);

        // Flashcards and quiz questions share one table so both get spaced repetition.
        //   kind = 'flash' (front/back) | 'quiz' (question/answer, optional choices)
        //   due_at NULL = new card that has never been reviewed.
        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS cards (
                id               INTEGER PRIMARY KEY AUTOINCREMENT,
                deck_id          INTEGER NOT NULL,
                user_id          INTEGER NOT NULL,
                kind             TEXT    NOT NULL DEFAULT 'flash',
                front            TEXT    NOT NULL,
                back             TEXT    NOT NULL,
                extra            TEXT    NOT NULL DEFAULT '',
                choices_json     TEXT    NOT NULL DEFAULT '[]',
                position         INTEGER NOT NULL DEFAULT 0,
                ease             REAL    NOT NULL DEFAULT 2.5,
                interval_days    REAL    NOT NULL DEFAULT 0,
                reps             INTEGER NOT NULL DEFAULT 0,
                lapses           INTEGER NOT NULL DEFAULT 0,
                due_at           TEXT,
                last_reviewed_at TEXT,
                created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
                updated_at       TEXT    NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (deck_id) REFERENCES decks(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);

        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS reviews (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id     INTEGER NOT NULL,
                card_id     INTEGER NOT NULL,
                session_id  INTEGER,
                rating      INTEGER NOT NULL,
                was_new     INTEGER NOT NULL DEFAULT 0,
                created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
            );
        SQL);

        // "Remember me" tokens (selector + hashed validator; see auth.php).
        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS auth_tokens (
                id             INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id        INTEGER NOT NULL,
                selector       TEXT    NOT NULL UNIQUE,
                validator_hash TEXT    NOT NULL,
                expires_at     TEXT    NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);

        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS password_resets (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id     INTEGER NOT NULL,
                token_hash  TEXT    NOT NULL UNIQUE,
                expires_at  TEXT    NOT NULL,
                used_at     TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);

        // Fixed-window counters for login throttling.
        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS rate_limits (
                bucket     TEXT PRIMARY KEY,
                hits       INTEGER NOT NULL DEFAULT 0,
                window_at  TEXT    NOT NULL
            );
        SQL);

        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS ai_usage (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id       INTEGER NOT NULL,
                kind          TEXT    NOT NULL,
                model         TEXT    NOT NULL DEFAULT '',
                input_tokens  INTEGER NOT NULL DEFAULT 0,
                output_tokens INTEGER NOT NULL DEFAULT 0,
                ok            INTEGER NOT NULL DEFAULT 1,
                created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);

        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_sessions_user ON study_sessions(user_id, completed_at)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_decks_user ON decks(user_id, updated_at)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_cards_deck ON cards(deck_id, kind, position)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_cards_due ON cards(user_id, kind, due_at)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_reviews_user ON reviews(user_id, created_at)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_ai_usage_user ON ai_usage(user_id, created_at)');

        migrate_library_items($pdo);

        // ---- v3: FSRS memory model, confidence ratings, exams, session goals ----
        add_column_if_missing($pdo, 'cards', 'state', 'INTEGER NOT NULL DEFAULT 0');   // 0 new · 1 learning · 2 review · 3 relearning
        add_column_if_missing($pdo, 'cards', 'step', 'INTEGER');
        add_column_if_missing($pdo, 'cards', 'stability', 'REAL');                       // days until recall drops to 90%
        add_column_if_missing($pdo, 'cards', 'difficulty', 'REAL');                      // 1–10

        add_column_if_missing($pdo, 'reviews', 'confidence', 'TEXT');                    // guess | unsure | sure (quiz)
        add_column_if_missing($pdo, 'reviews', 'prev_state', 'INTEGER');
        add_column_if_missing($pdo, 'reviews', 'elapsed_days', 'REAL');

        add_column_if_missing($pdo, 'settings', 'desired_retention', 'REAL NOT NULL DEFAULT 0.9');
        add_column_if_missing($pdo, 'settings', 'focus_block_min', 'INTEGER NOT NULL DEFAULT 25');
        add_column_if_missing($pdo, 'settings', 'confidence_check', 'INTEGER NOT NULL DEFAULT 1');

        add_column_if_missing($pdo, 'study_sessions', 'goal', "TEXT NOT NULL DEFAULT ''");
        add_column_if_missing($pdo, 'study_sessions', 'goal_met', 'TEXT');
        add_column_if_missing($pdo, 'study_sessions', 'exam_id', 'INTEGER');
        add_column_if_missing($pdo, 'study_sessions', 'deck_ids', "TEXT NOT NULL DEFAULT '[]'");

        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS exams (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id         INTEGER NOT NULL,
                title           TEXT    NOT NULL,
                exam_date       TEXT    NOT NULL,             -- YYYY-MM-DD in the user's time zone
                deck_ids        TEXT    NOT NULL DEFAULT '[]',
                minutes_per_day INTEGER NOT NULL DEFAULT 30,
                study_time      TEXT    NOT NULL DEFAULT '18:00',
                study_place     TEXT    NOT NULL DEFAULT '',
                created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
                updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_exams_user ON exams(user_id, exam_date)');

        if ($from < 3) {
            // SM-2 → FSRS. An SM-2 interval was chosen to keep recall near 90%, which is
            // exactly FSRS's definition of stability, so it carries over directly.
            // Ease 2.5 (default) maps to mid difficulty; lower ease = harder card.
            $pdo->exec("UPDATE cards SET state = 2, step = NULL, stability = MAX(interval_days, 1),
                               difficulty = MIN(10, MAX(1, 5 + (2.5 - ease) * 3))
                         WHERE last_reviewed_at IS NOT NULL AND interval_days >= 1");
            // Recently failed cards restart their learning steps.
            $pdo->exec("UPDATE cards SET state = 1, step = 0, stability = NULL, difficulty = NULL
                         WHERE last_reviewed_at IS NOT NULL AND interval_days < 1");
            $pdo->exec("UPDATE cards SET state = 0, step = NULL WHERE last_reviewed_at IS NULL");
            $pdo->exec("UPDATE settings SET focus_block_min = 25");
        }

        // ---- v7: email verification ----
        add_column_if_missing($pdo, 'users', 'email_verified_at', 'TEXT');
        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS email_verifications (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id     INTEGER NOT NULL,
                email       TEXT    NOT NULL,
                token_hash  TEXT    NOT NULL UNIQUE,
                expires_at  TEXT    NOT NULL,
                used_at     TEXT,
                created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);
        if ($from < 7) {
            // Accounts created before verification existed keep working as they did.
            $pdo->exec("UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL");
        }

        // ---- v6: guestbook reviews (published only after moderation) ----
        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS guestbook (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id      INTEGER,
                name         TEXT    NOT NULL,
                rating       INTEGER NOT NULL,
                body         TEXT    NOT NULL,
                status       TEXT    NOT NULL DEFAULT 'pending',   -- pending | published | rejected
                moderation   TEXT    NOT NULL DEFAULT '{}',
                ip_hash      TEXT    NOT NULL DEFAULT '',
                created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
                published_at TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            );
        SQL);
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_guestbook_status ON guestbook(status, published_at)');

        // ---- v5: cached AI hints (JSON list, cleared when the card is edited) ----
        add_column_if_missing($pdo, 'cards', 'hints', 'TEXT');

        // ---- v4: voice (ElevenLabs) quota log, per-user tool storage (sticky notes) ----
        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS voice_usage (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id    INTEGER NOT NULL,
                kind       TEXT    NOT NULL,                  -- tts | stt
                chars      INTEGER NOT NULL DEFAULT 0,
                seconds    REAL    NOT NULL DEFAULT 0,
                created_at TEXT    NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_voice_usage_user ON voice_usage(user_id, created_at)');
        $pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS user_store (
                user_id    INTEGER NOT NULL,
                name       TEXT    NOT NULL,                  -- e.g. 'sticky'
                value      TEXT    NOT NULL DEFAULT '',
                updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
                PRIMARY KEY (user_id, name),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        SQL);

        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
}

/** v1 stored flashcards/questions/mindmaps as separate JSON blobs; turn each into a deck. */
function migrate_library_items(PDO $pdo): void
{
    $exists = $pdo->query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_items'")->fetchColumn();
    if (!$exists) {
        return;
    }
    $rows = $pdo->query('SELECT * FROM library_items ORDER BY id')->fetchAll();
    $insDeck = $pdo->prepare('INSERT INTO decks (user_id, title, mindmap_json, source, created_at, updated_at)
                              VALUES (?, ?, ?, \'manual\', ?, ?)');
    $insCard = $pdo->prepare('INSERT INTO cards (deck_id, user_id, kind, front, back, position) VALUES (?, ?, ?, ?, ?, ?)');

    foreach ($rows as $row) {
        $data = json_decode($row['data'], true) ?: [];
        $mindmap = $row['type'] === 'mindmap' ? json_encode($data) : '';
        $insDeck->execute([$row['user_id'], $row['title'], $mindmap, $row['created_at'], $row['updated_at']]);
        $deckId = (int) $pdo->lastInsertId();
        if ($row['type'] === 'flashcards' || $row['type'] === 'questions') {
            $kind = $row['type'] === 'flashcards' ? 'flash' : 'quiz';
            foreach (array_values($data) as $i => $c) {
                $q = trim((string) ($c['question'] ?? ''));
                $a = trim((string) ($c['answer'] ?? ''));
                if ($q !== '' && $a !== '') {
                    $insCard->execute([$deckId, $row['user_id'], $kind, $q, $a, $i]);
                }
            }
        }
    }
    $pdo->exec('DROP TABLE library_items');
}
