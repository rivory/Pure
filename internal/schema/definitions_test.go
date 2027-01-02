package schema

import (
	"slices"
	"strings"
	"testing"
)

func TestDefinitionsOfARelation(t *testing.T) {
	s, c, _ := newSchemaDB(t, `
		CREATE TABLE customers (id int PRIMARY KEY);
		CREATE TABLE orders (
			id int PRIMARY KEY,
			customer_id int CONSTRAINT to_customer REFERENCES customers ON DELETE CASCADE,
			total numeric CHECK (total > 0)
		);
		CREATE INDEX orders_customer ON orders (customer_id) WHERE total > 5;
		CREATE VIEW big_orders AS SELECT * FROM orders WHERE total > 100;
		CREATE MATERIALIZED VIEW daily AS SELECT count(*) AS n FROM orders;
		CREATE INDEX daily_n ON daily (n);
	`)
	snap, err := s.Snapshot(bg, c.Uuid.String(), "", false)
	if err != nil {
		t.Fatal(err)
	}
	definitions := func(name string) *Definitions {
		t.Helper()
		defs, err := s.Definitions(bg, c.Uuid.String(), "", relation(t, snap, "public", name).OID)
		if err != nil {
			t.Fatal(err)
		}
		return defs
	}

	orders := definitions("orders")
	wantConstraints := []NamedDefinition{
		{"orders_total_check", "CHECK ((total > (0)::numeric))"},
		{"to_customer", "FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE"},
		{"orders_pkey", "PRIMARY KEY (id)"},
	}
	if !slices.Equal(orders.Constraints, wantConstraints) {
		t.Errorf("constraints = %q\nwant %q", orders.Constraints, wantConstraints)
	}
	wantIndexes := []NamedDefinition{
		{"orders_customer", "CREATE INDEX orders_customer ON public.orders USING btree (customer_id) WHERE (total > (5)::numeric)"},
		{"orders_pkey", "CREATE UNIQUE INDEX orders_pkey ON public.orders USING btree (id)"},
	}
	if !slices.Equal(orders.Indexes, wantIndexes) {
		t.Errorf("indexes = %q\nwant %q", orders.Indexes, wantIndexes)
	}
	if orders.Definition != "" {
		t.Errorf("a table has a definition: %q", orders.Definition)
	}

	if d := definitions("big_orders").Definition; !strings.HasPrefix(d, "SELECT") || !strings.Contains(d, "total > 100") || strings.HasSuffix(d, ";") {
		t.Errorf("view definition = %q", d)
	}
	daily := definitions("daily")
	if !strings.Contains(daily.Definition, "count(*) AS n") || len(daily.Indexes) != 1 {
		t.Errorf("matview = %+v", daily)
	}

	// A relation dropped since the snapshot: empty lists, which the frontend
	// reads, and not null.
	gone, err := s.Definitions(bg, c.Uuid.String(), "", 1)
	if err != nil || gone.Constraints == nil || gone.Indexes == nil || len(gone.Constraints)+len(gone.Indexes) > 0 {
		t.Errorf("a relation that is gone: %+v, %v", gone, err)
	}
}

// Writing out the SQL of every constraint, index and view is what made a large
// database slow to read: 10,000 tables took five seconds, of which one is left.
// It belongs in Definitions, which asks for one relation.
func TestTheSnapshotAsksForNoDefinition(t *testing.T) {
	for _, q := range []string{schemasSQL, relationsSQL, columnsSQL, constraintsSQL, objectsSQL} {
		for _, slow := range []string{"pg_get_constraintdef", "pg_get_indexdef", "pg_get_viewdef", "JOIN pg_attribute"} {
			if strings.Contains(q, slow) {
				t.Errorf("the snapshot calls %s for every relation:%s", slow, q)
			}
		}
	}
}
