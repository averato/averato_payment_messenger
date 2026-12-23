-- 0003: notifications when the app is closed (Web Push, RFC 8030/8291/8292).
-- The server's VAPID key (P-256) identifies it to the push services; each
-- phone's subscription (push_subscriptions, from 0001) gets notifications
-- encrypted for that browser alone.
BEGIN;
CREATE TABLE server_keys (
    name        TEXT PRIMARY KEY,
    public_key  BYTEA NOT NULL,
    private_key BYTEA NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMIT;
