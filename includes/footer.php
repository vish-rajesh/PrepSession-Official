<?php
/**
 * Shared site footer + global scripts.
 *
 * Set before including:
 *   $hide_footer   bool      skip the social footer (default false; app pages hide it)
 *   $page_scripts  string[]  extra <script src> files for this page
 */
$bare         = $bare ?? false;
$hide_footer  = ($hide_footer ?? false) || $bare;
$page_scripts = $page_scripts ?? [];
$asset_v      = $asset_v ?? '1';
?>
    </main>
    <?php if (!$hide_footer): ?>
    <footer class="statusbar" aria-label="Site footer">
      <span class="sb-cell"><img src="assets/img/brand/icon-32.png" alt="" width="18" height="18" /> PrepSession</span>
      <span class="sb-cell grow">Ready. Study smart, sleep well.</span>
      <span class="sb-cell"><a href="https://www.instagram.com" target="_blank" rel="noopener" aria-label="Instagram"><ion-icon name="logo-instagram" aria-hidden="true"></ion-icon></a></span>
      <span class="sb-cell"><a href="https://www.facebook.com" target="_blank" rel="noopener" aria-label="Facebook"><ion-icon name="logo-facebook" aria-hidden="true"></ion-icon></a></span>
      <span class="sb-cell"><a href="https://x.com" target="_blank" rel="noopener" aria-label="X">X</a></span>
      <span class="sb-cell sb-clock" data-clock aria-hidden="true">--:--</span>
    </footer>
    <script>
      // Taskbar clock, like the Win98 tray.
      (function () {
        var c = document.querySelector("[data-clock]");
        if (!c) return;
        var tick = function () { c.textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); };
        tick(); setInterval(tick, 15000);
      })();
    </script>
    <?php endif; ?>

    <div class="toast-stack" aria-live="polite" aria-atomic="false"></div>

    <script type="module" src="assets/vendor/ionicons-7.1.0/ionicons.esm.js"></script>
    <script nomodule src="assets/vendor/ionicons-7.1.0/ionicons.js"></script>
    <?php if (!$bare): ?>
    <script src="auth.js?v=<?= e($asset_v) ?>"></script>
    <?php endif; ?>
    <script src="assets/js/dock.js?v=<?= e($asset_v) ?>"></script>
    <?php if (!$bare && current_user()): ?>
    <script src="assets/js/social.js?v=<?= e($asset_v) ?>"></script>
    <?php endif; ?>
    <?php foreach ($page_scripts as $script): ?>
    <script src="<?= e($script) ?>?v=<?= e($asset_v) ?>"></script>
    <?php endforeach; ?>
  </body>
</html>
