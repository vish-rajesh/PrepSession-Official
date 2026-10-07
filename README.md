# PrepSession

**Turn your notes into a study plan.** Drop in lecture slides, a PDF, a Word doc, a photo of handwritten notes, or plain text. PrepSession uses AI to build flashcards, a quiz, a mind map and fill-in-the-blank passages from *your* material. It then guides you through a timed, multi-method study session and schedules spaced-repetition reviews so the material sticks.

## Features

| | |
|---|---|
| **AI deck generation** | PDF, PPTX (incl. speaker notes), DOCX, images, TXT/MD/CSV, or pasted text → flashcards, quiz (recall, *why/how*, and application questions), mind map, fill-in-the-blanks, summary. Everything is editable before you save. |
| **Math** | Formulas from AI (and any LaTeX in `\( … \)` / `\[ … \]`) are typeset with KaTeX, loaded only on pages that show math; plain-text math like `x^2`, `sqrt(x)` or `<=` is tidied into x², √, ≤. Read-aloud says math in words ("x squared", "the integral from 0 to 1 of…"), and answers like `1/2` match `\frac{1}{2}`. |
| **Twelve study methods** | **Recall:** flashcards (optionally *typed*, with key-word feedback and a suggested rating) · self-quizzing with confidence ratings · fill in the blanks · Speed Notes (blurting) with AI gap analysis · **mock exam** (timed, mixed, flag + navigate, feedback after submitting, "why did I miss it?" tags, retry round). **Understand:** **Why & How** (explain why a fact is true / how two connect / give an example, checked by AI) · **Tell Them Apart** (sort examples between look-alike concepts) · **Spot the Error** (find and fix planted mistakes) · Feynman technique with an AI "curious student" · **Worked Examples** (solved → half-solved → solve it yourself). **Visualise:** mind mapping *from memory* + recall mode · **Sketch It** (drawing canvas, then compare + AI feedback on the drawing). Every tool except Worked Examples has a no-AI version. |
| **Session types** | *Learn something new*, *Review & remember*, *Understand deeply*, *Exam practice*, or *Custom*. Each builds a phased plan (warm-up → learn → practise → deepen → wrap-up, or test → fix mistakes) adapted to what's in the deck and the time you have. Sessions open with a pre-test or a 2-minute brain dump and close with an **exit ticket**; its "still fuzzy" point is offered as next session's goal. Gemini reads each deck once to tell what kind of knowledge it holds (facts, concepts, procedures; vocabulary, look-alike ideas, visual), and sessions lean on the methods that fit, following the Knowledge-Learning-Instruction framework: worked examples, error-spotting and mixed practice for problem-solving topics; spaced retrieval for memorising; explaining and comparing for ideas. |
| **AI coaching inside sessions** | A **hint ladder** on flashcards (broad cue → narrower cue → first letters; using one caps the honest rating at Hard; hints are cached on the card so each costs one AI call ever) · typed answers checked **by meaning**, so paraphrases count · **"Why not my answer?"** on missed quiz picks · **re-test your misses from a new angle** (apply it, name it, spot an example, find the mistake) so you can't lean on the card's wording · a **Tutor** window grounded in your notes ("Guide me" is Socratic; "Just explain" answers directly; save anything as a card) · a **coach's debrief** on the recap built from what you actually missed. |
| **Study tools dock** | Index-card tabs on every page open Win98-style windows that follow you between pages and into sessions: **Music** (Spotify study stations, any Spotify link, a pop-out player that keeps playing while you move around, optional remote for your own Spotify) · **Sticky notes** (saved to your account; pin one on top of every page) · **Read aloud** (selection, pasted text or the whole page; Alt+R) · **Scratchpad** (the full paint program) · **Accessibility** (text size, Atkinson Hyperlegible, roomier text, high contrast, underlined links, reduce motion, reading ruler). |
| **Voice** | Read-aloud buttons on cards, quiz questions, explanations, tutor replies and the debrief, plus an auto-read option for flashcards. Dictate answers anywhere you type an explanation; the Feynman student can **talk it through** (it asks out loud, the mic opens for your answer). Uses ElevenLabs when configured, the browser's own voices otherwise. |
| **Drawing & mind maps** | **Paint:** pen with pressure/speed, pencil, marker, highlighter, calligraphy nib, spray, eraser, line, arrow, rectangle, ellipse, text, fill bucket, eyedropper; size, opacity, 16-colour palette + custom + recent; blank/ruled/graph/dot paper; undo/redo; PNG export. **Mind maps:** fill/text/border colour, size, bold, five shapes, study markers (⭐ ❓ ⚠️ ✅ 💡 🔁), labelled links (concept maps), curved/straight/elbow lines, dashes, arrows, paper styles, collapse branches, one-click **Tidy**, undo/redo. |
| **Guided sessions** | Alternating methods, optional mixing of related decks, fixed break rhythms (12+3, 25+5, 50+10), "Park a thought" (T) for distractions, focus mode, keyboard shortcuts, a session goal, wake lock, resume-after-refresh. |
| **FSRS-6 spaced repetition** | The modern open-source scheduler (ported from py-fsrs and verified to match it exactly), with learning steps, a per-user memory target, and predicted recall for every card. Missed quiz questions return in the same round until correct. |
| **Exam planner** | Add an exam date and its decks → sessions spaced at ~15% of the time remaining, each with a session type (learn while there are new cards; review and deep-understanding days; mock exams in the second half, one two sessions out; a light review the day before), an exam-day readiness forecast, cards pulled forward so nothing is due *after* the exam, and a calendar export with your if-then plan. |
| **Metacognition** | Confidence ratings (Guess / Unsure / Sure) before feedback, calibration feedback ("when you're sure, you're right 64%"), confident-error highlighting, session goals, reflections, and a cramming warning. |
| **Progress & insights** | Daily goal ring, streaks, activity heatmap, predicted recall, 7-day review forecast, per-deck mastery, struggling-card detection with **AI "Fix this card"**, and a recap that shows key takeaways only *after* you've practised recalling. |
| **Research notes** | "Why this works" buttons throughout sessions explain each method's research basis in plain language, with effect sizes and links to the papers. |
| **Friends & study rooms** | Add friends with a friend code or an invite link (no searching by name or email). Start a **study room** (up to 8 people, invite-only): one shared focus timer with breaks, a chat, and a **live group quiz** on the host's deck (same question for everyone, 20 seconds, points for speed, answer reveal with how the room voted, leaderboard). Between quizzes you study on your own and the room follows you as a small window with the timer, chat and quiz alerts. Friends see who's online and in which room (can be turned off in Settings). Rooms poll the server every 2 to 6 seconds, since serverless hosting can't hold a connection open. |
| **Tutor side panel** | During a session, **Tutor** (or the A key) opens a chat beside the task that knows the deck's notes and the card on screen. *Guide me* mode gives hints and questions instead of answers; *Just explain* answers directly. Replies can be read aloud and saved as flashcards. On phones it opens as a bottom sheet. |
| **Accounts** | Sign up with email verification (a link is emailed; a new account can make **2 AI decks straight away**, and every other AI feature unlocks once the email is verified), log in, remember me, password reset, profile, preferences (incl. dark mode), full data export, account deletion. |
| **Sharing & portability** | Share a deck by link: anyone can **study it right away without an account**, or save their own copy (shown as "N people have added this deck"). Sign-ups through a shared deck or a friend link are credited to the person who shared it, and once the new account confirms its email **both get 5 extra AI requests a day** (up to 50). Import from Quizlet/Anki/CSV, export CSV / Anki TSV / JSON backup. |
| **Guest mode** | Run a quick session without an account; anything created is kept on the device and offered after sign-up. Guests can also open **Upload notes** and look around; uploading, generating or saving opens a sign-up prompt that explains why, and anything they typed is restored after they sign up. |
| **Moderated guestbook** | Reviews go public only after a check: instant local rules (links, emails, phone numbers, strong language), then Gemini (appropriate? the writer's own words rather than copied lyrics or articles? actually about PrepSession?). If something needs changing, the exact words are highlighted so the writer can fix them. Without AI, reviews wait for an admin (`ADMIN_EMAILS`) to approve them on the guestbook page. |

## The research behind it

PrepSession is designed around the best-supported findings in learning science. The summaries and sources live in `includes/science.php` and appear in the "Why this works" notes during sessions.

| Finding | Strength | How PrepSession uses it |
|---|---|---|
| **Retrieval practice:** testing beats rereading (g ≈ 0.5); covert recall works as well as typing; quizzes lower test anxiety | Strong | Every method is retrieval; notes are hidden while recalling; key takeaways appear only after the session |
| **Spacing:** the best gap is ≈10 to 20% of the time until the test (Cepeda et al., 2008) | Strong | FSRS scheduling; exam plans space sessions at ~15% of the time remaining, clamped to 1 to 7 days |
| **Successive relearning:** recall in each of several sessions (68% vs 26% retention) | Strong | Learning steps within a session, missed questions requeued until right, reviews in later sessions |
| **FSRS beats SM-2** at predicting recall in 99.6% of ~10k collections | Strong | FSRS-6 replaces SM-2; existing cards migrate automatically |
| **Pretesting** improves later learning, even when guesses are wrong (Pan & Carpenter, 2023) | Moderate to strong | Warm-up pre-test when a deck is mostly new |
| **Self-explanation** (g = 0.55) and **interactive teaching** (g = 0.56) | Moderate | Feynman task with AI feedback + a curious-student dialogue |
| **Concept maps work as retrieval, not as copying** (Karpicke & Blunt, 2011; Blunt & Karpicke, 2014) | Moderate | "Map it from memory, then compare" replaces building maps from notes in sessions |
| **Interleaving** helps with similar topics (g = 0.42) but *hurts* word lists (Brunmair & Richter, 2019) | Conditional | Optional deck mixing, with a note to keep vocabulary decks separate |
| **Metacognitive illusions** + **hypercorrection** of confident errors | Moderate | Confidence ratings, calibration feedback, confident-error notes |
| **Fixed breaks** reduce fatigue vs self-timed breaks (Biwer et al., 2023) | Moderate | Break rhythm choices built into the plan |
| **Sleep between sessions** halves relearning time (Mazza et al., 2016) | Moderate | One session per day, final review the day before the exam |
| **If-then plans** (d = 0.65; Gollwitzer & Sheeran, 2006) | Strong | Exam plans ask when and where; calendar export with reminders |
| **Lesson structure:** start with a short review of previous learning, new material in small steps (Rosenshine, 2012); generative activities (Fiorella & Mayer, 2016) | Moderate to strong | Session types run in phases; warm-up brain dump, exit ticket, "still fuzzy" → next goal |
| **Elaborative interrogation** (moderate utility, better with prior knowledge); **concrete examples** help concept learning (d = 0.74 to 1.67), but self-made examples are overrated without an expert comparison | Moderate | Why & How, used after first learning; "give an example" prompts only with AI so there's always an expert example to compare |
| **Case comparison** beats studying cases one at a time (d = 0.50); classifying examples beats reading or generating them | Moderate to strong | Tell Them Apart: sort examples between look-alike concepts, then the key differences |
| **Erroneous examples:** finding and fixing errors pays off on delayed tests (d = 0.33), but correct examples come first | Moderate | Spot the Error, placed in review/deepen sessions, not first learning |
| **Drawing** helps (median d = 0.40), mainly when you compare the drawing with the source (g = 0.35); no benefit for plain term definitions | Moderate, conditional | Sketch It always ends with a comparison; used for deep understanding, not vocabulary |
| **Worked examples** (g = 0.48 in maths), fading the help; forced "explain this step" prompts didn't add | Moderate to strong | Worked Examples: solved → faded → solve, with each step's reason shown rather than quizzed |
| **Practice tests under test conditions;** delayed feedback ≥ immediate; 72% of students said regular retrieval made them less nervous | Moderate to strong | Mock Exam with feedback after submitting, error tags and a retry round |
| **Self-scoring against standards** (idea units) reduces overconfidence | Moderate | Typed flashcard answers show which key words you got and suggest a rating |
| **Plan making** stops unfinished tasks from intruding (Masicampo & Baumeister, 2011) | Moderate | "Park a thought" during sessions; parked thoughts appear on the recap |

What the app deliberately does *not* claim: the "phone on the desk drains your brain" effect failed replication, so focus features target active multitasking rather than phone presence.

## Design: an early-2000s library, on a Win98 desktop

The look is cramming in a university library around 2004: dark green reading-room leather,
brass lamps, cream paper and a beige computer in the corner. Webcore supplies the chrome
(title bars, pixel icons, a CRT clock); the library supplies the mood.

- **Palette:** dark navy-green ("pine", `#12302b` → `#071512`), the original tan `#9f9773`, cream paper, brass, highlighter yellow (also the text-selection colour) and red-pen accents. Light mode is the reading room; dark mode is the library after hours. Method and deck colours are muted ink and book-spine shades.
- **Type:** Fraunces (a bold, bookish serif) for headings, Poppins for reading, labels, buttons and numbers (tabular figures for timers and stats). Pixel type (Pixelify Sans, VT323) is kept for decoration only: the logo, the home headline, command-line boot lines, desktop icons, window title bars, the status bar and the hit counter.
- **Photos as backgrounds:** real study photos (the library, a desk at night, notes, a lamp-lit desk, a Discman on a textbook) sit behind each landing section with the animation drawn *over* them. The originals were small (500 to 736 px), so they were upscaled 4× with Real-ESRGAN, given a light warm grade (soft film curve, green shadows, golden highlights, a little bloom and fine grain) and exported as 768/1280/1920 px WebPs with `srcset`. No glitches or distortion.
- **Motion:** Vanta WAVES (three.js) behind the home hero, self-hosted and loaded after the page is up, paused off screen and in hidden tabs, 30 fps unless you move the mouse (a still gradient without WebGL or with reduced motion); a calm "connecting points" network over the other section photos (a fixed mesh on a 2D canvas; the cursor parts it and lights nearby threads brass); anime.js for the boot line, headline, desktop icons, reveals and the hit counter. Everything respects `prefers-reduced-motion` and the Accessibility tool.
- **Icons:** pixel icons at native size, scaled crisply with `image-rendering: pixelated`, plus a hand-made set (notepad, sticky note, calendar, CD, pencil, magnifier, speech bubble) and an MS Paint-style tool sprite.
- **Restraint:** the study session stays calm: same palette and type, no moving backgrounds.

**Performance.** Static files are served with ETags, long-lived immutable caching for versioned assets and gzip (`router.php` locally, `.htaccess` on Apache); PHP pages are compressed too. Ionicons are self-hosted (only the icons the app uses). No `backdrop-filter`, fixed backgrounds or blend modes. The home network runs at 30 fps when idle (60 while you interact) and pauses off screen and in hidden tabs; home idles at about 4% CPU, down from about 19% with WebGL. The session timer only repaints when the displayed second changes. Dock tools load their code (paint program, Spotify remote) only when opened, and a restored music window waits for a click instead of reloading the player on every page.

Old assets are archived in `_backup/` (`pre-webcore/`, `pre-library/`, `pre-hq/`).

## Quick start (local)

**Requirements:** PHP 8.1+ with `pdo_sqlite`, `curl`, `zip`, `fileinfo`, `mbstring` (all standard in Homebrew / most distros). No Composer, Node or database server needed.

```bash
./serve.sh                 # → http://127.0.0.1:8000
```

`serve.sh` runs PHP's built-in server with several workers (so a long AI request doesn't block the app), raised upload limits, and `router.php`, which blocks the database and config files from being served.

