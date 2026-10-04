#!/bin/sh
# Run PrepSession locally:  ./serve.sh   then open http://127.0.0.1:8000
# (127.0.0.1 rather than localhost: Spotify only accepts loopback IP redirect URIs)
#
# - Several workers, so a long AI generation doesn't block other requests
#   (PHP's built-in server is single-threaded by default).
# - Upload limits raised so PDFs / slide decks up to 20 MB work.
# - router.php blocks the database, includes and secrets from being served.
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-8000}"
HOST="${HOST:-127.0.0.1}"
echo "PrepSession running at http://$HOST:$PORT  (Ctrl+C to stop)"
PHP_CLI_SERVER_WORKERS="${WORKERS:-4}" exec php \
  -d upload_max_filesize=25M \
  -d post_max_size=30M \
  -d memory_limit=256M \
  -d max_execution_time=200 \
  -S "$HOST:$PORT" router.php
