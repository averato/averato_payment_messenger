-- 0002: post-quantum messages. Each account publishes an ML-KEM-768 public
-- key (FIPS 203), derived on the phone from the recovery words, signed by
-- its Ed25519 identity key (so the server cannot hand out a key of its own
-- without the other phone noticing). Messages then combine ML-KEM-768 and
-- X25519 (docs/ARCHITECTURE.md).
BEGIN;
ALTER TABLE accounts
    ADD COLUMN kem_pub BYTEA,
    ADD COLUMN kem_sig BYTEA,
    ADD CONSTRAINT kem_pub_size CHECK (kem_pub IS NULL OR octet_length(kem_pub) = 1184),
    ADD CONSTRAINT kem_sig_size CHECK (kem_sig IS NULL OR octet_length(kem_sig) = 64);
COMMIT;
