# A2A reference agent and caller

An **independent** implementation of agent-to-agent under the Averato agent network formats (`AGENT_NETWORK_FORMATS_v0.2.md`
§4): plain Node, A2A 1.0 JSON-RPC (`SendMessage`, `GetTask`) over HTTP, using only the Messenger's own verifier
(`src/lib/membership.js`).

**The caller** (`createCaller`):
- certifies a short-lived Ed25519 **session key** once per target, with its hybrid key
  (`fvllmp-a2a-session-key`);
- signs each request with that session key (`fvllmp-a2a-request`, in `metadata.fvllmp.request`);
- sends its bundle on the first request, and only `bundle_sha256` after that.

**The target** (`createAgent`) checks everything itself:
- the caller's bundle (Charter, an accepted attestation, an operator feed fresh enough for a privileged request);
- `a2a:call` in the caller's grant;
- the session key (by the caller, for this target, at most 1 hour);
- the request: the method, `body_sha256`, the nonce (no replay), the expiry;
- the delegation depth (its own limit and the caller's grant);
- a cycle back to a task it started (the chain's origin travels in `parent`).

**It answers** with a signed **receipt** (`fvllmp-a2a-receipt`), naming the request's and the result's hashes.

**`audit()`** checks the evidence alone, as anyone could later: the session key, the request, the receipt.

**`body_sha256`** is the SHA-256 of the JCS form of the JSON-RPC `params`, with `metadata.fvllmp` removed.

**Tests:** `../../test/a2a.test.js`, covering AT-07, AT-08, AT-15, AT-16, AT-19, replay, a changed body and too deep.
AT-09 (eagent compatibility) is run by the eagent team against this agent.

## A2A 1.0 shapes, and the AT-09 vectors

- **Shapes:** text parts `{text, mediaType}`, `ROLE_USER` / `ROLE_AGENT`, `TASK_STATE_*`, and the `A2A-Version: 1.0`
  header, which the target requires. 0.3 text parts are still read. The receipt's state stays `completed`.
- **`make-vectors.mjs`:** writes `test/vectors/a2a-at09-v1.json`, a caller's requests exactly as sent, checked by our
  own target at the vectors' time. `test/a2a-vectors.test.js` keeps them valid.

