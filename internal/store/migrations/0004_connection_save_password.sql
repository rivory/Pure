-- Whether the password of a connection is kept in the system keychain (1) or
-- only for the session the user typed it in (0). Every connection saved so far
-- has its password in the keychain, hence the default.

ALTER TABLE connections ADD COLUMN save_password INTEGER NOT NULL DEFAULT 1;
