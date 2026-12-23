#!/bin/sh
# Build the web image for the current commit, sign its release.json and add
# it to releases/ (commit and push that before or with deploying the image).
#   APM_RELEASE_KEY=~/averato/keys/messenger-release.enc.pem scripts/release.sh [compose args]
set -eu
cd "$(dirname "$0")/.."
[ -z "$(git status --porcelain -- frontend deploy/Dockerfile.frontend deploy/nginx.conf)" ] || { echo "uncommitted changes in the web app: commit first" >&2; exit 1; }
APM_RELEASE=$(git rev-parse HEAD); export APM_RELEASE

# The suite runs BEFORE a release, not after it. Two faults of mine reached live
# in one day because I checked routes, signatures and files afterwards and never
# rendered a screen: a deleted ChainTrouble killed every signed-in AVER tab, and
# a deleted rings.sessions killed the agents' money screen. The unit suite now
# carries guards for both shapes (a screen using a component that is not
# defined, and a screen calling a lib function that is not exported), and
# neither a build nor a signature can see them. It takes seconds; a broken
# release takes a day.
echo "running the tests before signing anything..."
( cd frontend && npm test >/tmp/apm-release-tests.log 2>&1 ) || {
  echo "THE TESTS FAIL — not releasing. The last lines:" >&2
  tail -25 /tmp/apm-release-tests.log >&2
  echo "(the whole log is in /tmp/apm-release-tests.log)" >&2
  exit 1
}
grep -E '^# (tests|pass|fail)' /tmp/apm-release-tests.log | sed 's/^/  /'

# A passphrase-protected key: asked for now (not echoed, not stored).
if grep -q ENCRYPTED "${APM_RELEASE_KEY:?set APM_RELEASE_KEY}" && [ -z "${APM_RELEASE_KEY_PASS:-}" ]; then
  if ! (: > /dev/tty) 2>/dev/null; then
    echo "The release key's passphrase is asked on a terminal, and there is none here." >&2
    echo "Run this in a real terminal on this machine (for example over ssh); never put the passphrase on the command line." >&2
    exit 1
  fi
  printf 'Release key passphrase: ' > /dev/tty; stty -echo < /dev/tty; read -r APM_RELEASE_KEY_PASS < /dev/tty; stty echo < /dev/tty; echo > /dev/tty
  export APM_RELEASE_KEY_PASS
fi
docker compose -p averato-messenger -f deploy/compose.yml --env-file deploy/.env build "$@" messenger-web
tmp=$(mktemp -d)
docker run --rm --entrypoint cat averato-messenger-messenger-web /usr/share/nginx/html/release.json > "$tmp/release.json"
node scripts/sign-release.mjs "$tmp/release.json"
rm -r "$tmp"
