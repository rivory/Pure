-- The root certificate (PEM text) a connection verifies the server against, for
-- the ssl modes verify-ca and verify-full. Empty means the system roots. It is
-- public data, not a secret, so it lives here and not in the keychain.

ALTER TABLE connections ADD COLUMN ssl_root_cert TEXT NOT NULL DEFAULT '';
