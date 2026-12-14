-- History is listed newest first for one connection.

CREATE INDEX query_history_connection ON query_history (connection_id, id);
