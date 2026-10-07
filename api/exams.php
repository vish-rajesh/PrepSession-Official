<?php
/**
 * Exams API.
 *   GET  ?action=list | get&id= | ics&id= (calendar file)
 *   POST {action: create | update | delete}
 */
require_once __DIR__ . '/../includes/config.php';

$user   = require_login_api();
$userId = (int) $user['id'];
$tz     = user_tz($userId);

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $action = $_GET['action'] ?? 'list';
    if ($action === 'list') {
        json_response(['ok' => true, 'exams' => exams_upcoming($userId, $tz)]);
    }
    $exam = exam_find($userId, (int) ($_GET['id'] ?? 0));
    if (!$exam) json_error("We couldn't find that exam. It may have been deleted.", 404);
    if ($action === 'get') {
        json_response(['ok' => true, 'exam' => exam_public($userId, $exam, $tz)]);
    }
    if ($action === 'ics') {
        $plan = exam_public($userId, $exam, $tz)['plan'];
        $slug = trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($exam['title'])) ?? 'exam', '-') ?: 'exam';
        header('Content-Type: text/calendar; charset=utf-8');
        header("Content-Disposition: attachment; filename=\"$slug-study-plan.ics\"");
        echo exam_ics($exam, $plan, $tz);
        exit;
    }
    json_error('Unknown action.');
}

$body   = require_post_csrf();
$action = (string) ($body['action'] ?? '');

/** Validate exam fields from the request. Returns [column => value]. */
$fields = static function (array $in, bool $partial) use ($userId, $tz): array {
    $out = [];
    if (!$partial || array_key_exists('title', $in)) {
        $title = clean_text($in['title'] ?? '', 120);
        if ($title === '') json_error('Give the exam a name.', 422);
        $out['title'] = $title;
    }
    if (!$partial || array_key_exists('exam_date', $in)) {
        $date = (string) ($in['exam_date'] ?? '');
        $dt = DateTimeImmutable::createFromFormat('!Y-m-d', $date);
        if (!$dt || $dt->format('Y-m-d') !== $date) json_error('Pick a valid exam date.', 422);
        if (exam_days_left($date, $tz) < 0) json_error('That date has already passed. Pick the date of your upcoming exam.', 422);
        if (exam_days_left($date, $tz) > 400) json_error('Pick a date within the next year.', 422);
        $out['exam_date'] = $date;
    }
    if (!$partial || array_key_exists('deck_ids', $in)) {
        $ids = array_values(array_unique(array_filter(array_map('intval', is_array($in['deck_ids'] ?? null) ? $in['deck_ids'] : []))));
        $ids = array_values(array_filter($ids, fn($id) => deck_find($userId, $id) !== null));
        if (!$ids) json_error('Choose at least one deck this exam covers.', 422);
        $out['deck_ids'] = json_encode($ids);
    }
    if (array_key_exists('minutes_per_day', $in) || !$partial) {
        $out['minutes_per_day'] = max(10, min(240, (int) ($in['minutes_per_day'] ?? 30)));
    }
    if (array_key_exists('study_time', $in) || !$partial) {
        $t = (string) ($in['study_time'] ?? '18:00');
        $out['study_time'] = preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t) ? $t : '18:00';
    }
    if (array_key_exists('study_place', $in) || !$partial) {
        $out['study_place'] = clean_text($in['study_place'] ?? '', 80);
    }
    return $out;
};

switch ($action) {
    case 'create':
        $f = $fields($body, false);
        db()->prepare('INSERT INTO exams (user_id, title, exam_date, deck_ids, minutes_per_day, study_time, study_place) VALUES (?, ?, ?, ?, ?, ?, ?)')
            ->execute([$userId, $f['title'], $f['exam_date'], $f['deck_ids'], $f['minutes_per_day'], $f['study_time'], $f['study_place']]);
        $exam = exam_find($userId, (int) db()->lastInsertId());
        json_response(['ok' => true, 'exam' => exam_public($userId, $exam, $tz)]);

    case 'update':
        $exam = exam_find($userId, (int) ($body['id'] ?? 0));
        if (!$exam) json_error("We couldn't find that exam. It may have been deleted.", 404);
        $f = $fields(is_array($body['fields'] ?? null) ? $body['fields'] : [], true);
        if ($f) {
            $sets = implode(', ', array_map(fn($k) => "$k = ?", array_keys($f)));
            db()->prepare("UPDATE exams SET $sets, updated_at = ? WHERE id = ? AND user_id = ?")
                ->execute([...array_values($f), now_utc(), $exam['id'], $userId]);
        }
        json_response(['ok' => true, 'exam' => exam_public($userId, exam_find($userId, (int) $exam['id']), $tz)]);

    case 'delete':
        db()->prepare('DELETE FROM exams WHERE id = ? AND user_id = ?')->execute([(int) ($body['id'] ?? 0), $userId]);
        json_response(['ok' => true]);
}

json_error('Unknown action.');
