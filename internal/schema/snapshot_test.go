package schema

import (
	"fmt"
	"maps"
	"slices"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"
)

// newSchemaDB saves a connection to a new database of the test server and
// returns the service, the connection and the database name.
func newSchemaDB(t *testing.T, ddl string) (*Service, model.Connection, string) {
	t.Helper()
	server := pgtest.Server(t)
	db := pgtest.CreateDatabase(t, server, "snap")
	if ddl != "" {
		pgtest.AdminIn(t, server, db, ddl)
	}
	in := server
	in.Database = db
	conns := newService(t)
	saved := add(t, conns, in)
	activate(t, conns, saved)

	return New(conns), saved, db
}

func relation(t *testing.T, snap *Snapshot, schema, name string) Relation {
	t.Helper()
	for _, s := range snap.Schemas {
		if s.Name != schema {
			continue
		}
		for _, r := range s.Relations {
			if r.Name == name {
				return r
			}
		}
	}
	t.Fatalf("%s.%s not in the snapshot", schema, name)

	return Relation{}
}

func TestSnapshotReadsTheStructure(t *testing.T) {
	s, c, db := newSchemaDB(t, `
		CREATE SCHEMA shop;
		CREATE TABLE shop.customers (
			id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
			email text NOT NULL UNIQUE,
			plan text NOT NULL DEFAULT 'free' CHECK (plan <> '')
		);
		CREATE TABLE shop.orders (
			id bigserial PRIMARY KEY,
			customer_id int NOT NULL REFERENCES shop.customers (id),
			total numeric(10,2)
		);
		CREATE INDEX orders_customer ON shop.orders (customer_id);
		CREATE VIEW shop.big_orders AS SELECT * FROM shop.orders WHERE total > 100;
		CREATE MATERIALIZED VIEW shop.daily AS SELECT count(*) AS n FROM shop.orders;
		CREATE TABLE "Mixed Case" ("Odd Column" int);
		CREATE TABLE events (at date, kind text) PARTITION BY RANGE (at);
		CREATE TABLE events_2026 PARTITION OF events FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
		CREATE FUNCTION shop.order_total(int) RETURNS numeric LANGUAGE sql AS 'SELECT 0::numeric';
		CREATE FUNCTION shop.order_total(int, text) RETURNS numeric LANGUAGE sql AS 'SELECT 0::numeric';
		CREATE PROCEDURE shop.archive() LANGUAGE sql AS 'SELECT 1';
		CREATE TYPE shop.order_status AS ENUM ('pending', 'paid');
		CREATE DOMAIN shop.email AS text;
		CREATE TYPE shop.pair AS (a int, b int);
		CREATE FUNCTION shop.ext_member() RETURNS int LANGUAGE sql AS 'SELECT 1';
		ALTER EXTENSION plpgsql ADD FUNCTION shop.ext_member();
	`)

	snap, err := s.Snapshot(bg, c.Uuid.String(), "", false)
	if err != nil {
		t.Fatal(err)
	}
	if snap.Database != db {
		t.Errorf("Database = %q, want %q", snap.Database, db)
	}

	orders := relation(t, snap, "shop", "orders")
	if orders.Kind != KindTable || !orders.CanSelect {
		t.Errorf("orders = %+v", orders)
	}
	wantCols := []Column{
		{Name: "id", Type: "bigint", NotNull: true, Default: "nextval('shop.orders_id_seq'::regclass)"},
		{Name: "customer_id", Type: "integer", NotNull: true},
		{Name: "total", Type: "numeric(10,2)"},
	}
	if fmt.Sprint(orders.Columns) != fmt.Sprint(wantCols) {
		t.Errorf("orders columns = %+v\nwant %+v", orders.Columns, wantCols)
	}
	if len(orders.Indexes) != 2 || orders.Indexes[0].Name != "orders_customer" || !orders.Indexes[1].Primary {
		t.Errorf("orders indexes = %+v", orders.Indexes)
	}
	var fk *Constraint
	for i, c := range orders.Constraints {
		if c.Kind == ConstraintForeign {
			fk = &orders.Constraints[i]
		}
	}
	if fk == nil || fk.RefSchema != "shop" || fk.RefTable != "customers" ||
		!slices.Equal(fk.Columns, []string{"customer_id"}) || !slices.Equal(fk.RefColumns, []string{"id"}) {
		t.Errorf("orders foreign key = %+v", fk)
	}
	if len(snap.ForeignKeys) != 1 || snap.ForeignKeys[0].FromTable != "orders" || snap.ForeignKeys[0].ToTable != "customers" {
		t.Errorf("ForeignKeys = %+v", snap.ForeignKeys)
	}

	customers := relation(t, snap, "shop", "customers")
	if got := customers.Columns[0]; got.Identity != "always" {
		t.Errorf("identity = %+v", got)
	}
	kinds := map[string]bool{}
	for _, c := range customers.Constraints {
		kinds[c.Kind] = true
	}
	for _, want := range []string{ConstraintPrimary, ConstraintUnique, ConstraintCheck} {
		if !kinds[want] {
			t.Errorf("customers has no %s constraint: %+v", want, customers.Constraints)
		}
	}

	view := relation(t, snap, "shop", "big_orders")
	if view.Kind != KindView {
		t.Errorf("view kind = %q", view.Kind)
	}
	if d := view.Definition; !strings.HasPrefix(d, "SELECT") || !strings.Contains(d, "total > 100") || strings.HasSuffix(d, ";") {
		t.Errorf("view definition = %q", d)
	}
	daily := relation(t, snap, "shop", "daily")
	if daily.Kind != KindMatView {
		t.Errorf("matview kind = %q", daily.Kind)
	}
	if d := daily.Definition; !strings.Contains(d, "count(*) AS n") {
		t.Errorf("matview definition = %q", d)
	}
	if orders.Definition != "" {
		t.Errorf("a table has a definition: %q", orders.Definition)
	}

	var objects []string
	for _, sc := range snap.Schemas {
		if sc.System && len(sc.Objects) > 0 {
			t.Errorf("system schema %s has objects: %d", sc.Name, len(sc.Objects))
		}
		if sc.Name == "shop" {
			for _, o := range sc.Objects {
				objects = append(objects, o.Kind+" "+o.Name+"("+strings.Join(o.Args, ", ")+")")
			}
		}
	}
	wantObjects := []string{
		"function order_total(integer)",
		"function order_total(integer, text)",
		"procedure archive()",
		"sequence orders_id_seq()",
		"enum order_status()",
	}
	if !slices.Equal(objects, wantObjects) {
		t.Errorf("shop objects = %q\nwant %q", objects, wantObjects)
	}

	odd := relation(t, snap, "public", "Mixed Case")
	if odd.Columns[0].Name != "Odd Column" {
		t.Errorf("quoted names: %+v", odd.Columns)
	}

	parent := relation(t, snap, "public", "events")
	part := relation(t, snap, "public", "events_2026")
	if parent.Kind != KindPartitioned || part.Kind != KindTable || part.Parent != "events" || part.ParentSchema != "public" {
		t.Errorf("partitions: parent %+v, child %+v", parent, part)
	}

	// System schemas are in, marked as system.
	var system bool
	for _, sc := range snap.Schemas {
		if sc.Name == "pg_catalog" {
			system = sc.System
		}
		if sc.Name == "shop" && sc.System {
			t.Error("shop is marked system")
		}
	}
	if !system {
		t.Error("pg_catalog is missing or not marked system")
	}
	_ = c
}

