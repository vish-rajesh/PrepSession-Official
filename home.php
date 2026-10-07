<?php
require_once __DIR__ . '/includes/config.php';
$page_title   = 'PrepSession · Turn your notes into a study plan';
$extra_css    = ['assets/css/landing.css'];
$active       = 'home';
$page_scripts = ['assets/vendor/anime.umd.min.js', 'assets/js/landing.js'];
$home_user    = current_user();
// A real "hit counter": study sessions logged on this PrepSession.
$sessionsLogged = (int) db()->query("SELECT COUNT(*) FROM study_sessions WHERE status != 'active'")->fetchColumn();
// Real reviews only: each one passed moderation (includes/guestbook.php) before going up.
require_once __DIR__ . '/includes/guestbook.php';
$entries = guestbook_published(12);
require __DIR__ . '/includes/header.php';
$px = fn(string $name, string $alt = '', string $cls = '') => '<img class="px ' . e($cls) . '" src="assets/img/icons/' . e($name) . '.png" alt="' . e($alt) . '" />';
?>
<div class="landing">
  <!-- ===== Hero: library photo with Vanta waves washing over it (WebGL, loaded after the page) ===== -->
  <section class="desk-hero photo-zone waves-zone" id="hero">
    <img class="bg-photo" src="assets/img/bg/bg-library-reading-room-md.webp" srcset="assets/img/bg/bg-library-reading-room-sm.webp 768w, assets/img/bg/bg-library-reading-room-md.webp 1280w, assets/img/bg/bg-library-reading-room.webp 1920w" sizes="100vw" alt="" fetchpriority="high" decoding="async" />
    <div class="waves-bg" aria-hidden="true"></div>
    <div class="bg-scrim hero-scrim" aria-hidden="true"></div>

    <ul class="desk-icons" aria-label="Shortcuts">
      <li><a class="desk-icon" href="<?= $home_user ? 'prepSession.php' : 'study.php' ?>"><?= $px('computer') ?><span>study.exe</span></a></li>
      <li><a class="desk-icon" href="create.php"><?= $px('paperclip') ?><span>my_notes</span></a></li>
      <li><a class="desk-icon" href="#how"><?= $px('notepad') ?><span>readme.txt</span></a></li>
    </ul>

    <div class="hero-copy">
      <p class="boot-line" aria-hidden="true"><span class="boot-text">C:\LIBRARY\PREPSESSION&gt; study --smarter</span><span class="caret"></span></p>
      <h1 class="hero-title">STUDY . . . QUICK &amp; EFFECTIVELY</h1>
      <p class="hero-sub">Drop in your notes, slides or a photo of your handwriting. Get flashcards, quizzes and mind maps in seconds, then a guided session built on how memory actually works.</p>
      <div class="hero-ctas">
        <a href="<?= $home_user ? 'dashboard.php' : 'study.php' ?>" class="cta-start">
          <span><?= $home_user ? 'GO TO DASHBOARD' : 'START NOW' ?></span><?= $px('arrow', '', 'cta-arrow') ?>
        </a>
        <?php if (!$home_user): ?>
          <button type="button" class="cta-ghost" data-open-signup>Create a free account</button>
        <?php endif; ?>
      </div>
    </div>
  </section>

  <!-- ===== How it works (photo + connecting points) ===== -->
  <section class="photo-zone how" id="how">
    <img class="bg-photo" src="assets/img/bg/bg-discman-desk-md.webp" srcset="assets/img/bg/bg-discman-desk-sm.webp 768w, assets/img/bg/bg-discman-desk-md.webp 1280w, assets/img/bg/bg-discman-desk.webp 1920w" sizes="100vw" alt="" loading="lazy" decoding="async" />
    <div class="bg-scrim" aria-hidden="true"></div>
    <canvas class="idea-net" aria-hidden="true"></canvas>
    <div class="how-inner">
      <h2 class="zone-title">How PrepSession works</h2>
      <p class="zone-sub">Four steps from a pile of notes to remembering it on exam day.</p>
      <div class="how-grid">
        <article class="win how-step" data-reveal>
          <div class="win-bar"><span class="win-title">01 · notes_in.exe</span><span class="win-btns" aria-hidden="true"><span>_</span><span>□</span></span></div>
          <div class="win-body">
            <?= $px('paperclip', '', 'how-icon') ?>
            <h3>Notes in, study kit out</h3>
            <p>Attach a PDF, PowerPoint, Word doc or a photo of handwritten notes. AI writes flashcards, a quiz, a mind map and fill-in-the-blanks from <em>your</em> material, and you check everything before it's saved.</p>
          </div>
        </article>
        <article class="win how-step" data-reveal>
          <div class="win-bar"><span class="win-title">02 · session.exe</span><span class="win-btns" aria-hidden="true"><span>_</span><span>□</span></span></div>
          <div class="win-body">
            <?= $px('computer', '', 'how-icon') ?>
            <h3>A guided, timed session</h3>
            <p>Pick a session type (learn, review, understand, exam practice) and your time. PrepSession builds the plan in phases, schedules breaks and keeps the clock, so all you do is focus.</p>
          </div>
        </article>
        <article class="win how-step" data-reveal>
          <div class="win-bar"><span class="win-title">03 · find_gaps.exe</span><span class="win-btns" aria-hidden="true"><span>_</span><span>□</span></span></div>
          <div class="win-body">
            <?= $px('mic', '', 'how-icon') ?>
            <h3>Say what you know</h3>
            <p>Write down everything you remember, or explain it out loud Feynman-style and talk with an AI student who asks you questions back. AI compares it with your notes and turns the gaps into new cards.</p>
          </div>
        </article>
        <article class="win how-step" data-reveal>
          <div class="win-bar"><span class="win-title">04 · schedule.exe</span><span class="win-btns" aria-hidden="true"><span>_</span><span>□</span></span></div>
          <div class="win-body">
            <?= $px('calendar', '', 'how-icon') ?>
            <h3>Right on schedule</h3>
            <p>Spaced repetition brings each card back right before you'd forget it. Exam plans, mock exams and a readiness forecast get you ready for the day itself.</p>
          </div>
        </article>
      </div>
      <ul class="method-strip" aria-label="Study methods">
        <?php foreach (study_methods() as [$label, , $ic]): ?>
          <li><ion-icon name="<?= e($ic) ?>" aria-hidden="true"></ion-icon> <?= e($label) ?></li>
        <?php endforeach; ?>
      </ul>
      <div class="zone-ctas">
        <?php if (!$home_user): ?><button type="button" class="cta-start sm" data-open-signup><span>Start studying smarter: it's free</span><?= $px('arrow', '', 'cta-arrow') ?></button><?php endif; ?>
      </div>
    </div>
  </section>

  <!-- ===== Guestbook ===== -->
  <section class="paper-zone" id="guestbook">
    <div class="paper-inner">
      <div class="zone-head">
        <h2 class="zone-title dark">Guestbook</h2>
        <div class="hit-counter" aria-label="<?= $sessionsLogged ?> study sessions logged on PrepSession">
          <span class="hits" data-count="<?= $sessionsLogged ?>"><?= str_pad((string) min(999999, $sessionsLogged), 6, '0', STR_PAD_LEFT) ?></span>
          <span class="hits-label">study sessions logged here</span>
        </div>
      </div>
      <div class="win guestbook">
        <div class="win-bar"><span class="win-title">guestbook.htm · Reviews</span><span class="win-btns" aria-hidden="true"><span>_</span><span>□</span><span>×</span></span></div>
        <div class="gb-entries">
          <?php if (!$entries): ?>
            <p class="gb-empty">No entries yet. Be the first to sign the guestbook.</p>
          <?php endif; ?>
          <?php foreach ($entries as $i => $entry): ?>
            <article class="gb-entry" data-reveal>
              <div class="gb-head">
                <span class="gb-num">#<?= str_pad((string) (count($entries) - $i), 3, '0', STR_PAD_LEFT) ?></span>
                <strong class="gb-name"><?= e($entry['name']) ?></strong>
                <span class="gb-stars" aria-label="<?= (int) $entry['rating'] ?> out of 5 stars"><?= str_repeat('★', (int) $entry['rating']) . str_repeat('☆', 5 - (int) $entry['rating']) ?></span>
                <span class="gb-date"><?= e(guestbook_date($entry['published_at'])) ?></span>
              </div>
              <p><?= e($entry['body']) ?></p>
            </article>
          <?php endforeach; ?>
          <p class="gb-sign"><a href="review.php">Sign the guestbook: leave your own review <?= $px('arrow', '', 'gb-sign-ico') ?></a></p>
        </div>
      </div>
    </div>
  </section>

</div>
<?php require __DIR__ . '/includes/footer.php'; ?>
