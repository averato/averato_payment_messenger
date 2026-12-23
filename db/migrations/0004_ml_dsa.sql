-- 0004: post-quantum identity. Each account's ML-DSA-65 key (FIPS 204),
-- derived on the phone from the recovery words, bound to the Ed25519
-- identity key (dsa_sig: Ed25519 over the ML-DSA key's hash, checked by the
-- server) and co-signing the ML-KEM key (kem_sig_pq: ML-DSA over the same
-- text as kem_sig, checked by every phone). The identity is then both keys:
-- forging it needs breaking Ed25519 AND ML-DSA.
BEGIN;
ALTER TABLE accounts
    ADD COLUMN dsa_pub    BYTEA,
    ADD COLUMN dsa_sig    BYTEA,
    ADD COLUMN kem_sig_pq BYTEA,
    ADD CONSTRAINT dsa_pub_size CHECK (dsa_pub IS NULL OR octet_length(dsa_pub) = 1952),
    ADD CONSTRAINT dsa_sig_size CHECK (dsa_sig IS NULL OR octet_length(dsa_sig) = 64),
    ADD CONSTRAINT kem_sig_pq_size CHECK (kem_sig_pq IS NULL OR octet_length(kem_sig_pq) = 3309);
COMMIT;