### Connect the AI (Gemini)

1. Get a free API key at **https://aistudio.google.com/app/apikey**
2. Open **`config.local.php`** (already created, and git-ignored) and replace `PASTE_YOUR_GEMINI_API_KEY_HERE` with your key:
   ```php
   'GEMINI_API_KEY' => 'AIza...your key...',
   ```
3. Reload the app. That's it.

If `config.local.php` is missing: `cp config.local.example.php config.local.php`. Any setting can also come from an environment variable of the same name (e.g. `GEMINI_API_KEY=... ./serve.sh`).

| Setting | Default | Notes |
|---|---|---|
| `GEMINI_MODEL` | `gemini-3.8-flash` | Primary model |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.5-flash-lite` | Used automatically if the primary is unavailable, renamed, or rate-limited |
| `AI_DAILY_LIMIT` | `60` | AI requests per user per rolling 24 h, to protect your bill |
| `APP_ENV` | `development` | Set `production` when deploying (hides errors and dev-only reset links) |
| `DATA_DIR` | `./data` | Where the SQLite DB lives; put it outside the web root in production |
| `DATABASE_URL` | empty | A `postgresql://…` URL to use Postgres instead of SQLite (needed on Vercel; tables are created automatically, Postgres 16+) |
| `UPLOAD_MAX_MB` | 20 (4 on Vercel) | Largest note upload per generation |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | empty / 587 | Recommended for hosting: sends sign-up verification and password-reset email through any SMTP provider (Resend, Brevo, Mailgun, SendGrid, Postmark, Gmail app password). `SMTP_HOST=off` forces `data/mail.log` (handy for test servers) |
| `MAIL_ENABLED` / `MAIL_FROM` / `MAIL_FROM_NAME` | off | Without SMTP: PHP `mail()`; with neither, emails go to `data/mail.log` and links show on screen in dev mode |
| `AI_TRIAL_DECKS` | `2` | AI deck generations a new account can make before confirming its email |
| `AI_UNVERIFIED_LIMIT` | `0` | Other AI requests per day an account gets before it verifies its email (0 = none until verified) |
| `ADMIN_EMAILS` | empty | Comma-separated account emails that can approve or reject guestbook reviews |
| `GUESTBOOK_DAILY_AI` | `300` | Site-wide cap on AI review checks per day (guests included); over the cap, reviews wait for an admin |

