package query

import "testing"

// What the clipboard gets, byte by byte: the file exports share these writers.
func TestCopyGolden(t *testing.T) {
	s := newResultStore(DefaultBudget)
	columns := []Column{
		{Name: "a b", TypeName: "text"}, {Name: `q"t`, TypeName: "bool"},
		{Name: "big", TypeName: "int8"}, {Name: "raw", TypeName: "bytea"},
	}
	fill := s.fill("s")
	fill.add([]any{" padded", true, "9007199254740993", `\x00ff`}, 1)
	fill.add([]any{"two\nlines\tand tab", nil, int64(-1), nil}, 1)
	fill.add([]any{"NULL", false, nil, `\xab…2500`}, 1)
	fill.put("set", columns...)
	s.fill("s").put("empty", columns...)

	for _, c := range []struct{ set, format, want string }{
		{"set", "csv", "a b,\"q\"\"t\",big,raw\n\" padded\",true,9007199254740993,\\x00ff\n\"two\nlines\tand tab\",,-1,\nNULL,false,,\\xab\n"},
		{"set", "tsv", " padded\ttrue\t9007199254740993\t\\x00ff\n\"two\nlines\tand tab\"\tNULL\t-1\tNULL\nNULL\tfalse\tNULL\t\\xab"},
		{"set", "json", "[\n  {\"a b\": \" padded\", \"q\\\"t\": true, \"big\": 9007199254740993, \"raw\": \"\\\\x00ff\"},\n" +
			"  {\"a b\": \"two\\nlines\\tand tab\", \"q\\\"t\": null, \"big\": -1, \"raw\": null},\n" +
			"  {\"a b\": \"NULL\", \"q\\\"t\": false, \"big\": null, \"raw\": \"\\\\xab\"}\n]\n"},
		{"set", "insert", "INSERT INTO table_name (\"a b\", \"q\"\"t\", \"big\", \"raw\") VALUES (' padded', true, 9007199254740993, '\\x00ff');\n" +
			"INSERT INTO table_name (\"a b\", \"q\"\"t\", \"big\", \"raw\") VALUES ('two\nlines\tand tab', NULL, -1, NULL);\n" +
			"INSERT INTO table_name (\"a b\", \"q\"\"t\", \"big\", \"raw\") VALUES ('NULL', false, NULL, '\\xab');\n"},
		{"empty", "csv", "a b,\"q\"\"t\",big,raw\n"},
		{"empty", "tsv", ""},
		{"empty", "json", "[\n]\n"},
		{"empty", "insert", ""},
	} {
		got, err := s.copy(c.set, c.format, "", noColumn, false, nil)
		if err != nil || got.Text != c.want {
			t.Errorf("%s of %s = %v\n%q\nwant\n%q", c.format, c.set, err, got.Text, c.want)
		}
	}
}
