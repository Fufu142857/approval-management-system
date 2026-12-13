#!/bin/sh
set -eu
case "$POSTGRES_PASSWORD:$ADMIN_INITIAL_PASSWORD" in
  replace-with-*|*:replace-with-*) echo 'Replace the two example passwords before startup.' >&2; exit 1 ;;
esac
# Compose supplies the raw database credentials, never the host's loopback URL.
DATABASE_URL=$(node -e '
  const { POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB } = process.env;
  const url = new URL("postgresql://db:5432/");
  url.username = encodeURIComponent(POSTGRES_USER);
  url.password = encodeURIComponent(POSTGRES_PASSWORD);
  url.pathname = "/" + encodeURIComponent(POSTGRES_DB);
  process.stdout.write(url.href);
')
export DATABASE_URL
unset POSTGRES_PASSWORD
node bootstrap/scripts/database.js migrate
node bootstrap/scripts/database.js seed
unset ADMIN_INITIAL_PASSWORD
exec node node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port 3000