Without a key everything except AI generation and AI feedback still works. Manual decks, import, sessions and spaced repetition don't need it.

### Connect voice (ElevenLabs, optional)

Add your key to `config.local.php`:

```php
'ELEVENLABS_API_KEY' => 'sk_...',
```

That switches read-aloud to ElevenLabs voices (Flash v2.5) and voice input to Scribe for logged-in users. The key stays on the server (`api/voice.php`). Each user gets a daily allowance (`VOICE_DAILY_CHARS`, `VOICE_DAILY_SECONDS`), and generated audio is cached in `DATA_DIR/tts_cache`, so a card read twice is only paid for once. Without a key, read-aloud and dictation use the browser's built-in speech engines.

| Setting | Default | Notes |
|---|---|---|
| `ELEVENLABS_VOICE_ID` | `JBFqnCBsd6RMkjVDRZzb` | Default voice; students can pick another in the Read aloud tool |
| `ELEVENLABS_TTS_MODEL` / `ELEVENLABS_STT_MODEL` | `eleven_flash_v2_5` / `scribe_v2` | Falls back to `scribe_v1` if the account doesn't have v2 |
| `VOICE_DAILY_CHARS` / `VOICE_DAILY_SECONDS` | `20000` / `900` | Per user per rolling 24 h |

