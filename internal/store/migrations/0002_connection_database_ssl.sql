-- A connection names the database it works in and how it encrypts traffic.
-- Empty means the default: the database "postgres", and an SSL mode chosen from
-- the host (see backend/model). Existing rows keep the empty defaults.

ALTER TABLE connections ADD COLUMN database TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN ssl_mode TEXT NOT NULL DEFAULT '';
