-- Names the server cannot read (apm_names): a username kept only as a keyed
-- hash (and its look-alike skeleton's, both unique), the display name
-- encrypted on the phone with a key from the username, the owner's own
-- profile encrypted with their recovery words. apm_names:convert_old/0
-- fills these for accounts made before and drops username, display_name and
-- aver_name (the AVER account's full name: the Ledger has it; the phone too).
ALTER TABLE accounts ADD COLUMN username_hash BYTEA, ADD COLUMN skeleton_hash BYTEA, ADD COLUMN name_enc TEXT, ADD COLUMN own_enc TEXT;
-- A device's "last seen" by the day only.
UPDATE devices SET seen_at = date_trunc('day', seen_at) WHERE seen_at IS NOT NULL;