### Connect Spotify (optional)

The Music tool works with no setup: it uses Spotify's embedded player (full tracks if you're logged in to Spotify in the browser, 30-second previews otherwise), and **Pop out** keeps it playing in its own small window while you move between pages.

To also see and control what's playing on your own Spotify (phone, laptop, speaker):

1. Create an app at **https://developer.spotify.com/dashboard** and select **Web API**.
2. Add the redirect URI **`http://127.0.0.1:8000/spotify_callback.php`** (Spotify no longer accepts `localhost`; use your real HTTPS URL in production).
3. Put the client ID in `config.local.php` as `'SPOTIFY_CLIENT_ID' => '...'` (no secret needed: sign-in uses PKCE in the browser).

Spotify's current rules apply: apps in development mode are limited to a handful of allow-listed users (add them under *User Management*), and playback control needs Spotify Premium. Free accounts can still connect, see their playlists and open them in the player.

## How it's built

```
index.php            → dashboard (logged in) or home
home.php             landing page             study.php       guest study entry
dashboard.php        today, exams, insights   create.php      new deck: AI / manual / import
deck.php             deck editor              prepSession.php session setup + runner
studyRecap.php       session recap            account.php     profile, prefs, data
exam.php             exam plan + readiness    verify.php      email verification link
shared.php           public shared deck       reset.php       password reset
player.php           pop-out music player     spotify_callback.php  Spotify sign-in (PKCE)
friends.php          friends, invite link     room.php        a group study room

api/                 JSON endpoints (all POSTs need the CSRF token)
  index.php          Vercel entry point only: runs the requested page, blocks private files (see vercel.json)
  auth.php           register (+ verification email), login, logout, forgot/reset, profile, password, delete, resend_verification
  decks.php          list/get/export, create/update/delete/duplicate/share/import
  cards.php          add/update/delete, review (SRS), review queue
  sessions.php       start/finish/reflect/list
  exams.php          exams: list/get/create/update/delete + calendar (.ics) export
  settings.php       preferences
  ai.php             generate, more, recall analysis, feynman (+ follow-up), explain, grade, fix_card,
                     hints, check, why_wrong, variants, tutor, debrief
  voice.php          ElevenLabs text-to-speech (cached, quota) + speech-to-text; status, voices
  store.php          small per-user storage for dock tools (sticky notes)
  guestbook.php      submit a review (local rules + Gemini moderation), list, admin approve/reject
  social.php         friends: overview, add by code, accept/decline/cancel/remove, pulse (new requests + room invites)
  rooms.php          study rooms: create, join, leave, poll, chat, answer, invite; host: timer, quiz_start/stop, kick, end

includes/
  config.php         bootstrap + config (config.local.php / env vars)
  db.php             SQLite or Postgres connection + versioned migrations
  session_db.php     database-backed PHP sessions (used with Postgres)
  auth.php           sessions, remember-me tokens, rate limiting, CSRF, password reset
  decks.php          deck/card data layer + dashboard stats
  fsrs.php           FSRS-6 scheduler (port of py-fsrs, MIT)
  srs.php            spaced repetition on top of FSRS (ratings, states, retention target)
  exams.php          exam plans, readiness forecast, exam-aware scheduling, .ics export
  science.php        the research summaries behind the "Why this works" notes
  mailer.php         outgoing email: SMTP (STARTTLS/TLS + AUTH), PHP mail(), or a dev log
  gemini.php         Gemini REST client (JSON schema output, model fallback, quota)
  ai_tasks.php       prompts + schemas; all model output is validated before use
  extract.php        PDF/image/DOCX/PPTX/text upload handling (in memory, never stored)
  voice.php          ElevenLabs client, voice quotas, TTS disk cache
  guestbook.php      guestbook data, local moderation rules, admin check
  social.php         friend codes, requests, presence, referrals (credit + bonus AI requests)
  rooms.php          study rooms: membership, shared timer, live group quiz, chat, host hand-over

assets/js/           core.js (helpers, pixel icons, PS.voice read-aloud + dictation, sound), fsrs.js (FSRS mirror), mindmap.js,
                     dock.js (tools dock: music, sticky notes, read aloud, scratchpad, accessibility),
                     social.js (friend/invite checks, PS.Room client, the study-room dock window), friends.js, room.js,
                     draw.js (paint program), tutor.js (session tutor), spotify.js (PKCE remote, loaded on demand),
                     create.js, deck.js, session.js (session types, phased plan, runner),
                     session-methods.js (core methods), session-tools.js (warm-up, wrap-up, Why & How,
                     Tell Them Apart, Spot the Error, Sketch It, Worked Examples, Mock Exam), exams.js,
                     landing.js (Vanta waves loader, connecting-points network, anime.js intros), fx.js (dashboard count-up)
assets/css/          app.css (components + tokens), pages.css, session.css, mindmap.css, social.css (friends + rooms),
                     landing.css (home/study/guestbook), webcore.css (the visual theme layer), tools.css (dock,
                     paint program, accessibility settings)
assets/img/          icons/ (pixel icons at native size + paint-tools sprite), bg/ (background photos, 3 sizes), team/
assets/vendor/       anime.js 4, Ionicons 7.1 (self-hosted subset) (MIT; see NOTICE.md)
```

