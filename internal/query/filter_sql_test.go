package query

import (
	"slices"
	"strings"
	"testing"
)

func TestConditions(t *testing.T) {
	tests := []struct {
		sql  string
		want []string
	}{
		{"select * from t", nil},
		{"select * from t limit 5;", nil},
		{"select * from t where a = 1", []string{"a = 1"}},
		{`SELECT * FROM "s"."t" AS x WHERE x.a = 1 AND b LIKE 'x and y' ORDER BY c LIMIT 1`, []string{"x.a = 1", "b LIKE 'x and y'"}},
		{"select * from t where a between 1 and 2 and b not between symmetric 3 and 4", []string{"a between 1 and 2", "b not between symmetric 3 and 4"}},
		{"select * from t where case when a and b then c or d else e between 1 and 2 end and f", []string{"case when a and b then c or d else e between 1 and 2 end", "f"}},
		{"select * from t where a = 1 or b = 2 and c = 3", []string{"a = 1 or b = 2 and c = 3"}},
		{"select * from t where (a = 1 or b = 2) and not c", []string{"(a = 1 or b = 2)", "not c"}},
		{"select * from t where a = 1 -- and b = 2\n and /* or */ c = $$ and $$ -- last\n for update", []string{"a = 1", "c = $$ and $$"}},
		{`select * from t where "and" = 1 and t."or" is null`, []string{`"and" = 1`, `t."or" is null`}},
		{"select * from t where t.and = 1 and (c).or = 2 and d[1] . end = 3", []string{"t.and = 1", "(c).or = 2", "d[1] . end = 3"}},
		{"select * from t where a = 1. or b = .5", []string{"a = 1. or b = .5"}},
		{"select * from t where a > 1e-5 and b = 0xff and c = 1_000.5e3", []string{"a > 1e-5", "b = 0xff", "c = 1_000.5e3"}},
		{"select * from t where a is distinct from 1 and b is not distinct from 2", []string{"a is distinct from 1", "b is not distinct from 2"}},
		{"select * from t where extract(year from d) = 2026 and a in (select a from u where b and c)", []string{"extract(year from d) = 2026", "a in (select a from u where b and c)"}},
		{"-- one\nselect count(*) from t where a = 1;\n-- two", []string{"a = 1"}},
		{`select * from t where a = E'it\'s' and b = 'C:\dir'`, []string{`a = E'it\'s'`, `b = 'C:\dir'`}},

		// Refused.
		{"", nil},
		{"select * from t where a = 1; select 2", nil},
		{"select * from t join u using (id) where a = 1", nil},
		{"select a from t where b = 1 group by a", nil},
		{"delete from t where a = 1", nil},
		{"select * from t where", nil},
		{"select * from t where and a = 1", nil},
		{"select * from t where a = 1 and", nil},
		{"select * from t where a between 1", nil},
		{"select * from t where case when a and b", nil},
		{"select * from t where (a = 1 and b = 2", nil},
		{"select * from t where a = 1) and b = 2", nil},
		{"select * from t where a = (1] and b = 2", nil},
		// Read in two ways, by the version and the settings of the server.
		{"select * from t where a = 1or b = 2", nil},
		{"select * from t where a = 1.or b = 2", nil},
		{"select * from t where a = 1e5or b = 2", nil},
		{`select * from t where a = 'x\' and b = ' or c --'`, nil},
		{`select * from t where a = 'x\'`, nil},
	}
	for _, tc := range tests {
		if got := Conditions(tc.sql); !slices.Equal(got, tc.want) {
			t.Errorf("Conditions(%q)\n got %q\nwant %q", tc.sql, got, tc.want)
		}
	}
}

func TestAddCondition(t *testing.T) {
	tests := []struct{ sql, want string }{
		{"select * from t limit 100;", "select * from t where c = 'x' limit 100;"},
		{"SELECT * FROM t", "SELECT * FROM t WHERE c = 'x'"},
		{"select * from t;", "select * from t where c = 'x';"},
		{"select * from t as a -- all\norder by 1", "select * from t as a where c = 'x' -- all\norder by 1"},
		{`select * from only "t"* "x"order by 1`, `select * from only "t"* "x" where c = 'x' order by 1`},
		{"select * from t /* ; */ for update of t skip locked", "select * from t where c = 'x' /* ; */ for update of t skip locked"},
		{"select * from t where a = 1 offset 2 fetch first row only", "select * from t where a = 1 and c = 'x' offset 2 fetch first row only"},
		{"select * from t where a = (1)order by a", "select * from t where a = (1) and c = 'x' order by a"},
		{"select * from t\nwhere a = 1 -- one\n;", "select * from t\nwhere a = 1 and c = 'x' -- one\n;"},
		{"select * from t where a = 1 or b = 2 order by a", "select * from t where (a = 1 or b = 2) and c = 'x' order by a"},
		{"select * from t where /* x */ a or b -- y", "select * from t where /* x */ (a or b) and c = 'x' -- y"},
		{"select * from t where a and b or c = 'x'", "select * from t where (a and b or c = 'x') and c = 'x'"},
		// It is there already.
		{"select * from t where c = 'x' and a = 1", "select * from t where c = 'x' and a = 1"},
		{"select * from t x (a, c)", "select * from t x (a, c) where c = 'x'"}, // Filter refuses it
	}
	for _, tc := range tests {
		w, err := parseWhere(tc.sql)
		if err != nil {
			t.Errorf("%q: %v", tc.sql, err)
			continue
		}
		if got := w.add(w.word("C")[:1] + " = 'x'"); !strings.EqualFold(got, tc.want) {
			t.Errorf("add to %q\n got %q\nwant %q", tc.sql, got, tc.want)
		}
	}
}