func TestSnapshotReadsTheForeignKeys(t *testing.T) {
	s, c, _ := newSchemaDB(t, `
		CREATE TABLE users (id int PRIMARY KEY);
		CREATE TABLE places (country text, city text, PRIMARY KEY (country, city));
		CREATE TABLE links (
			none int CONSTRAINT k_none REFERENCES users,
			plain int CONSTRAINT k_plain REFERENCES users ON DELETE CASCADE,
			partial int CONSTRAINT k_partial REFERENCES users ON DELETE RESTRICT,
			second int CONSTRAINT k_second REFERENCES users ON DELETE SET NULL,
			hashed int CONSTRAINT k_hashed REFERENCES users ON DELETE SET DEFAULT,
			included int CONSTRAINT k_included REFERENCES users,
			brin int CONSTRAINT k_brin REFERENCES users,
			country text, city text,
			CONSTRAINT k_place FOREIGN KEY (country, city) REFERENCES places
		);
		CREATE INDEX ON links (plain, none);
		CREATE INDEX ON links (partial) WHERE partial > 0;
		CREATE INDEX ON links ((second + 1), second);
		CREATE INDEX ON links USING hash (hashed);
		CREATE INDEX ON links (city, country, none) INCLUDE (included);
		CREATE INDEX ON links USING brin (brin);
		CREATE TABLE half (country text, city text,
			CONSTRAINT k_half FOREIGN KEY (country, city) REFERENCES places);
		CREATE INDEX ON half (country) INCLUDE (city);

		CREATE TABLE days (day int PRIMARY KEY) PARTITION BY RANGE (day);
		CREATE TABLE days_1 PARTITION OF days FOR VALUES FROM (0) TO (10);
		CREATE TABLE events (day int CONSTRAINT k_day REFERENCES days, who int CONSTRAINT k_who REFERENCES users)
			PARTITION BY RANGE (day);
		CREATE TABLE events_1 PARTITION OF events FOR VALUES FROM (0) TO (10);
		CREATE INDEX ON events (who);
	`)

	snap, err := s.Snapshot(bg, c.Uuid.String(), "", false)
	if err != nil {
		t.Fatal(err)
	}

	type fact struct {
		OnDelete string
		Indexed  bool
	}
	got := map[string]fact{}
	inherited := map[string]int{}
	for _, k := range snap.ForeignKeys {
		if k.Inherited {
			inherited[k.FromTable+" to "+k.ToTable]++
			continue
		}
		if _, twice := got[k.Name]; twice {
			t.Errorf("%s is listed twice as its own key", k.Name)
		}
		got[k.Name] = fact{k.OnDelete, k.Indexed}
	}
	want := map[string]fact{
		"k_none":     {"no action", false}, // second in its index
		"k_plain":    {"cascade", true},
		"k_partial":  {"restrict", false},
		"k_second":   {"set null", false}, // after an expression
		"k_hashed":   {"set default", true},
		"k_included": {"no action", false},
		"k_brin":     {"no action", false},
		"k_place":    {"no action", true}, // in another order, with a column after
		"k_half":     {"no action", false},
		"k_day":      {"no action", false},
		"k_who":      {"no action", true},
	}
	if !maps.Equal(got, want) {
		t.Errorf("foreign keys = %+v\nwant %+v", got, want)
	}
	// The partitioned keys are repeated for the partitions on both sides.
	for _, pair := range []string{"events_1 to users", "events_1 to days", "events to days_1"} {
		if inherited[pair] == 0 {
			t.Errorf("no inherited key from %s: %v", pair, inherited)
		}
	}
}

