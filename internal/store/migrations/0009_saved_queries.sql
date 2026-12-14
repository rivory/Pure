-- One name for one saved query of a connection, and the saved query a tab came
-- from (0 for none).

CREATE UNIQUE INDEX saved_queries_name ON saved_queries (connection_id, lower(name));
ALTER TABLE editor_tabs ADD COLUMN saved_query_id INTEGER NOT NULL DEFAULT 0;
