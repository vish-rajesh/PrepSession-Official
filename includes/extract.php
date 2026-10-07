<?php
/**
 * Turn uploaded study files into something the AI can read.
 *
 *   .txt .md .csv          → text
 *   .docx                  → text (paragraphs from word/document.xml)
 *   .pptx                  → text (slide text + speaker notes, in slide order)
 *   .pdf, images           → sent to Gemini as inline data (it reads scans,
 *                            handwriting, diagrams); the AI transcribes them
 *                            into clean notes for the deck
 *
 * Uploads are processed in memory from PHP's temp files and never stored.
 */

declare(strict_types=1);

const UPLOAD_MAX_FILES      = 8;
define('UPLOAD_MAX_MB', max(1, (int) config('UPLOAD_MAX_MB')));
define('UPLOAD_MAX_FILE_BYTES', UPLOAD_MAX_MB * 1024 * 1024);
define('UPLOAD_MAX_INLINE', UPLOAD_MAX_MB * 1024 * 1024);   // total PDF/image bytes per request
const UPLOAD_MAX_TEXT_CHARS = 150000;

const INLINE_MIME = [
    'application/pdf' => 'pdf',
    'image/png' => 'image', 'image/jpeg' => 'image', 'image/webp' => 'image',
    'image/heic' => 'image', 'image/heif' => 'image',
];

/**
 * @return array{text:string, parts:array, files:list<array{name:string, kind:string, chars?:int}>}
 * @throws AiException on invalid uploads
 */
function extract_uploads(array $files): array
{
    $list = normalize_files_array($files);
    if (count($list) > UPLOAD_MAX_FILES) {
        throw new AiException('Upload up to ' . UPLOAD_MAX_FILES . ' files at a time.', 422);
    }

    $texts = [];
    $parts = [];
    $info = [];
    $inlineBytes = 0;
    $finfo = new finfo(FILEINFO_MIME_TYPE);

    foreach ($list as $f) {
        $name = clean_text(basename((string) $f['name']), 120);
        if ($f['error'] === UPLOAD_ERR_NO_FILE) continue;
        if ($f['error'] === UPLOAD_ERR_INI_SIZE || $f['error'] === UPLOAD_ERR_FORM_SIZE) {
            throw new AiException("\"$name\" is too big to upload. Try a smaller file, or split it into parts.", 413);
        }
        if ($f['error'] !== UPLOAD_ERR_OK || !is_uploaded_file($f['tmp_name'])) {
            throw new AiException("\"$name\" didn't upload. Try again.", 422);
        }
        if ($f['size'] > UPLOAD_MAX_FILE_BYTES) {
            throw new AiException("\"$name\" is larger than " . UPLOAD_MAX_MB . ' MB. Try splitting it or exporting fewer pages.', 413);
        }

        $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        $mime = $finfo->file($f['tmp_name']) ?: 'application/octet-stream';

        if (isset(INLINE_MIME[$mime]) || in_array($ext, ['heic', 'heif'], true)) {
            $mime = isset(INLINE_MIME[$mime]) ? $mime : 'image/' . $ext;
            $inlineBytes += $f['size'];
            if ($inlineBytes > UPLOAD_MAX_INLINE) {
                throw new AiException('PDFs and images together need to be under ' . UPLOAD_MAX_MB . ' MB. Try fewer files, or make two decks.', 413);
            }
            $parts[] = ['text' => "Attached file: $name"];
            $parts[] = ['inline_data' => ['mime_type' => $mime, 'data' => base64_encode((string) file_get_contents($f['tmp_name']))]];
            $info[] = ['name' => $name, 'kind' => INLINE_MIME[$mime] ?? 'image'];
            continue;
        }

        $text = match (true) {
            $ext === 'docx' => extract_docx($f['tmp_name']),
            $ext === 'pptx' => extract_pptx($f['tmp_name']),
            in_array($ext, ['txt', 'md', 'markdown', 'csv', 'tsv', 'text', 'rtf'], true) || str_starts_with($mime, 'text/')
                => to_utf8((string) file_get_contents($f['tmp_name'])),
            default => throw new AiException("\"$name\" isn't a supported file type. Use PDF, images, Word (.docx), PowerPoint (.pptx), or text files.", 415),
        };
        $text = trim($text);
        if ($text === '') {
            throw new AiException("Couldn't find any text in \"$name\". If it's scanned, export it as PDF or images instead.", 422);
        }
        $texts[] = "## $name\n\n$text";
        $info[] = ['name' => $name, 'kind' => $ext ?: 'text', 'chars' => mb_strlen($text)];
    }

    $combined = implode("\n\n", $texts);
    if (mb_strlen($combined) > UPLOAD_MAX_TEXT_CHARS) {
        $combined = mb_substr($combined, 0, UPLOAD_MAX_TEXT_CHARS);
    }
    return ['text' => $combined, 'parts' => $parts, 'files' => $info];
}

