-- A production connection asks before running anything that is not a read.

ALTER TABLE connections ADD COLUMN production INTEGER NOT NULL DEFAULT 0;