**Design decisions**

- **No framework, no build step.** The original project was plain PHP/HTML/JS, and that keeps it easy to host anywhere PHP runs.
- **Decks are the core object.** One topic holds flashcards, quiz, mind map, cloze passages and source notes, so one upload feeds every study method.
- **API keys never reach the browser.** All AI calls go through `api/ai.php` and all voice calls through `api/voice.php`, each with a per-user daily quota. Spotify uses PKCE, so there's no secret at all.
- **AI output is untrusted input.** It's schema-constrained, normalized server-side, and rendered only as text. The UI builder `PS.el()` refuses raw HTML.
- **The SQLite DB migrates itself** (`PRAGMA user_version`). Existing v1 data (`library_items`) converts to decks automatically.
- **The scheduler is verified, not hand-rolled.** The PHP and JS FSRS ports were checked against the official py-fsrs on 3,003 random reviews: identical states and due dates (differences ~1e-15).
- **Research findings set the rules, including the limits.** Spot the Error isn't used for first learning (correct examples come first), "give an example" prompts need AI so there's an expert example to compare against, Sketch It always ends with a comparison, and Worked Examples show each step's reason instead of quizzing it. These choices follow the meta-analyses cited on the science page.
- **AI helps the student retrieve; it doesn't retrieve for them.** Hints never contain the answer's key words (checked server-side), the tutor defaults to Socratic mode and won't reveal the card on screen, and re-tests ask about the same fact from a different angle.
- **Every tool works without AI except Worked Examples.** Offline versions use the deck's own cards: look-alike cards side by side, true/false statements with swapped answers, a key-term checklist for sketches.
- **Mock-exam answers update the schedule only for questions you actually saw;** unanswered-but-seen counts as forgotten, and unreached questions don't touch your cards.
- **The session timer is timestamp-based,** so it stays accurate when the tab is in the background. Study time is logged via `sendBeacon` even if the tab closes mid-session.

