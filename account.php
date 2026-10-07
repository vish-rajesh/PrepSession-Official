<?php
require_once __DIR__ . '/includes/config.php';
require_once __DIR__ . '/includes/gemini.php';
require_login();

$user   = current_user();
$userId = (int) $user['id'];
$prefs  = public_settings(get_user_settings($userId));
$aiOn   = ai_configured();
$aiUsed = ai_usage_today($userId);
$aiLimit = ai_daily_limit((int) $user['id']);
$methods = study_methods();

$page_title = 'Account · PrepSession';
$body_class = 'app';
$active     = 'account';
$extra_css  = ['assets/css/pages.css'];
require __DIR__ . '/includes/header.php';
?>
<div class="container page">
  <div class="page-head">
    <div><span class="eyebrow">Account</span><h1>Settings</h1><p>Your profile, study defaults and data.</p></div>
  </div>

  <div class="account-grid">
    <nav class="account-nav" aria-label="Settings sections">
      <a href="#profile"><ion-icon name="person-outline"></ion-icon> Profile</a>
      <a href="#prefs"><ion-icon name="options-outline"></ion-icon> Study preferences</a>
      <a href="#security"><ion-icon name="lock-closed-outline"></ion-icon> Password</a>
      <a href="#ai"><ion-icon name="sparkles-outline"></ion-icon> AI</a>
      <a href="#data"><ion-icon name="download-outline"></ion-icon> Your data</a>
    </nav>

    <div>
      <!-- Profile -->
      <section class="panel account-section" id="profile">
        <div class="panel-head"><h2><ion-icon name="person-outline"></ion-icon> Profile</h2></div>
        <form class="panel-body stack" id="profileForm" novalidate>
          <div class="grid cols-2">
            <div class="field"><label for="pName">Name</label><input id="pName" name="username" class="input" maxlength="50" value="<?= e($user['username']) ?>" required /></div>
            <div class="field"><label for="pEmail">Email</label><input id="pEmail" name="email" type="email" class="input" value="<?= e($user['email']) ?>" required />
              <?php if (user_is_verified($user)): ?><span class="hint ok-text"><ion-icon name="checkmark-circle" aria-hidden="true"></ion-icon> Verified</span>
              <?php else: ?><span class="hint">Not verified yet. <button type="button" class="link-btn" data-resend-verify>Resend the verification email</button></span><?php endif; ?>
              <span class="hint">If you change your email, we'll send a confirmation link to the new address.</span></div>
          </div>
          <div class="row between"><span class="hint">Member since <?= e(gmdate('F Y', strtotime($user['created_at'] . ' UTC'))) ?></span><button class="ui-btn primary" type="submit">Save profile</button></div>
        </form>
      </section>

      <!-- Preferences -->
      <section class="panel account-section" id="prefs">
        <div class="panel-head"><h2><ion-icon name="options-outline"></ion-icon> Study preferences</h2><span class="save-state" id="prefsState"></span></div>
        <form class="panel-body stack lg" id="prefsForm" novalidate>
          <div class="grid cols-3">
            <div class="field">
              <label for="goal">Daily goal</label>
              <select id="goal" name="daily_goal_min" class="select">
                <?php foreach ([10, 15, 20, 30, 45, 60, 90, 120] as $m): ?><option value="<?= $m ?>" <?= $prefs['daily_goal_min'] === $m ? 'selected' : '' ?>><?= fmt_minutes($m) ?> a day</option><?php endforeach; ?>
              </select>
            </div>
            <div class="field">
              <label for="sessLen">Default session length</label>
              <select id="sessLen" name="session_minutes" class="select">
                <?php foreach ([15, 25, 30, 45, 60, 90, 120] as $m): ?><option value="<?= $m ?>" <?= $prefs['session_minutes'] === $m ? 'selected' : '' ?>><?= fmt_minutes($m) ?></option><?php endforeach; ?>
                <?php if (!in_array($prefs['session_minutes'], [15, 25, 30, 45, 60, 90, 120], true)): ?><option value="<?= $prefs['session_minutes'] ?>" selected><?= fmt_minutes($prefs['session_minutes']) ?></option><?php endif; ?>
              </select>
            </div>
            <div class="field">
              <label for="rhythm">Break rhythm</label>
              <?php $rh = !$prefs['break_min'] ? 'none' : (string) $prefs['focus_block_min']; ?>
              <select id="rhythm" name="rhythm" class="select">
                <?php foreach (['none' => 'No breaks', '12' => '12 min study + 3 min break', '25' => '25 + 5 (Pomodoro)', '50' => '50 + 10'] as $v => $l): ?><option value="<?= $v ?>" <?= $rh === $v ? 'selected' : '' ?>><?= $l ?></option><?php endforeach; ?>
              </select>
              <span class="hint">Planned breaks leave you less tired than "when I feel like it" ones.</span>
            </div>
            <div class="field">
              <label for="newCards">New cards per day</label>
              <select id="newCards" name="new_cards_per_day" class="select">
                <?php foreach ([5, 10, 20, 30, 50, 100] as $n): ?><option value="<?= $n ?>" <?= $prefs['new_cards_per_day'] === $n ? 'selected' : '' ?>><?= $n ?></option><?php endforeach; ?>
              </select>
              <span class="hint">How many brand-new cards Spaced review adds each day.</span>
            </div>
            <div class="field">
              <label for="theme">Appearance</label>
              <select id="theme" name="theme" class="select">
                <?php foreach (['light' => 'Light', 'dark' => 'Dark', 'system' => 'Match my device'] as $v => $l): ?><option value="<?= $v ?>" <?= $prefs['theme'] === $v ? 'selected' : '' ?>><?= $l ?></option><?php endforeach; ?>
              </select>
            </div>
          </div>
          <div class="field retention-field">
            <div class="row between"><label for="retention">Memory target</label><strong id="retentionVal"><?= (int) round($prefs['desired_retention'] * 100) ?>%</strong></div>
            <input id="retention" name="desired_retention" type="range" min="80" max="95" step="1" value="<?= (int) round($prefs['desired_retention'] * 100) ?>" />
            <span class="hint" id="retentionHint"></span>
          </div>
          <div class="field">
            <span class="label">Default methods for Custom sessions</span>
            <span class="hint" style="margin-bottom:6px">The other session types (Learn, Review, Understand deeply, Exam practice) pick methods for you.</span>
            <div class="chips">
              <?php foreach ($methods as $key => [$label, , $ic]): ?>
                <label class="chip"><input type="checkbox" name="methods" value="<?= e($key) ?>" <?= in_array($key, $prefs['methods'], true) ? 'checked' : '' ?> /><ion-icon name="<?= e($ic) ?>"></ion-icon> <?= e($label) ?></label>
              <?php endforeach; ?>
            </div>
          </div>
          <div class="row" style="gap:28px">
            <label class="switch"><input type="checkbox" name="interleave" <?= $prefs['interleave'] ? 'checked' : '' ?> /><span class="track"></span> Alternate methods</label>
            <label class="switch"><input type="checkbox" name="sound" <?= $prefs['sound'] ? 'checked' : '' ?> /><span class="track"></span> Sound cues between tasks</label>
            <label class="switch" title="Rate Guess / Unsure / Sure before seeing if you're right"><input type="checkbox" name="confidence_check" <?= $prefs['confidence_check'] ? 'checked' : '' ?> /><span class="track"></span> Confidence check in quizzes</label>
            <label class="switch" title="Friends see when you're online and which study room you're in, so they can join you"><input type="checkbox" name="show_presence" <?= $prefs['show_presence'] ? 'checked' : '' ?> /><span class="track"></span> Let friends see when I'm online</label>
          </div>
        </form>
      </section>

      <!-- Password -->
      <section class="panel account-section" id="security">
        <div class="panel-head"><h2><ion-icon name="lock-closed-outline"></ion-icon> Change password</h2></div>
        <form class="panel-body stack" id="passwordForm" novalidate>
          <div class="grid cols-3">
            <div class="field"><label for="curPw">Current password</label><input id="curPw" type="password" class="input" autocomplete="current-password" required /></div>
            <div class="field"><label for="newPw">New password</label><input id="newPw" type="password" class="input" autocomplete="new-password" minlength="8" required /></div>
            <div class="field"><label for="newPw2">Confirm new password</label><input id="newPw2" type="password" class="input" autocomplete="new-password" minlength="8" required /></div>
          </div>
          <div class="row between"><span class="hint">Changing your password signs out your other devices.</span><button class="ui-btn primary" type="submit">Update password</button></div>
        </form>
      </section>

      <!-- AI -->
      <section class="panel account-section" id="ai">
        <div class="panel-head"><h2><ion-icon name="sparkles-outline"></ion-icon> AI</h2><span class="badge <?= $aiOn ? 'ok' : 'warn' ?>"><?= $aiOn ? 'Connected' : 'Not set up' ?></span></div>
        <div class="panel-body stack">
          <?php if ($aiOn): ?>
            <div>
              <div class="row between small"><span>Requests today</span><strong><?= $aiUsed ?> / <?= $aiLimit ?></strong></div>
              <div class="bar mt-2"><span style="width:<?= min(100, (int) round($aiUsed / max(1, $aiLimit) * 100)) ?>%"></span></div>
              <p class="hint mt-2">Each deck generation, gap analysis, Feynman review, or explanation counts as one request. Each request frees up again 24 hours after you use it.</p>
            </div>
          <?php elseif (is_dev()): ?>
            <div class="callout warn"><ion-icon name="key-outline"></ion-icon><div>Copy <code>config.local.example.php</code> to <code>config.local.php</code> and paste your Gemini API key (free from <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener">Google AI Studio</a>).</div></div>
          <?php else: ?>
            <p class="soft">AI features are currently unavailable.</p>
          <?php endif; ?>
          <p class="hint">Your notes are sent to Google's Gemini API only when you use an AI feature. On Google's free API tier, submitted content may be used to improve Google's products; the paid tier excludes it. See Google's Gemini API terms. PrepSession never shares your decks.</p>
        </div>
      </section>

      <!-- Data -->
      <section class="panel account-section" id="data">
        <div class="panel-head"><h2><ion-icon name="download-outline"></ion-icon> Your data</h2></div>
        <div class="panel-body row between">
          <div><strong>Export everything</strong><p class="soft small">All decks, cards, mind maps, notes and session history as one JSON file.</p></div>
          <a class="ui-btn" href="api/decks.php?action=export_all"><ion-icon name="cloud-download-outline"></ion-icon> Download export</a>
        </div>
      </section>

      <section class="panel account-section danger-zone">
        <div class="panel-head"><h2 style="color:var(--bad)"><ion-icon name="warning-outline" style="color:var(--bad)"></ion-icon> Delete account</h2></div>
        <div class="panel-body row between">
          <p class="soft small">Permanently deletes your account, decks, cards and history. This can't be undone.</p>
          <button class="ui-btn danger" type="button" id="deleteBtn">Delete my account</button>
        </div>
      </section>
    </div>
  </div>
</div>

<script>
  (function () {
    const { api, toast, modal, el, debounce, $ } = window.PS;

    $("#profileForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api.post("api/auth.php", { action: "profile", username: fd.get("username"), email: fd.get("email") });
        if (res.verify_sent) { toast("Saved. Check your new inbox for a confirmation link.", "success"); setTimeout(() => location.reload(), 1200); }
        else toast("Profile saved.", "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });

    const prefsForm = $("#prefsForm");
    const state = $("#prefsState");
    const savePrefs = debounce(async () => {
      const fd = new FormData(prefsForm);
      const rhythm = { none: [25, 0], 12: [12, 3], 25: [25, 5], 50: [50, 10] }[fd.get("rhythm")] || [25, 5];
      const payload = {
        daily_goal_min: fd.get("daily_goal_min"), session_minutes: fd.get("session_minutes"),
        focus_block_min: rhythm[0], break_min: rhythm[1],
        new_cards_per_day: fd.get("new_cards_per_day"), theme: fd.get("theme"), methods: fd.getAll("methods"),
        interleave: !!fd.get("interleave"), sound: !!fd.get("sound"), confidence_check: !!fd.get("confidence_check"), show_presence: !!fd.get("show_presence"),
        desired_retention: Number(fd.get("desired_retention")) / 100,
      };
      state.textContent = "Saving…";
      state.className = "save-state saving";
      try {
        await api.post("api/settings.php", payload);
        state.textContent = "Saved";
        state.className = "save-state saved";
        document.documentElement.dataset.theme = payload.theme;
        window.PREP.settings = { ...(window.PREP.settings || {}), ...payload };
      } catch (err) {
        state.textContent = "Not saved";
        state.className = "save-state error";
        toast(err.message, "error");
      }
    }, 400);
    prefsForm.addEventListener("change", savePrefs);

    // Memory target: show the honest trade-off (higher retention costs more reviews).
    const ret = $("#retention");
    const retHint = () => {
      const r = Number(ret.value) / 100;
      $("#retentionVal").textContent = Math.round(r * 100) + "%";
      // Relative review load ∝ interval shrink: interval scales with (r^(1/decay) - 1).
      const decay = -0.1542, f = (x) => Math.pow(x, 1 / decay) - 1;
      const load = f(0.9) / f(r);
      $("#retentionHint").textContent = r === 0.9
        ? "The default: you'll remember about 9 in 10 cards when they come back."
        : `Cards come back when recall drops to ${Math.round(r * 100)}%: about ${Math.round(load * 100)}% of the reviews of the 90% default.`;
    };
    ret.addEventListener("input", retHint);
    retHint();

    $("#passwordForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const cur = $("#curPw").value, nw = $("#newPw").value, nw2 = $("#newPw2").value;
      if (nw.length < 8) return toast("Use at least 8 characters for your new password.", "warn");
      if (nw !== nw2) return toast("The new passwords don't match.", "warn");
      try {
        await api.post("api/auth.php", { action: "password", current: cur, new: nw });
        e.target.reset();
        toast("Password updated.", "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });

    $("#deleteBtn").addEventListener("click", () => {
      const pw = el("input", { type: "password", class: "input", placeholder: "Your password", autocomplete: "current-password" });
      modal({
        title: "Delete your account?", size: "sm",
        body: el("div", { class: "stack" }, el("p", null, "This permanently deletes all your decks, cards, and study history. Consider downloading an export first."), pw),
        actions: [
          { label: "Cancel" },
          { label: "Delete forever", variant: "danger", onClick: async () => {
            try {
              await api.post("api/auth.php", { action: "delete", password: pw.value });
              location.href = "home.php";
            } catch (err) {
              toast(err.message, "error");
              return false;
            }
          } },
        ],
      });
    });
  })();
</script>
<?php
$hide_footer = true;
require __DIR__ . '/includes/footer.php';
