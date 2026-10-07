<?php
require_once __DIR__ . '/includes/config.php';
require_once __DIR__ . '/includes/gemini.php';
// Open to guests: they can look around and paste notes; uploading, generating
// and saving ask them to create a free account first (assets/js/create.js).

$user   = current_user();
$guest  = $user === null;
$userId = $user ? (int) $user['id'] : 0;
$mode   = in_array($_GET['mode'] ?? '', ['ai', 'manual', 'import'], true) ? $_GET['mode'] : 'ai';
$needsVerify = !$guest && ai_configured() && !ai_can_generate($user);   // AI unlocks after email verification (after the free trial decks)
$trialLeft   = !$guest && ai_configured() && !user_is_verified($user) ? ai_trial_left($userId) : null;
$ctx = [
    'aiConfigured' => ai_configured(),
    'remaining'    => $guest ? 0 : ai_quota_remaining($userId),
    'guest'        => $guest,
    'limit'        => $guest ? (int) config('AI_DAILY_LIMIT') : ai_daily_limit($userId),
    'mode'         => $mode,
    'then'         => ($_GET['then'] ?? '') === 'study' ? 'study' : '',
    'trialLeft'    => $trialLeft,
];
$colors = DECK_COLORS;

$page_title = 'New deck · PrepSession';
$body_class = 'app';
$active     = 'create';
$extra_css  = ['assets/css/pages.css', 'assets/css/mindmap.css'];
require __DIR__ . '/includes/header.php';
?>
<div class="container page create-page">
  <div class="page-head">
    <div>
      <span class="eyebrow">New deck</span>
      <h1>What are you studying?</h1>
      <p>Give PrepSession your material and get flashcards, a quiz, a mind map and fill-in-the-blanks in one go.</p>
    </div>
  </div>

  <?php if ($guest): ?>
  <div class="callout guest-callout" style="margin-bottom:16px">
    <img class="px" src="assets/img/icons/paperclip.png" alt="" width="16" height="16" style="height:28px" />
    <div class="grow"><strong>You're looking around as a guest.</strong> Paste your notes and pick what you want made. Uploading files, generating and saving need a free account; anything you type here is kept for you when you sign up.</div>
    <button class="ui-btn sm primary" type="button" data-open-signup data-auth-next="create.php?restore=1" data-auth-reason="Create a free account to turn your notes into flashcards, quizzes and mind maps. Anything you typed will be waiting.">Create free account</button>
  </div>
  <?php endif; ?>

  <div id="draftBanner" class="callout mt-2 hidden" style="margin-bottom:16px">
    <ion-icon name="document-text-outline"></ion-icon>
    <div class="grow">You have an unsaved AI-generated deck <span id="draftWhen"></span>.</div>
    <button class="ui-btn sm primary" type="button" id="draftRestore">Restore</button>
    <button class="ui-btn sm ghost" type="button" id="draftDiscard">Discard</button>
  </div>

  <div id="createStage">
    <div class="tabs" role="tablist" aria-label="How do you want to create this deck?">
      <button class="tab" role="tab" data-mode="ai" aria-selected="<?= $mode === 'ai' ? 'true' : 'false' ?>"><ion-icon name="sparkles"></ion-icon> Generate with AI</button>
      <button class="tab" role="tab" data-mode="manual" aria-selected="<?= $mode === 'manual' ? 'true' : 'false' ?>"><ion-icon name="create-outline"></ion-icon> Start from scratch</button>
      <button class="tab" role="tab" data-mode="import" aria-selected="<?= $mode === 'import' ? 'true' : 'false' ?>"><ion-icon name="download-outline"></ion-icon> Import</button>
    </div>

    <!-- ================= AI ================= -->
    <section class="mode-panel" data-panel="ai" <?= $mode !== 'ai' ? 'hidden' : '' ?>>
      <?php if ($needsVerify): ?>
      <div class="callout warn mt-4">
        <ion-icon name="mail-outline"></ion-icon>
        <div>
          <strong>You've used your free AI decks.</strong> Confirm your email to keep making them: we sent a link to <?= e($user['email']) ?>.
          Can't find it? Check spam, or <button type="button" class="link-btn" data-resend-verify>send it again</button>.
          You can still start from scratch or import while you wait.
        </div>
      </div>
      <?php elseif ($trialLeft): ?>
      <div class="callout mt-4" id="trialNote">
        <ion-icon name="gift-outline"></ion-icon>
        <div>
          <strong>Try it now: your first <?= plural($trialLeft, 'AI deck') ?> <?= $trialLeft === 1 ? 'is' : 'are' ?> on us.</strong>
          Confirm your email (we sent a link to <?= e($user['email']) ?>) to unlock everything else, like AI feedback and the tutor in study sessions.
        </div>
      </div>
      <?php endif; ?>
      <?php if (!$ctx['aiConfigured'] && !$guest): ?>
      <div class="callout warn mt-4">
        <ion-icon name="key-outline"></ion-icon>
        <div>
          <?php if (is_dev()): ?>
            <strong>Connect Gemini to enable AI generation.</strong> Copy <code>config.local.example.php</code> to <code>config.local.php</code>
            and paste your API key from <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener">Google AI Studio</a>. You can still start from scratch or import.
          <?php else: ?>
            <strong>AI generation is unavailable right now.</strong> You can still start from scratch or import cards.
          <?php endif; ?>
        </div>
      </div>
      <?php endif; ?>

      <form id="aiForm" class="create-grid mt-4" novalidate>
        <div class="stack lg">
          <div class="panel pad stack">
            <h2 class="section-title"><span class="step-num">1</span> Add your material</h2>
            <label class="dropzone" id="dropzone">
              <span class="drop-icons" aria-hidden="true"><img class="px halo" src="assets/img/icons/paperclip.png" alt="" /><img class="px halo" src="assets/img/icons/image-file.png" alt="" /></span>
              <strong>Drop files here or click to browse</strong>
              <span class="small">PDF, PowerPoint, Word, images (incl. photos of handwritten notes), or text · up to 8 files, 20&nbsp;MB</span>
              <input type="file" id="fileInput" multiple accept=".pdf,.pptx,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp,.heic,.heif,application/pdf,image/*,text/plain" />
            </label>
            <div class="file-list" id="fileList"></div>
            <div class="or-divider"><span>and / or paste notes</span></div>
            <div class="field">
              <label for="notesInput" class="sr-only">Notes</label>
              <textarea id="notesInput" class="textarea notes-area" placeholder="Paste lecture notes, a textbook section, an article, a study guide…" maxlength="150000"></textarea>
              <div class="row between"><span class="hint">Tip: more detail gives better cards. Headings and bullet points help.</span><span class="hint" id="notesCount">0 characters</span></div>
            </div>
          </div>
        </div>

        <aside class="panel pad stack lg create-options">
          <h2 class="section-title"><span class="step-num">2</span> Choose what to make</h2>
          <div class="field">
            <label for="titleInput">Deck title <span class="muted">(optional)</span></label>
            <input id="titleInput" class="input" maxlength="120" placeholder="AI will suggest one" />
          </div>
          <div class="field">
            <span class="label">Generate</span>
            <div class="chips" id="outputChips">
              <label class="chip"><input type="checkbox" name="outputs" value="flashcards" checked /><ion-icon name="albums-outline"></ion-icon> Flashcards</label>
              <label class="chip"><input type="checkbox" name="outputs" value="quiz" checked /><ion-icon name="help-circle-outline"></ion-icon> Quiz</label>
              <label class="chip"><input type="checkbox" name="outputs" value="mindmap" checked /><ion-icon name="git-network-outline"></ion-icon> Mind map</label>
              <label class="chip"><input type="checkbox" name="outputs" value="cloze" checked /><ion-icon name="create-outline"></ion-icon> Fill-in-the-blanks</label>
            </div>
          </div>
          <div class="field">
            <span class="label">Amount</span>
            <div class="seg" role="radiogroup" aria-label="Amount">
              <label><input type="radio" name="amount" value="few" /> Few</label>
              <label><input type="radio" name="amount" value="standard" checked /> Standard</label>
              <label><input type="radio" name="amount" value="lots" /> Lots</label>
            </div>
          </div>
          <div class="field">
            <span class="label">Level</span>
            <div class="seg" role="radiogroup" aria-label="Level">
              <label><input type="radio" name="difficulty" value="intro" /> Intro</label>
              <label><input type="radio" name="difficulty" value="standard" checked /> Exam</label>
              <label><input type="radio" name="difficulty" value="advanced" /> Advanced</label>
            </div>
          </div>
          <div class="field">
            <label for="focusInput">Focus on <span class="muted">(optional)</span></label>
            <input id="focusInput" class="input" maxlength="300" placeholder="e.g. key dates and causes, chapter 4 only" />
          </div>
          <button type="submit" class="ui-btn ai lg block" id="generateBtn" <?= ($ctx['aiConfigured'] && !$needsVerify) || $guest ? '' : 'disabled' ?>>
            <ion-icon name="sparkles"></ion-icon> Generate deck
          </button>
          <p class="hint center" id="quotaHint"><?= $guest ? 'You need a free account to generate' : ($needsVerify ? 'Confirm your email to unlock AI generation' : ($trialLeft ? plural($trialLeft, 'free AI deck') . ' left before you confirm your email' : ($ctx['aiConfigured'] ? $ctx['remaining'] . ' of ' . $ctx['limit'] . ' AI requests left today' : ''))) ?></p>
        </aside>
      </form>
    </section>

    <!-- ================= Manual ================= -->
    <section class="mode-panel" data-panel="manual" <?= $mode !== 'manual' ? 'hidden' : '' ?>>
      <form id="manualForm" class="panel pad stack lg mt-4 narrow-form" novalidate>
        <div class="field">
          <label for="mTitle">Deck title</label>
          <input id="mTitle" class="input lg" maxlength="120" placeholder="e.g. Cell Biology: Organelles" required />
        </div>
        <div class="grid cols-2">
          <div class="field">
            <label for="mSubject">Subject <span class="muted">(optional)</span></label>
            <input id="mSubject" class="input" maxlength="80" placeholder="Biology" />
          </div>
          <div class="field">
            <span class="label">Color</span>
            <div class="swatches" data-swatches>
              <?php foreach ($colors as $i => $c): ?>
              <label class="swatch c-<?= $c ?>"><input type="radio" name="mColor" value="<?= $c ?>" <?= $i === 0 ? 'checked' : '' ?> /><span class="sr-only"><?= $c ?></span></label>
              <?php endforeach; ?>
            </div>
          </div>
        </div>
        <div class="field">
          <label for="mNotes">Notes <span class="muted">(optional, used by Speed Notes, Feynman and AI)</span></label>
          <textarea id="mNotes" class="textarea" rows="6" placeholder="Paste or write your notes for this topic"></textarea>
        </div>
        <div class="row end">
          <button type="submit" class="ui-btn primary lg"><ion-icon name="add"></ion-icon> Create deck</button>
        </div>
      </form>
    </section>

    <!-- ================= Import ================= -->
    <section class="mode-panel" data-panel="import" <?= $mode !== 'import' ? 'hidden' : '' ?>>
      <form id="importForm" class="panel pad stack lg mt-4 narrow-form" novalidate>
        <div class="callout">
          <ion-icon name="information-circle-outline"></ion-icon>
          <div>Paste one card per line. Works with <strong>Quizlet</strong> and <strong>Anki</strong> exports (tab between term and definition),
            CSV, or lines like <code>term - definition</code> / <code>term: definition</code>. You can also load a PrepSession <code>.json</code> backup.</div>
        </div>
        <div class="field">
          <label for="iTitle">Deck title</label>
          <input id="iTitle" class="input lg" maxlength="120" placeholder="e.g. Spanish vocab: unit 3" />
        </div>
        <div class="field">
          <div class="row between">
            <label for="iText">Cards</label>
            <label class="ui-btn sm ghost file-btn"><ion-icon name="document-attach-outline"></ion-icon> Load file<input type="file" id="iFile" accept=".txt,.csv,.tsv,.json" hidden /></label>
          </div>
          <textarea id="iText" class="textarea mono" rows="12" placeholder="photosynthesis&#9;how plants turn light into chemical energy&#10;mitochondria - the cell's powerhouse&#10;ATP: the cell's energy currency"></textarea>
          <span class="hint" id="iCount">0 cards detected</span>
        </div>
        <div class="row end">
          <button type="submit" class="ui-btn primary lg"><ion-icon name="download-outline"></ion-icon> Import deck</button>
        </div>
      </form>
    </section>
  </div>

  <!-- ================= Review AI output ================= -->
  <section id="reviewStage" hidden></section>
</div>

<!-- Generating overlay -->
<div class="gen-overlay" id="genOverlay" hidden>
  <div class="gen-card" role="status" aria-live="polite">
    <div class="gen-orb"><ion-icon name="sparkles"></ion-icon></div>
    <h2 id="genStep">Reading your material…</h2>
    <p class="soft small" id="genSub">This usually takes 15 to 60 seconds.</p>
    <div class="bar mt-4" id="genUploadBar" hidden><span style="width:0%"></span></div>
    <ol class="gen-steps" id="genSteps"></ol>
    <button class="ui-btn ghost sm mt-4" type="button" id="genCancel">Cancel</button>
  </div>
</div>

<script>window.CREATE_CTX = <?= json_encode($ctx) ?>;</script>
<?php
$hide_footer  = true;
$page_scripts = ['assets/js/mindmap.js', 'assets/js/create.js'];
require __DIR__ . '/includes/footer.php';