## Deploying

Any host with PHP 8.1+ and a persistent disk works (shared hosting, a VPS, etc.). **Easiest free option: Vercel** + Neon Postgres, imported straight from GitHub; see [deploy/VERCEL.md](deploy/VERCEL.md) (`vercel.json` + `api/index.php` are already set up). **Free servers:** Azure for Students ([deploy/AZURE.md](deploy/AZURE.md)) or Oracle Cloud's Always Free tier ([deploy/ORACLE.md](deploy/ORACLE.md)); both use the one-command setup script `deploy/server-setup.sh`.

**Checklist**

1. **Keys** in `config.local.php` (or environment variables):
   - `GEMINI_API_KEY`: required for AI generation, in-session coaching and guestbook moderation.
   - `ELEVENLABS_API_KEY`: optional (AI voices + transcription; browsers' built-in speech is used otherwise).
   - `SPOTIFY_CLIENT_ID`: optional (remote control of the student's own Spotify; embeds work without it).
2. **Settings:** `APP_ENV=production`, `APP_URL=https://your-domain` (share links, reset emails, Spotify redirect), `ADMIN_EMAILS=you@…` (guestbook moderation), and `DATA_DIR` pointing **outside the web root**, writable by PHP.
3. **Email:** set the `SMTP_*` settings (or `MAIL_ENABLED=true` if your host's `mail()` works) and a real `MAIL_FROM` on a domain you can send from. With Resend: `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=465`, `SMTP_USER=resend`, `SMTP_PASS=` your API key; until your domain is verified at resend.com/domains, `onboarding@resend.dev` only delivers to the Resend account's own email. New accounts get a verification link; without working email they can't verify, and password resets only reach `data/mail.log`.
4. **Spotify (if used):** in the Spotify dashboard add the redirect `https://your-domain/spotify_callback.php`, and add your users under *User Management* (development-mode apps allow only a few). Ask Spotify for an extension if you need more.
5. **Rotate secrets:** revoke the old `OPENAI_API_KEY` that is still in git history (see Security notes), and never commit `config.local.php`.
6. **HTTPS** is required (microphone access, Spotify sign-in and secure cookies need it).
7. **Web server rules:** Apache uses the included `.htaccess` (blocks `data/`, `includes/`, dotfiles, `*.sqlite`, `config.local.php`; gzip; long caching for versioned assets). PHP-FPM reads `.user.ini` (upload limits). For **nginx**, add the equivalent:
   ```nginx
   location ~ ^/(data|includes|_backup)/ { deny all; }
   location ~ /\.                        { deny all; }
   location ~ \.(sqlite|log|md|sh|ini)$  { deny all; }
   location = /config.local.php          { deny all; }
   location ~* \.(css|js|webp|png|svg|woff2)$ { if ($arg_v) { add_header Cache-Control "public, max-age=31536000, immutable"; } }
   gzip on; gzip_types text/css application/javascript image/svg+xml application/json;
   client_max_body_size 30m;
   ```
8. **Don't upload** `_backup/`, `assets/assetsimgs/` (the original source images) or a local `data/` folder with test accounts.
9. **Check the limits** fit your budget: `AI_DAILY_LIMIT` (per user), `GUESTBOOK_DAILY_AI` (site-wide), `VOICE_DAILY_CHARS` / `VOICE_DAILY_SECONDS` (per user).
10. **Back up** the SQLite file in `DATA_DIR` regularly (it's one file; copy it while the site is quiet, or use `sqlite3 prepsession.sqlite ".backup backup.sqlite"`).

## Security notes

- Passwords: `password_hash` (bcrypt). Login is throttled per email+IP and per email, and checks against a dummy hash for unknown emails so response timing doesn't reveal accounts. Password reset never reveals whether an email is registered (sign-up does, by necessity).
- Remember-me: selector/validator tokens, hashed at rest, rotated on every use, revoked on password change.
- CSRF token on every state-changing request. Every query is scoped to the logged-in user and parameterized.
- Uploads are type-checked with `finfo`, size-limited, processed in memory, and never written to disk.
- ⚠️ **An `OPENAI_API_KEY` was committed in the repo's git history** (`StudySesh/.env`, commit `efe8347`). Revoke that key in your OpenAI dashboard: deleting the file does not remove it from history.

## Credits

Founder & Executive Full-Stack Developer: **Vish Rajesh**
UI Designer & Front-End Developer: **Sean Simpson**