func TestSnapshotOf180TablesIsFast(t *testing.T) {
	s, c, _ := newSchemaDB(t, `
		DO $$ BEGIN
		  FOR i IN 1..180 LOOP
		    EXECUTE format('CREATE TABLE t%s (id int PRIMARY KEY, a text, b text, c timestamptz, d numeric)', i);
		    IF i > 1 THEN
		      EXECUTE format('ALTER TABLE t%s ADD COLUMN ref int REFERENCES t%s (id)', i, i - 1);
		    END IF;
		  END LOOP;
		END $$`)

	// The first call opens the pool; the one that counts reads on a warm pool.
	if _, err := s.Snapshot(bg, c.Uuid.String(), "", false); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	snap, err := s.Snapshot(bg, c.Uuid.String(), "", true)
	took := time.Since(start)
	if err != nil {
		t.Fatal(err)
	}

	if n := len(snap.ForeignKeys); n != 179 {
		t.Errorf("foreign keys = %d, want 179", n)
	}
	var tables int
	for _, sc := range snap.Schemas {
		if sc.Name == "public" {
			tables = len(sc.Relations)
		}
	}
	if tables != 180 {
		t.Errorf("tables = %d, want 180", tables)
	}
	if took > time.Second {
		t.Errorf("reading 180 tables took %v, want under 1 s", took)
	}
	t.Logf("180 tables read in %v", took)
}

func TestSnapshotIsCachedUntilRefreshed(t *testing.T) {
	s, c, db := newSchemaDB(t, `CREATE TABLE one (id int)`)
	server := pgtest.Server(t)

	first, err := s.Snapshot(bg, c.Uuid.String(), "", false)
	if err != nil {
		t.Fatal(err)
	}
	pgtest.AdminIn(t, server, db, `CREATE TABLE two (id int)`)

	again, _ := s.Snapshot(bg, c.Uuid.String(), "", false)
	if again != first {
		t.Error("a second read without refresh did not return the cached snapshot")
	}
	fresh, err := s.Snapshot(bg, c.Uuid.String(), "", true)
	if err != nil {
		t.Fatal(err)
	}
	relation(t, fresh, "public", "two")
	if cached, _ := s.Snapshot(bg, c.Uuid.String(), "", false); cached != fresh {
		t.Error("the refreshed snapshot was not kept")
	}
}

