-- Initial schema: connections, settings, query history and saved queries.
-- Never edit a migration that has shipped: add the next numbered file.

CREATE TABLE connections (
	id         TEXT PRIMARY KEY,
	seq        INTEGER NOT NULL,
	name       TEXT NOT NULL,
	type       TEXT NOT NULL,
	host       TEXT NOT NULL,
	port       INTEGER NOT NULL,
	username   TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE settings (
	key   TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE query_history (
	id            INTEGER PRIMARY KEY,
	connection_id TEXT REFERENCES connections(id) ON DELETE SET NULL,
	database      TEXT,
	sql           TEXT NOT NULL,
	origin        TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user', 'ai')),
	started_at    TEXT,
	duration_ms   INTEGER,
	rows          INTEGER,
	error         TEXT
);

CREATE TABLE saved_queries (
	id            INTEGER PRIMARY KEY,
	connection_id TEXT REFERENCES connections(id) ON DELETE SET NULL,
	name          TEXT,
	sql           TEXT NOT NULL,
	origin        TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user', 'ai')),
	created_at    TEXT,
	updated_at    TEXT
);
