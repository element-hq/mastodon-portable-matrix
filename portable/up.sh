#!/bin/sh
# Start the rig: https://a.masto.localhost and https://b.masto.localhost
# (Caddy's own CA), or http://localhost:3080 and :3081 for API clients.
set -e
cd "$(dirname "$0")"
mkdir -p ../public/matrix-sdk
docker compose up -d db caddy a-redis b-redis
# The servers trust Caddy's CA, which it makes when it first starts.
until docker compose exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > ca.crt 2>/dev/null; do sleep 1; done
for x in a b; do
  docker compose run --rm -T "$x-web" sh -c 'bin/rails db:prepare' >/dev/null
done
docker compose up -d
for port in 3080 3081; do
  until curl -sf "localhost:$port/health" >/dev/null; do sleep 2; done
done
echo up
