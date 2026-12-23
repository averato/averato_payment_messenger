-- Account alerts (owner, 20 Dec 2026: opt-in). Only a phone that switched them on
-- in Account security leaves its push address here, under its own account, so
-- that a Ledger event about that account (someone moving it to a new phone, a
-- support reply, a reported payment) wakes it. The push itself is empty, like
-- every push of this server. Chats stay anonymous (apm_rv): nothing about
-- contacts is kept here.
CREATE TABLE IF NOT EXISTS account_alerts (
  account_id UUID        NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  endpoint   TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, endpoint)
);