func TestSnapshotIsDroppedWhenThePoolsAreRetired(t *testing.T) {
	server := pgtest.Server(t)
	db := pgtest.CreateDatabase(t, server, "retire")
	in := server
	in.Database = db
	conns := newService(t)
	a := add(t, conns, in)
	b := add(t, conns, server)
	s := New(conns)
	activate(t, conns, a)

	first, err := s.Snapshot(bg, a.Uuid.String(), "", false)
	if err != nil {
		t.Fatal(err)
	}
	// Making another connection active retires the pools of the first.
	activate(t, conns, b)
	second, err := s.Snapshot(bg, a.Uuid.String(), "", false)
	if err != nil {
		t.Fatal(err)
	}
	if second == first {
		t.Error("the snapshot survived the retirement of its pools")
	}
}

func TestSnapshotOfAMissingDatabaseIsNotFound(t *testing.T) {
	s, c, _ := newSchemaDB(t, "")

	_, err := s.Snapshot(bg, c.Uuid.String(), "no_such_database_here", false)

	if got := apperr.From(err).Code; got != apperr.CodeNotFound {
		t.Errorf("code = %q (%v), want NOT_FOUND", got, err)
	}
}

func TestSnapshotRespectsPrivileges(t *testing.T) {
	server := pgtest.Server(t)
	db := pgtest.CreateDatabase(t, server, "priv")
	role := pgtest.Role(t, server)
	pgtest.AdminIn(t, server, db, fmt.Sprintf(`
		CREATE SCHEMA hidden;
		CREATE TABLE hidden.secret (id int);
		CREATE TABLE open (id int);
		CREATE TABLE locked (id int);
		REVOKE ALL ON SCHEMA public FROM PUBLIC;
		GRANT USAGE ON SCHEMA public TO %[1]s;
		GRANT SELECT ON open TO %[1]s;
		GRANT CONNECT ON DATABASE %[2]s TO %[1]s`, role.Username, db))
	t.Cleanup(func() {
		// The role is dropped before the database: take its privileges back.
		pgtest.AdminIn(t, server, db, fmt.Sprintf(`
			REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %[1]s;
			REVOKE ALL ON SCHEMA public FROM %[1]s;
			REVOKE ALL ON DATABASE %[2]s FROM %[1]s`, role.Username, db))
	})
	role.Database = db
	conns := newService(t)
	saved := add(t, conns, role)
	activate(t, conns, saved)

	snap, err := New(conns).Snapshot(bg, saved.Uuid.String(), "", false)
	if err != nil {
		t.Fatal(err)
	}

	for _, sc := range snap.Schemas {
		if sc.Name == "hidden" {
			t.Error("a schema the role cannot use is listed")
		}
	}
	if !relation(t, snap, "public", "open").CanSelect {
		t.Error("open: CanSelect = false")
	}
	if relation(t, snap, "public", "locked").CanSelect {
		t.Error("locked: CanSelect = true")
	}
}

func TestDatabaseNamesSkipsTemplatesAndClosedDatabases(t *testing.T) {
	server := pgtest.Server(t)
	open := pgtest.CreateDatabase(t, server, "names")
	closed := pgtest.CreateDatabase(t, server, "namesclosed")
	pgtest.Admin(t, server, `ALTER DATABASE `+closed+` ALLOW_CONNECTIONS false`)
	conns := newService(t)
	saved := add(t, conns, server)

	names, err := New(conns).DatabaseNames(bg, saved.Uuid.String())
	if err != nil {
		t.Fatal(err)
	}

	if !slices.Contains(names, open) || !slices.Contains(names, "postgres") {
		t.Errorf("%v: want %q and postgres", names, open)
	}
	for _, unwanted := range []string{"template0", "template1", closed} {
		if slices.Contains(names, unwanted) {
			t.Errorf("%q listed: %v", unwanted, names)
		}
	}
	if !slices.IsSorted(names) {
		t.Errorf("names are not ordered: %v", names)
	}
}
