#!/bin/sh
# Protect the release signing key with a passphrase you choose, then remove
# the unprotected copy. Run it yourself, in a terminal (it asks twice):
#   scripts/protect-release-key.sh ~/averato/keys/messenger-release.pem
# Afterwards: APM_RELEASE_KEY=~/averato/keys/messenger-release.enc.pem
# scripts/release.sh asks for the passphrase at each release. Better still,
# keep the .enc.pem on a USB stick and plug it in only to sign.
set -eu
in=${1:?the key file}
out=${in%.pem}.enc.pem
[ ! -e "$out" ] || { echo "$out exists" >&2; exit 1; }
openssl pkey -in "$in" -aes-256-cbc -out "$out"
chmod 600 "$out"
# The protected key must be the same key, and open with the passphrase.
openssl pkey -in "$out" -pubout | cmp -s - "$(dirname "$0")/../releases/release-key.pub" || { echo "not the published release key" >&2; rm -f "$out"; exit 1; }
shred -u "$in" 2>/dev/null || rm -f "$in"
echo "protected: $out (the unprotected key is removed)"