/** PHP's $_FILES['x'][] layout → list of per-file arrays. */
function normalize_files_array(array $files): array
{
    if (!isset($files['name'])) {
        return [];
    }
    if (!is_array($files['name'])) {
        return [$files];
    }
    $out = [];
    foreach ($files['name'] as $i => $name) {
        $out[] = [
            'name' => $name, 'type' => $files['type'][$i] ?? '', 'tmp_name' => $files['tmp_name'][$i] ?? '',
            'error' => $files['error'][$i] ?? UPLOAD_ERR_NO_FILE, 'size' => $files['size'][$i] ?? 0,
        ];
    }
    return $out;
}

function to_utf8(string $s): string
{
    if (str_starts_with($s, "\xEF\xBB\xBF")) {
        $s = substr($s, 3);
    }
    if (!mb_check_encoding($s, 'UTF-8')) {
        $s = mb_convert_encoding($s, 'UTF-8', 'Windows-1252');
    }
    return $s;
}

function extract_docx(string $path): string
{
    $zip = new ZipArchive();
    if ($zip->open($path) !== true) {
        throw new AiException('That Word file looks damaged. Try re-saving it as .docx.', 422);
    }
    $xml = $zip->getFromName('word/document.xml');
    $zip->close();
    if ($xml === false) {
        throw new AiException("That file doesn't open as a Word document. Try saving it again as .docx.", 422);
    }
    return ooxml_to_text($xml, 'w:p', 'w:t', ['w:tab' => "\t", 'w:br' => "\n"]);
}

function extract_pptx(string $path): string
{
    $zip = new ZipArchive();
    if ($zip->open($path) !== true) {
        throw new AiException('That PowerPoint file looks damaged. Try re-saving it as .pptx.', 422);
    }
    $slides = [];
    $notes = [];
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $name = $zip->getNameIndex($i);
        if (preg_match('#^ppt/slides/slide(\d+)\.xml$#', $name, $m)) {
            $slides[(int) $m[1]] = $zip->getFromIndex($i);
        } elseif (preg_match('#^ppt/notesSlides/notesSlide(\d+)\.xml$#', $name, $m)) {
            $notes[(int) $m[1]] = $zip->getFromIndex($i);
        }
    }
    $zip->close();
    ksort($slides);

    $out = [];
    foreach ($slides as $n => $xml) {
        $text = trim(ooxml_to_text((string) $xml, 'a:p', 'a:t', ['a:br' => "\n"]));
        $block = "Slide $n:\n" . ($text !== '' ? $text : '(no text)');
        if (!empty($notes[$n])) {
            $noteText = ooxml_to_text((string) $notes[$n], 'a:p', 'a:t', ['a:br' => "\n"]);
            // Notes pages carry the slide number as a text placeholder; drop number-only lines.
            $noteText = trim(implode("\n", array_filter(explode("\n", $noteText), fn($l) => !preg_match('/^\s*\d+\s*$/', $l))));
            if ($noteText !== '') {
                $block .= "\nSpeaker notes: " . $noteText;
            }
        }
        $out[] = $block;
    }
    return implode("\n\n", $out);
}

/** Pull paragraph text out of Office Open XML without needing the DOM extension. */
function ooxml_to_text(string $xml, string $paraTag, string $textTag, array $breaks): string
{
    foreach ($breaks as $tag => $replacement) {
        $xml = preg_replace('#<' . preg_quote($tag, '#') . '(\s[^>]*)?/>#', '<' . $textTag . '>' . $replacement . '</' . $textTag . '>', $xml) ?? $xml;
    }
    $paras = [];
    if (preg_match_all('#<' . preg_quote($paraTag, '#') . '[\s>].*?</' . preg_quote($paraTag, '#') . '>#s', $xml, $pm)) {
        foreach ($pm[0] as $p) {
            preg_match_all('#<' . preg_quote($textTag, '#') . '(?:\s[^>]*)?>(.*?)</' . preg_quote($textTag, '#') . '>#s', $p, $tm);
            $line = html_entity_decode(implode('', $tm[1]), ENT_QUOTES | ENT_XML1, 'UTF-8');
            if (trim($line) !== '') {
                $paras[] = $line;
            }
        }
    }
    return implode("\n", $paras);
}
