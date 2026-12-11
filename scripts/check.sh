#!/usr/bin/env bash
# Runs the checks CI runs, so a PR does not fail or carry warnings there.
# Run it from anywhere before opening a pull request:  scripts/check.sh
#
# The PostgreSQL integration tests are skipped unless a server is given:
#   PURESQL_TEST_PORT=5432 PURESQL_TEST_PASSWORD=1234 scripts/check.sh
# (PURESQL_TEST_HOST and PURESQL_TEST_USER default to 127.0.0.1 and postgres.)
set -euo pipefail

cd "$(dirname "$0")/.."

step() { printf '\n==> %s\n' "$1"; }

# main.go embeds frontend/dist, which is not committed. CI uses the same stub.
if [ ! -e frontend/dist ]; then
  mkdir -p frontend/dist
  touch frontend/dist/placeholder
fi

step "gofmt"
unformatted="$(gofmt -l .)"
if [ -n "$unformatted" ]; then
  echo "Not formatted (run gofmt -w):"
  echo "$unformatted"
  exit 1
fi

step "go mod tidy -diff"
go mod tidy -diff

step "go vet"
go vet ./...

step "go test -race"
if [ -z "${PURESQL_TEST_PORT:-}" ]; then
  echo "PURESQL_TEST_PORT is not set: the PostgreSQL tests will be skipped."
fi
go test -race -count=1 ./...

step "frontend: lint (no warnings allowed)"
(cd frontend && npm run lint)

step "frontend: format check"
(cd frontend && npm run format:check)

step "frontend: unit tests"
(cd frontend && npm test)

step "frontend: type-check and build"
(cd frontend && npm run build)

# The marketing site in site/ is a small Vite project; check-site reads what the build produced.
step "website: build"
if [ ! -d site/node_modules ]; then
  (cd site && npm ci)
fi
(cd site && npm run build)

step "website: check-site"
node scripts/check-site.mjs site/dist

printf '\nAll checks passed.\n'
