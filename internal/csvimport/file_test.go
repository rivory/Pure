package csvimport

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"

	"golang.org/x/text/encoding/unicode"
)

func TestGuess(t *testing.T) {
	utf16, _ := unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewEncoder().String("name;city\nZoé;Nîmes\n")
	tests := []struct {
		name, in, separator, encoding string
		header                        bool
	}{
		{"comma", "id,name\n1,Ada\n", ",", UTF8, true},
		{"no header", "1,Ada\n2,Alan\n", ",", UTF8, false},
		{"semicolon with decimal commas", "price;weight\n1,5;2,5\n3,5;4,5\n", ";", UTF8, true},
		{"decimal commas in every line", "1,5;2,5\n3,5;4,5\n", ";", UTF8, false},
		{"tab", "a\tb\nx, y\tz\n", "\t", UTF8, true},
		{"pipe", "a|b\n1|2\n", "|", UTF8, true},
		{"one column", "name\nAda\n", ",", UTF8, true},
		{"separators in quotes", "a,b\n\"x;y\",\"1;2\"\n\"x;z\",\"3;4\"\n", ",", UTF8, true},
		{"one bad line", "a,b\n1,2\n1,2\n1,2,3\n1,2\n", ",", UTF8, true},
		{"windows", "nom;ville\nZo\xE9;N\xEEmes\n", ";", Windows1252, true},
		{"utf-16", utf16, ";", UTF16, true},
		{"mark", "\xEF\xBB\xBFid,name\n1,Ada\n", ",", UTF8, true},
		{"the same name twice", "a,a\n1,2\n", ",", UTF8, false},
	}
	for _, tc := range tests {
		got, err := guess([]byte(tc.in), true)
		want := Options{Separator: tc.separator, Encoding: tc.encoding, Header: tc.header, Null: NullUnquoted}
		if err != nil || got != want {
			t.Errorf("%s: %+v, %v, want %+v", tc.name, got, err, want)
		}
	}

	for name, in := range map[string]string{
		"empty": "", "only blanks": "\n \n", "a spreadsheet": "PK\x03\x04\x00\x00",
	} {
		if _, err := guess([]byte(in), true); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

// The sample can end in the middle of a character, a line or a quoted value.
func TestGuessFromACutSample(t *testing.T) {
	text := strings.Repeat("1;\"é\nè\";3\n", 20)
	for n := len(text) - 30; n < len(text); n++ {
		got, err := guess([]byte(text[:n]), false)
		if err != nil || got.Separator != ";" || got.Encoding != UTF8 {
			t.Fatalf("cut at %d: %+v, %v", n, got, err)
		}
	}
}

func writeFile(t *testing.T, text string) File {
	t.Helper()
	path := filepath.Join(t.TempDir(), "data.csv")
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	f, _, err := Choose(path)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

// shown writes a row as the preview gives it.
func shown(row []*string) string {
	parts := make([]string, len(row))
	for i, v := range row {
		parts[i] = "NULL"
		if v != nil {
			parts[i] = fmt.Sprintf("%q", *v)
		}
	}
	return strings.Join(parts, " ")
}

func TestPreview(t *testing.T) {
	f := writeFile(t, "id, name ,\n1,\"\",\n2,NULL,x\n3\n")
	for null, want := range map[string][2]string{
		NullUnquoted: {`"1" "" NULL`, `"2" "NULL" "x"`},
		NullEmpty:    {`"1" NULL NULL`, `"2" "NULL" "x"`},
		NullWord:     {`"1" "" ""`, `"2" NULL "x"`},
	} {
		p, err := ReadPreview(f, Options{Separator: ",", Encoding: UTF8, Header: true, Null: null})
		if err != nil || len(p.Rows) != 2 || fmt.Sprint(p.Columns) != "[id name Column 3]" {
			t.Fatalf("%s: %+v, %v", null, p, err)
		}
		if got := [2]string{shown(p.Rows[0]), shown(p.Rows[1])}; got != want {
			t.Errorf("%s: %q, want %q", null, got, want)
		}
		if !strings.HasPrefix(p.Problem, "Line 4 has 1 value") {
			t.Errorf("problem %q", p.Problem)
		}
	}

	p, err := ReadPreview(writeFile(t, "1,"+strings.Repeat("é", 300)+strings.Repeat("\n1,2", 50)), comma)
	if err != nil || len(p.Rows) != previewRows || p.Columns[1] != "Column 2" {
		t.Fatalf("%+v, %v", p, err)
	}
	if got := *p.Rows[0][1]; got != strings.Repeat("é", previewValue)+"…" {
		t.Errorf("a long value is %q", got)
	}

	if _, err := ReadPreview(f, Options{Separator: "x", Encoding: UTF8, Null: NullWord}); err == nil {
		t.Error("an unknown separator was accepted")
	}
}

func TestAFileThatChangedIsRefused(t *testing.T) {
	f := writeFile(t, "a\n1\n")
	if err := os.Chtimes(f.Path, time.Now(), time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	_, err := ReadPreview(f, comma)
	if apperr.From(err) == nil || apperr.From(err).Code != apperr.CodeConflict {
		t.Errorf("error %v", err)
	}
}
