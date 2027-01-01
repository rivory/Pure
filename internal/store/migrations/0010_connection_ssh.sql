-- The SSH server a connection goes through to reach its database. ssh_auth is
-- agent, key or password. The password of the SSH user and the passphrase of the
-- key are secrets: they live in the keychain, never here.

ALTER TABLE connections ADD COLUMN ssh_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE connections ADD COLUMN ssh_host TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN ssh_port INTEGER NOT NULL DEFAULT 0;
ALTER TABLE connections ADD COLUMN ssh_user TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN ssh_auth TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN ssh_key_path TEXT NOT NULL DEFAULT '';
