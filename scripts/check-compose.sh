#!/bin/sh
# Fresh project and secrets. Never use the caller's Compose project or volumes.
set -eu
name="approval-check-$(openssl rand -hex 8)"
export POSTGRES_USER=approval POSTGRES_DB=approval SESSION_COOKIE_SECURE=false
POSTGRES_PASSWORD=$(openssl rand -hex 24)
ADMIN_INITIAL_PASSWORD=$(openssl rand -hex 20)
export POSTGRES_PASSWORD ADMIN_INITIAL_PASSWORD
export WEB_PORT=${CHECK_PORT:-33781}
export APP_ORIGIN="http://localhost:$WEB_PORT"
envfile=$(mktemp)
stack() {
  docker compose --env-file "$envfile" -f compose.yaml -p "$name" "$@"
}
cleanup() {
  stack down -v
  rm -f "$envfile"
}
trap cleanup EXIT
stack config --quiet
stack up -d --build --wait --wait-timeout 180
curl -fsS "http://127.0.0.1:$WEB_PORT/login" -o /dev/null
saved=$(stack exec -T web node --input-type=module - < scripts/check-container.mjs)
test -n "$saved"
stack down
stack up -d --wait --wait-timeout 180
stack exec -T web node --input-type=module - "$saved" < scripts/check-container.mjs
