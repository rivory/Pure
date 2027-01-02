package schema

import (
	"slices"
	"strings"
	"testing"

	"pureSQL/internal/pgtest"
)

// Another role's functions and operators in public must not run when a database
// is opened. Without readTx this fails on cardinality and @>.
func TestReadingTheSchemaRunsNothingFromPublic(t *testing.T) {
	s, c, db := newSchemaDB(t, `
		CREATE TYPE mood AS ENUM ('good', 'bad');
		CREATE TABLE customers (code varchar(8), part int, PRIMARY KEY (code, part));
		CREATE TABLE orders (id serial PRIMARY KEY, code varchar(8), part int, m mood DEFAULT 'good',
			FOREIGN KEY (part, code) REFERENCES customers (part, code) ON DELETE CASCADE);
		CREATE INDEX ON orders (code, part);
		CREATE VIEW v AS SELECT * FROM orders WHERE code = 'a';
		CREATE TABLE parts (at int) PARTITION BY LIST (at);
		CREATE TABLE parts_1 PARTITION OF parts FOR VALUES IN (1);
		CREATE FUNCTION f(int, text) RETURNS int LANGUAGE sql AS 'SELECT 1';`)
	pgtest.Shadow(t, pgtest.Server(t), db, "public.mood")

	snap, err := s.Snapshot(bg, c.Uuid.String(), "", false)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.ForeignKeys) != 1 || !snap.ForeignKeys[0].Indexed {
		t.Errorf("foreign keys = %+v, want one that has an index", snap.ForeignKeys)
	}
	names, err := s.DatabaseNames(bg, c.Uuid.String())
	if err != nil || !slices.Contains(names, db) {
		t.Errorf("DatabaseNames = %v, %v", names, err)
	}
}

// What the server writes as SQL has the schema on every name, whatever the
// search_path of the role is, and the pool keeps that path.
func TestTheSchemaIsReadWithFullNames(t *testing.T) {
	s, c, db := newSchemaDB(t, `
		CREATE SCHEMA shop;
		CREATE TYPE mood AS ENUM ('good', 'bad');
		CREATE TABLE plain (id serial PRIMARY KEY, m mood DEFAULT 'good', n numeric(10,2), tags text[]);`)
	pgtest.Admin(t, pgtest.Server(t), `ALTER DATABASE `+db+` SET search_path = shop, public`)

	snap, err := s.Snapshot(bg, c.Uuid.String(), "", false)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, col := range relation(t, snap, "public", "plain").Columns {
		got = append(got, strings.TrimSpace(col.Type+" "+col.Default))
	}
	want := []string{"integer nextval('public.plain_id_seq'::regclass)", "public.mood 'good'::public.mood", "numeric(10,2)", "text[]"}
	if !slices.Equal(got, want) {
		t.Errorf("columns = %q, want %q", got, want)
	}
}
