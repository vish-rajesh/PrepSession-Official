#!/usr/bin/env bash
# PrepSession: one-time setup for a fresh Ubuntu server (Azure, Oracle Cloud,
# or any VPS).
#
#   1. Copy this file to the server:   scp -i <key> deploy/server-setup.sh <user>@<server-ip>:
#   2. Run it there:                   sudo bash server-setup.sh
#
# It installs nginx + PHP, downloads the app from GitHub (with a read-only
# deploy key), asks for your API keys (typed on the server, never stored in
# git), gets a free HTTPS certificate, and sets up daily database backups.
# Safe to run again: it skips or updates what's already done.
# Walkthroughs: deploy/AZURE.md, deploy/ORACLE.md

set -euo pipefail

APP_DIR=/var/www/prepsession
DATA_DIR=/var/lib/prepsession
BACKUP_DIR=/var/backups/prepsession
DEFAULT_REPO=git@github.com:Vish123ABC/PrepSession-Official.git

say()  { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m!!  %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31mxx  %s\033[0m\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Run with sudo:  sudo bash $0"
APP_USER=${SUDO_USER:-ubuntu}
id "$APP_USER" >/dev/null 2>&1 || die "User $APP_USER doesn't exist."
APP_HOME=$(getent passwd "$APP_USER" | cut -d: -f6)
. /etc/os-release
[[ ${ID:-} == ubuntu ]] || warn "This script is written for Ubuntu (found: ${PRETTY_NAME:-unknown}). Continuing anyway."

# ---------------------------------------------------------------- questions
say "A few questions first (keys are typed hidden and only saved on this server)"
read -rp "Domain name for the site (e.g. prepsession.eastus.cloudapp.azure.com): " DOMAIN
DOMAIN=${DOMAIN,,}; DOMAIN=${DOMAIN#http://}; DOMAIN=${DOMAIN#https://}; DOMAIN=${DOMAIN%%/*}
[[ $DOMAIN =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || die "That doesn't look like a domain name."
read -rp "Your email (HTTPS certificate notices + guestbook admin): " ADMIN_EMAIL
[[ $ADMIN_EMAIL == *@*.* ]] || die "That doesn't look like an email address."
read -rp "GitHub repo SSH address [$DEFAULT_REPO]: " REPO
REPO=${REPO:-$DEFAULT_REPO}

KEEP_CONFIG=n
if [[ -f $APP_DIR/config.local.php ]]; then
  read -rp "Keys are already saved on this server. Keep them? [Y/n]: " k
  [[ ${k,,} == n* ]] || KEEP_CONFIG=y
fi
if [[ $KEEP_CONFIG == n ]]; then
  read -rsp "Gemini API key (required for AI): " GEMINI_KEY; echo
  [[ -n $GEMINI_KEY ]] || warn "No Gemini key: AI features will be off until you add one."
  read -rsp "ElevenLabs API key (optional, Enter to skip): " ELEVEN_KEY; echo
  read -rsp "Resend API key (for sign-up/reset emails; Enter to skip): " RESEND_KEY; echo
  MAIL_FROM=onboarding@resend.dev
  if [[ -n $RESEND_KEY ]]; then
    read -rp "Send emails from [onboarding@resend.dev] (use an address on your verified Resend domain): " m
    MAIL_FROM=${m:-$MAIL_FROM}
  fi
  read -rp "Spotify client ID (optional, Enter to skip): " SPOTIFY_ID
fi

# ---------------------------------------------------------------- packages
say "Installing nginx, PHP and tools (a few minutes)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -yq nginx git sqlite3 curl certbot python3-certbot-nginx unattended-upgrades \
  php-fpm php-cli php-sqlite3 php-mbstring php-curl php-zip php-xml >/dev/null
PHPV=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')
FPM_SERVICE="php${PHPV}-fpm"
FPM_SOCK="/run/php/php${PHPV}-fpm.sock"
php -r 'exit(PHP_VERSION_ID >= 80100 ? 0 : 1);' || die "PHP $PHPV is too old (need 8.1+). Use Ubuntu 22.04 or 24.04."
echo "PHP $PHPV"
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true

# Small (1 GB) servers need swap for installs and big uploads.
if [[ $(awk '/MemTotal/ {print $2}' /proc/meminfo) -lt 2000000 && ! -f /swapfile ]]; then
  say "Adding 2 GB of swap (small server)"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# ---------------------------------------------------------------- firewall
# Oracle's Ubuntu images ship iptables rules that reject everything except SSH;
# Azure's don't (its ports are opened in the portal). Only touch what's there.
if command -v iptables >/dev/null && iptables -L INPUT -n | grep -q REJECT; then
  say "Opening ports 80 and 443 in the server firewall"
  for port in 80 443; do
    if ! iptables -C INPUT -p tcp -m state --state NEW --dport "$port" -j ACCEPT 2>/dev/null; then
      pos=$(iptables -L INPUT --line-numbers -n | awk '$2 == "REJECT" {print $1; exit}')
      iptables -I INPUT "$pos" -p tcp -m state --state NEW --dport "$port" -j ACCEPT
    fi
  done
  if command -v netfilter-persistent >/dev/null; then netfilter-persistent save >/dev/null 2>&1 || true
  else apt-get install -yq iptables-persistent >/dev/null && netfilter-persistent save >/dev/null 2>&1 || true; fi
fi
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  say "Opening ports 80 and 443 in ufw"
  ufw allow 'Nginx Full' >/dev/null
fi

# ---------------------------------------------------------------- code
KEY=$APP_HOME/.ssh/prepsession_deploy
if [[ $REPO == git@github.com:* ]]; then
  if [[ ! -f $KEY ]]; then
    sudo -H -u "$APP_USER" mkdir -p "$APP_HOME/.ssh"
    sudo -H -u "$APP_USER" ssh-keygen -q -t ed25519 -N '' -C "prepsession-server" -f "$KEY"
  fi
  sudo -H -u "$APP_USER" touch "$APP_HOME/.ssh/known_hosts"
  sudo -H -u "$APP_USER" sh -c "ssh-keygen -F github.com >/dev/null || ssh-keyscan -t ed25519 github.com >> '$APP_HOME/.ssh/known_hosts' 2>/dev/null"
  if ! sudo -H -u "$APP_USER" GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes" git ls-remote "$REPO" >/dev/null 2>&1; then
    say "Give this server read-only access to the GitHub repo"
    echo "  1. Open: https://github.com/${REPO#git@github.com:}" | sed 's/\.git$//'
    echo "     → Settings → Deploy keys → Add deploy key"
    echo "  2. Title: oracle-server   (leave \"Allow write access\" unticked)"
    echo "  3. Paste this key:"
    echo
    cat "$KEY.pub"
    echo
    until sudo -H -u "$APP_USER" GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes" git ls-remote "$REPO" >/dev/null 2>&1; do
      read -rp "Press Enter once the key is added... "
    done
  fi
  GIT_SSH="ssh -i $KEY -o IdentitiesOnly=yes"
else
  GIT_SSH="ssh"
fi

say "Downloading the app"
mkdir -p "$APP_DIR"; chown "$APP_USER":www-data "$APP_DIR"
if [[ -d $APP_DIR/.git ]]; then
  sudo -H -u "$APP_USER" GIT_SSH_COMMAND="$GIT_SSH" git -C "$APP_DIR" pull --ff-only
else
  sudo -H -u "$APP_USER" GIT_SSH_COMMAND="$GIT_SSH" git clone -q "$REPO" "$APP_DIR"
fi
sudo -H -u "$APP_USER" git -C "$APP_DIR" config core.sshCommand "$GIT_SSH"

# ---------------------------------------------------------------- data + config
mkdir -p "$DATA_DIR"; chown www-data:www-data "$DATA_DIR"; chmod 750 "$DATA_DIR"

if [[ $KEEP_CONFIG == n ]]; then
  say "Saving settings to $APP_DIR/config.local.php"
  PS_DOMAIN=$DOMAIN PS_ADMIN=$ADMIN_EMAIL PS_DATA=$DATA_DIR PS_GEMINI=$GEMINI_KEY PS_ELEVEN=$ELEVEN_KEY \
  PS_RESEND=$RESEND_KEY PS_FROM=$MAIL_FROM PS_SPOTIFY=$SPOTIFY_ID \
  php -r '
    $c = [
      "APP_ENV" => "production",
      "APP_URL" => "https://" . getenv("PS_DOMAIN"),
      "DATA_DIR" => getenv("PS_DATA"),
      "ADMIN_EMAILS" => getenv("PS_ADMIN"),
      "GEMINI_API_KEY" => getenv("PS_GEMINI"),
      "ELEVENLABS_API_KEY" => getenv("PS_ELEVEN"),
      "MAIL_FROM" => getenv("PS_FROM"),
      "MAIL_FROM_NAME" => "PrepSession",
    ];
    if (getenv("PS_RESEND") !== "") $c += ["SMTP_HOST" => "smtp.resend.com", "SMTP_PORT" => 465, "SMTP_SECURE" => "ssl", "SMTP_USER" => "resend", "SMTP_PASS" => getenv("PS_RESEND")];
    if (getenv("PS_SPOTIFY") !== "") $c["SPOTIFY_CLIENT_ID"] = getenv("PS_SPOTIFY");
    $c = array_filter($c, fn($v) => $v !== "");
    file_put_contents($argv[1], "<?php\n// Server settings written by deploy/server-setup.sh. Not in git.\nreturn " . var_export($c, true) . ";\n");
  ' "$APP_DIR/config.local.php"
  [[ -n $RESEND_KEY ]] || warn "No Resend key: new users can't get verification emails until you add SMTP settings."
  unset GEMINI_KEY ELEVEN_KEY RESEND_KEY
fi
chown "$APP_USER":www-data "$APP_DIR/config.local.php"; chmod 640 "$APP_DIR/config.local.php"

cat > "/etc/php/$PHPV/fpm/conf.d/99-prepsession.ini" <<'INI'
expose_php = Off
upload_max_filesize = 25M
post_max_size = 30M
memory_limit = 256M
max_execution_time = 200
INI

# ---------------------------------------------------------------- nginx
say "Configuring nginx"
cat > /etc/nginx/sites-available/prepsession <<NGINX
# Versioned assets (?v=...) and versioned vendor folders are cached for a year.
map "\$arg_v|\$uri" \$ps_cache {
    default                          "public, max-age=0, must-revalidate";
    "~^[^|]+\\|"                      "public, max-age=31536000, immutable";
    "~^\\|/assets/vendor/[^/]*[0-9]"  "public, max-age=31536000, immutable";
}

server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    root $APP_DIR;
    index index.php;
    charset utf-8;
    server_tokens off;
    client_max_body_size 30m;

    gzip on;
    gzip_vary on;
    gzip_comp_level 5;
    gzip_min_length 1024;
    gzip_types text/css application/javascript application/json image/svg+xml text/plain application/manifest+json;

    # Private files: database, PHP includes, backups, deploy scripts, local config.
    location ^~ /.well-known/acme-challenge/ { allow all; }
    location ~ /\\.                                                   { return 404; }
    location ~ ^/(data|includes|_backup|deploy|assets/assetsimgs)(/|\$) { return 404; }
    location ~ \\.(sqlite|sqlite-wal|sqlite-shm|sqlite-journal|log|md|sh|ini)\$ { return 404; }
    location ~ ^/(config\\.local(\\.example)?\\.php|router\\.php|serve\\.sh)\$ { return 404; }

    location = /manifest.webmanifest {
        types { }
        default_type application/manifest+json;
        add_header Cache-Control \$ps_cache always;
        add_header X-Content-Type-Options nosniff always;
    }
    location ~* \\.(css|js|png|jpe?g|webp|gif|svg|ico|woff2|mp3)\$ {
        try_files \$uri =404;
        add_header Cache-Control \$ps_cache always;
        add_header X-Content-Type-Options nosniff always;
    }

    location / {
        try_files \$uri \$uri/ =404;
    }
    error_page 404 /404.php;

    location ~ \\.php\$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:$FPM_SOCK;
        fastcgi_read_timeout 240s;   # AI generation can take a while
    }
}
NGINX
ln -sf /etc/nginx/sites-available/prepsession /etc/nginx/sites-enabled/prepsession
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable --now "$FPM_SERVICE" nginx >/dev/null 2>&1
systemctl restart "$FPM_SERVICE"
systemctl reload nginx

# ---------------------------------------------------------------- HTTPS
say "Getting a free HTTPS certificate (Let's Encrypt)"
PUBLIC_IP=$(curl -s4 --max-time 5 https://api.ipify.org || true)
DNS_IP=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1 {print $1}' || true)
if [[ -n $PUBLIC_IP && $DNS_IP != "$PUBLIC_IP" ]]; then
  warn "$DOMAIN points to '${DNS_IP:-nothing}', but this server is $PUBLIC_IP."
  warn "Point the domain's A record at $PUBLIC_IP, wait a few minutes, then run:"
  warn "  sudo certbot --nginx -d $DOMAIN --redirect -m $ADMIN_EMAIL --agree-tos"
  HTTPS_OK=n
elif certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$ADMIN_EMAIL" --redirect; then
  HTTPS_OK=y
else
  warn "Certificate failed. Check that ports 80/443 are open in the cloud firewall (Azure: Networking tab; Oracle: security list), then run:"
  warn "  sudo certbot --nginx -d $DOMAIN --redirect -m $ADMIN_EMAIL --agree-tos"
  HTTPS_OK=n
fi

# ---------------------------------------------------------------- backups + updates
say "Daily database backups (kept 14 days in $BACKUP_DIR)"
mkdir -p "$BACKUP_DIR"; chown root:"$APP_USER" "$BACKUP_DIR"; chmod 750 "$BACKUP_DIR"  # you can scp them down
cat > /etc/cron.daily/prepsession-backup <<SH
#!/bin/sh
set -e
[ -f $DATA_DIR/prepsession.sqlite ] || exit 0
sqlite3 $DATA_DIR/prepsession.sqlite ".backup '$BACKUP_DIR/prepsession-\$(date +%F).sqlite'"
find $BACKUP_DIR -name 'prepsession-*.sqlite' -mtime +14 -delete
SH
chmod 755 /etc/cron.daily/prepsession-backup

cat > /usr/local/bin/prepsession-update <<SH
#!/bin/sh
# Pull the latest code from GitHub and reload PHP.  Usage: sudo prepsession-update
set -e
sudo -H -u $APP_USER git -C $APP_DIR pull --ff-only
systemctl reload $FPM_SERVICE
echo "PrepSession updated to: \$(sudo -H -u $APP_USER git -C $APP_DIR log -1 --format='%h %s')"
SH
chmod 755 /usr/local/bin/prepsession-update

# ---------------------------------------------------------------- check
say "Checking the site"
SCHEME=http; [[ ${HTTPS_OK:-n} == y ]] && SCHEME=https
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$SCHEME://$DOMAIN/home.php" || true)
blocked=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$SCHEME://$DOMAIN/config.local.php" || true)
echo "  home page: HTTP $code (want 200) | config file: HTTP $blocked (want 404)"
[[ -f $DATA_DIR/prepsession.sqlite ]] && echo "  database: created in $DATA_DIR"

say "Done"
echo "  Site:     $SCHEME://$DOMAIN"
echo "  Update:   sudo prepsession-update        (after you push to GitHub)"
echo "  Settings: sudo nano $APP_DIR/config.local.php   then  sudo systemctl reload $FPM_SERVICE"
echo "  Logs:     sudo tail -f /var/log/nginx/error.log"
[[ ${HTTPS_OK:-n} == y ]] || warn "HTTPS isn't set up yet; see the warning above."
