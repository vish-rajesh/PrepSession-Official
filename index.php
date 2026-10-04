<?php
// Root entry point: logged-in users land on their dashboard, visitors on the home page.
require_once __DIR__ . '/includes/config.php';
redirect(is_logged_in() ? 'dashboard.php' : 'home.php');
