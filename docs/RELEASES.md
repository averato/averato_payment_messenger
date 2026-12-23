# Trusting the web app's code

A web app is code the server sends each time it is opened. These checks mean
that the server cannot quietly send other code than the published release.

1. **Integrity in the browser.** `index.html` loads its scripts and styles with
   Subresource Integrity (sha384). The browser refuses a changed file. The
   Content-Security-Policy allows scripts only from this site, with no inline
   code and no `eval`.
2. **A list of every file.** Each build writes `/release.json`: the git commit
   and the SHA-256 of every file served (`frontend/release.js`).
3. **Signed and published with the source.** `scripts/release.sh` builds the
   web image for the current commit and signs its `release.json` with
   Averato's release key (Ed25519). It adds `releases/<commit>.json` and
   `.sig` to this repository. The public key is `releases/release-key.pub`.
   The private key stays on the signing machine
   (`~/averato/keys/messenger-release.enc.pem`, mode 0600); move it offline.
4. **Anyone checks the live site.** Run
   `node scripts/verify-release.mjs https://averato.com`. It checks
   that the live `release.json` is the signed one, that every file is served
   with its hash, and that `index.html` carries the right integrity hashes.
5. **Anyone rebuilds it.** The build is reproducible: the same commit,
   lockfile and Node (pinned by version and digest in
   `deploy/Dockerfile.frontend`) give the same bytes.
   ```
   git checkout <commit> && cd frontend && npm ci && APM_RELEASE=<commit> npm run build
   node ../scripts/verify-release.mjs https://averato.com --build dist
   ```

The app shows its version (the commit) under **Me**.

**Protecting the key (do this once, yourself):** `scripts/protect-release-key.sh ~/averato/keys/messenger-release.enc.pem`. It asks for a passphrase twice, writes `messenger-release.enc.pem` and removes the unprotected key. From then on, every release asks for the passphrase, so nobody can sign a release on this machine alone. Better still, keep the `.enc.pem` on a USB stick and plug it in only to sign.

**Every hour** `scripts/watch-live.sh` (cron) checks that the live site is exactly a signed release and works; see its header for alerts.

**Before it signs anything, `scripts/release.sh` runs the frontend suite and refuses to release if it fails.** That
is there because two faults of mine reached live in one day — a deleted `ChainTrouble` component killed every
signed-in AVER tab, and a deleted `rings.sessions` killed the agents' money screen — and in both cases the checks I
ran afterwards (routes, signature, files served) could not have seen them. `test/components.test.js` carries a guard
for each shape: a screen using a component that is not defined, and a screen calling a lib function that is not
exported. **Verifying a release afterwards is not verification: sign out, and the landing page renders perfectly
while every screen behind it is dead.** Render a signed-in screen on the test city with a real profile — signing in
on live would create a real account there.

**Deploying:** `APM_RELEASE_KEY=~/averato/keys/messenger-release.enc.pem scripts/release.sh`. Then commit and push `releases/`, and start the built image. Never deploy a web image that is not signed and published.

**Limits.** These checks prove what the server sent. They do not stop a
server that has been taken over from sending other code to one visitor. The
check is for people (and monitors) who verify regularly. Browsers cannot yet
pin a site's code to a signature by themselves. The service worker caches
the app, so a change shows on the next opening.
