-- Guards a connection can have: its sessions start read only, and the
-- statements of a query tab are stopped after a time. 0 means no limit.

ALTER TABLE connections ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0;
ALTER TABLE connections ADD COLUMN statement_timeout INTEGER NOT NULL DEFAULT 0;
