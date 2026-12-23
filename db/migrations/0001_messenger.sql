-- 0001: the messenger (docs/ARCHITECTURE.md). The server holds public keys,
-- ciphertext until it is delivered, and the PIN guard of each phone's
-- vault; never a private key, never what is said.
BEGIN;

CREATE TABLE accounts (
    account_id        UUID PRIMARY KEY,
    username          TEXT NOT NULL UNIQUE,
    display_name      TEXT NOT NULL,
    sign_pub          BYTEA NOT NULL UNIQUE,         -- Ed25519 (identity)
    box_pub           BYTEA NOT NULL,                -- X25519 (messages)
    eth_address       TEXT,                          -- the AVER wallet
    device_token_hash BYTEA,                         -- SHA-256 of the phone's token (one phone per account)
    pin_salt          BYTEA,
    pin_hash          BYTEA,
    pin_iter          INTEGER,
    pepper            BYTEA,                         -- released only for the right PIN
    pin_failed        INTEGER NOT NULL DEFAULT 0,
    locked_until      TIMESTAMPTZ,
    aver_participant  TEXT,                          -- the AVER account, once open
    aver_name         TEXT,                          -- its holder's full name
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    seen_at           TIMESTAMPTZ,
    CONSTRAINT username_shape CHECK (username ~ '^[a-z0-9_.]{3,24}$')
);
CREATE UNIQUE INDEX accounts_device ON accounts (device_token_hash);

-- One-time texts: registering, recovering, linking the AVER wallet.
CREATE TABLE challenges (
    nonce       TEXT PRIMARY KEY,
    purpose     TEXT NOT NULL,
    account_id  UUID REFERENCES accounts ON DELETE CASCADE,
    data        JSONB,
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ
);

-- Whom an account has added: only contacts may message or call.
CREATE TABLE contacts (
    owner_id    UUID NOT NULL REFERENCES accounts ON DELETE CASCADE,
    contact_id  UUID NOT NULL REFERENCES accounts ON DELETE CASCADE,
    label       TEXT,
    blocked     BOOLEAN NOT NULL DEFAULT FALSE,
    added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, contact_id)
);

-- Ciphertext waiting for its recipient; deleted once delivered.
CREATE TABLE messages (
    message_id  UUID PRIMARY KEY,
    sender_id   UUID NOT NULL REFERENCES accounts ON DELETE CASCADE,
    recipient_id UUID NOT NULL REFERENCES accounts ON DELETE CASCADE,
    nonce       BYTEA NOT NULL,
    ciphertext  BYTEA NOT NULL,
    sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT message_size CHECK (octet_length(ciphertext) <= 65536)
);
CREATE INDEX messages_waiting ON messages (recipient_id, sent_at);

-- Web Push endpoints: a notice when the app is closed.
CREATE TABLE push_subscriptions (
    account_id  UUID NOT NULL REFERENCES accounts ON DELETE CASCADE,
    endpoint    TEXT NOT NULL,
    keys        JSONB NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, endpoint)
);

COMMIT;
