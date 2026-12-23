-- Really peer to peer (owner's decision, 26 Nov 2026): messages go directly
-- between the phones (apm_link); the server keeps none, not even encrypted
-- ones waiting for delivery.
DROP TABLE IF EXISTS messages;
