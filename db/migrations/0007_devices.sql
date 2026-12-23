-- Several devices per account (a phone and a laptop): each has its own token,
-- PIN guard and pepper (its own vault), and can be removed from another one
-- (a lost phone). Up to 5 per account.
CREATE TABLE devices (
    device_id     UUID PRIMARY KEY,
    account_id    UUID NOT NULL REFERENCES accounts ON DELETE CASCADE,
    token_hash    BYTEA NOT NULL UNIQUE,
    label         TEXT,
    pin_salt      BYTEA NOT NULL,
    pin_hash      BYTEA NOT NULL,
    pin_iter      INTEGER NOT NULL,
    pepper        BYTEA NOT NULL,
    pin_failed    INTEGER NOT NULL DEFAULT 0,
    locked_until  TIMESTAMPTZ,
    added_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    seen_at       TIMESTAMPTZ
);
CREATE INDEX devices_account ON devices (account_id);
INSERT INTO devices (device_id, account_id, token_hash, pin_salt, pin_hash, pin_iter, pepper, pin_failed, locked_until, added_at, seen_at)
    SELECT gen_random_uuid(), account_id, device_token_hash, pin_salt, pin_hash, pin_iter, pepper, pin_failed, locked_until, created_at, seen_at
    FROM accounts WHERE device_token_hash IS NOT NULL AND pin_hash IS NOT NULL;
ALTER TABLE accounts DROP COLUMN device_token_hash, DROP COLUMN pin_salt, DROP COLUMN pin_hash, DROP COLUMN pin_iter,
    DROP COLUMN pepper, DROP COLUMN pin_failed, DROP COLUMN locked_until, DROP COLUMN seen_at;