func TestRemoveConditions(t *testing.T) {
	tests := []struct {
		sql   string
		index int // -1 for all
		want  string
	}{
		{"select * from t where a = 1 limit 5", 0, "select * from t limit 5"},
		{"select * from t where a = 1;", 0, "select * from t;"},
		{"select * from t\nwhere a = 1\norder by a", 0, "select * from t\norder by a"},
		{"select * from t -- c\nwhere a = 1 limit 5", 0, "select * from t -- c\n limit 5"},
		{"select * from t where a = 1 or b = 2 limit 5", 0, "select * from t limit 5"},
		{"select * from t where a = 1 and b = 2 and c = 3", 0, "select * from t where b = 2 and c = 3"},
		{"select * from t where a = 1 and b = 2 and c = 3", 1, "select * from t where a = 1 and c = 3"},
		{"select * from t where a = 1 and b = 2 and c = 3", 2, "select * from t where a = 1 and b = 2"},
		{"select * from t where a = 1 -- c\nand b = 2 -- d\nlimit 5", 1, "select * from t where a = 1 -- d\nlimit 5"},
		{"select * from t where a = b and c = 'y'order by a", 1, "select * from t where a = b order by a"},
		{"select * from t where(a)and b", 0, "select * from t where b"},
		{`select * from "t"where a = 'x'order by 1`, 0, `select * from "t" order by 1`},
		{"select * from t where a = 1 and b = 2 limit 5;", -1, "select * from t limit 5;"},
		{"select * from t limit 5", -1, "select * from t limit 5"},
	}
	for _, tc := range tests {
		w, err := parseWhere(tc.sql)
		if err != nil {
			t.Errorf("%q: %v", tc.sql, err)
			continue
		}
		got := w.clear()
		if tc.index >= 0 {
			got, err = w.remove(tc.index)
		}
		if err != nil || got != tc.want {
			t.Errorf("remove %d of %q\n got %q %v\nwant %q", tc.index, tc.sql, got, err, tc.want)
		}
	}
	w, _ := parseWhere("select * from t where a")
	for _, index := range []int{-1, 1} {
		if _, err := w.remove(index); err == nil {
			t.Errorf("remove %d: no error", index)
		}
	}
}

// What is added is the words of the condition, and what is removed is the words of
// one, and all the others stay in their order.
func FuzzFilterSQL(f *testing.F) {
	for _, seed := range []string{
		"select * from t", "select * from t limit 1;", "select * from a.b as c where x = 1 or y -- z\norder by 1",
		"select * from t where a between 1 and 2 and case when b and c then d end and e for update",
		"select * from t where a = 'x\\' and b = E'\\'' and c = $a$ and $a$ /* and */ and d;",
		"select * from t where a = 1. or b = 1e5 and c.and = .5", "select * from t -- x\nwhere(a)and(b)limit 1",
		"SELECT \"a\"FROM\"t\"WHERE\"a\"IS DISTINCT FROM'x'AND\"b\"LIMIT 1",
	} {
		f.Add(seed)
	}
	const condition = `"zz" = E'a\\''b or c'`
	words := func(sql string) string {
		var out []string
		for _, l := range lex(sql) {
			out = append(out, strings.ToUpper(sql[l.start:l.end]))
		}
		return strings.Join(out, "\x00")
	}
	f.Fuzz(func(t *testing.T, sql string) {
		w, err := parseWhere(sql)
		if err != nil {
			return
		}
		before := w.conditions()

		added := w.add(condition)
		want := append(slices.Clone(before), condition)
		if w.or {
			want = []string{"(" + before[0] + ")", condition}
		}
		if got := Conditions(added); !slices.Equal(got, want) {
			t.Fatalf("add to %q gives %q with %q, want %q", sql, added, got, want)
		}
		again, _ := parseWhere(added)
		back, err := again.remove(len(want) - 1)
		if err != nil {
			t.Fatal(err)
		}
		wasBare := sql
		if w.or {
			wasBare = splice(sql, w.terms[0].start, w.terms[0].end, want[0])
		}
		if words(back) != words(wasBare) {
			t.Fatalf("%q with a condition added and removed is %q", sql, back)
		}
		if words(w.sql) != words(sql) || len(Split(added)) != 1 {
			t.Fatalf("%q was changed to %q", sql, added)
		}

		for i := range before {
			less, err := w.remove(i)
			if err != nil {
				t.Fatal(err)
			}
			if got := Conditions(less); !slices.Equal(got, slices.Delete(slices.Clone(before), i, i+1)) {
				t.Fatalf("remove %d of %q gives %q with %q", i, sql, less, got)
			}
		}
		got := w.clear()
		if bare, err := parseWhere(got); err != nil || len(bare.terms) != 0 {
			t.Fatalf("clear of %q gives %q", sql, got)
		}
	})
}

func TestQuoteLiteral(t *testing.T) {
	for in, want := range map[string]string{
		"": "''", "paid": "'paid'", "it's": "'it''s'", `C:\x`: `E'C:\\x'`, `\'`: `E'\\'''`, "a\r\nb": `E'a\r\nb'`,
	} {
		if got := quoteLiteral(in); got != want {
			t.Errorf("quoteLiteral(%q) = %s, want %s", in, got, want)
		}
	}
}
