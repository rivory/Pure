-- The query tabs of the window, so that unsaved SQL survives a restart. The
-- whole list is replaced on each save. connection_id has no foreign key on
-- purpose: deleting a connection must not take the SQL of its tabs with it.

CREATE TABLE editor_tabs (
    id            TEXT PRIMARY KEY,
    position      INTEGER NOT NULL,
    title         TEXT NOT NULL,
    database      TEXT NOT NULL DEFAULT '',
    connection_id TEXT NOT NULL DEFAULT '',
    query_text    TEXT NOT NULL DEFAULT '',
    tx_open       INTEGER NOT NULL DEFAULT 0,
    is_active     INTEGER NOT NULL DEFAULT 0
);
