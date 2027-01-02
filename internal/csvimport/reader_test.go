package csvimport

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"strings"
	"testing"
	"testing/iotest"

	"pureSQL/internal/apperr"

	"golang.org/x/text/encoding/unicode"
)

var comma = Options{Separator: ",", Encoding: UTF8, Null: NullUnquoted}

// readAll gives each record as its line, then its values, those that were quoted
// between quotes.
func readAll(src io.Reader, o Options) (out []string, err error) {
	r := newReader(src, o)
	for {
		rec, err := r.next()
		if errors.Is(err, io.EOF) {
			return out, nil
		}
		if err != nil {
			return out, err
		}
		parts := []string{fmt.Sprint(rec.line)}
		for i := range rec.len() {
			f := rec.field(i)
			if f.Quoted {
				parts = append(parts, fmt.Sprintf("%q", f.Text))
			} else {
				parts = append(parts, string(f.Text))
			}
		}
		out = append(out, strings.Join(parts, "|"))
	}
}

func TestReader(t *testing.T) {
	tests := []struct {
		name, in, want, problem string
	}{
		{"plain", "a,b\n1,2\n", "1|a|b 2|1|2", ""},
		{"no newline at the end", "a,b\n1,", "1|a|b 2|1|", ""},
		{"quoted and not", `"",` + "\n", `1|""|`, ""},
		{"doubled quotes", `"a""b",""""` + "\n", `1|"a\"b"|"\""`, ""},
		{"separator in quotes", `"a,b",c`, `1|"a,b"|c`, ""},
		{"quote inside a plain value", `5" pipe,x"y"` + "\n", `1|5" pipe|x"y"`, ""},
		{"lines in quotes are counted", "\"a\nb\",1\r\n\"c\r\nd\re\",2\n3,4", `1|"a\nb"|1 3|"c\r\nd\re"|2 6|3|4`, ""},
		{"crlf", "a,b\r\n1,2\r\n", "1|a|b 2|1|2", ""},
		{"cr", "a,b\r1,2\r", "1|a|b 2|1|2", ""},
		{"empty lines", "\n\na,b\n\n\r\n1,2\n\n", "3|a|b 6|1|2", ""},
		{"empty lines of one column", "a\n\n1\n", "1|a 2| 3|1", ""},
		{"empty file", "", "", ""},
		{"byte order mark", "\xEF\xBB\xBF\"a\",b\n", `1|"a"|b`, ""},
		{"never closed", "a,b\n1,\"2\n3,4\n", "1|a|b", "The quote opened on line 2 is never closed."},
		{"text after a quote", "a\n\"1\"2\n", "1|a", "Line 2 has text after a closing quote."},
		{"fewer values", "a,b\n1\n", "1|a|b", "Line 2 has 1 value, and the first line has 2."},
		{"more values", "a,b\n\"x\ny\",2\n1,2,3\n", `1|a|b 2|"x\ny"|2`, "Line 4 has 3 values, and the first line has 2."},
		{"not utf-8", "a\ncaf\xE9\n", "1|a", "Line 2 is not UTF-8 text."},
		{"zero byte", "a\nb\x00\n", "1|a", "Line 2 has a zero byte"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			want := strings.ReplaceAll(tc.want, " pipe", "_pipe")
			// One byte at a time puts the end of a chunk at every place.
			for _, src := range []io.Reader{strings.NewReader(tc.in), iotest.OneByteReader(strings.NewReader(tc.in))} {
				got, err := readAll(src, comma)
				if g := strings.ReplaceAll(strings.Join(got, " "), " pipe", "_pipe"); g != want {
					t.Errorf("got %s\nwant %s", g, want)
				}
				if tc.problem == "" && err != nil || tc.problem != "" && (err == nil || !strings.Contains(err.Error(), tc.problem)) {
					t.Errorf("error %v, want %q", err, tc.problem)
				}
			}
		})
	}
}

func TestReaderEncodings(t *testing.T) {
	le, _ := unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewEncoder().String("é,€\n")
	be, _ := unicode.UTF16(unicode.BigEndian, unicode.UseBOM).NewEncoder().String("é,€\n")
	for _, tc := range []struct{ encoding, in string }{
		{UTF16, le}, {UTF16, be}, {Windows1252, "\xE9,\x80\n"}, {UTF8, "é,€\n"},
	} {
		o := comma
		o.Encoding = tc.encoding
		got, err := readAll(strings.NewReader(tc.in), o)
		if err != nil || strings.Join(got, " ") != "1|é|€" {
			t.Errorf("%s: %v, %v", tc.encoding, got, err)
		}
	}
}

// An open quote must not take a whole large file into memory.
func TestReaderBoundsARecord(t *testing.T) {
	line := strings.Repeat("x", 1<<16)
	endless := io.MultiReader(strings.NewReader(`"`), &repeat{[]byte(line)})
	if _, err := readAll(endless, comma); err == nil || !strings.Contains(err.Error(), "longer than 64 MB") {
		t.Errorf("error %v", err)
	}
}

type repeat struct{ b []byte }

func (r *repeat) Read(p []byte) (int, error) { return copy(p, r.b), nil }

func TestReaderAgreesWithEncodingCSV(t *testing.T) {
	rnd := rand.New(rand.NewSource(1))
	pieces := []string{"a", "é€", ",", `"`, "\n", " ", "", "12.5", ";", "\t", "long text, with commas", `\N`, `\.`}
	for range 2000 {
		var file bytes.Buffer
		w := csv.NewWriter(&file)
		width := 2 + rnd.Intn(4)
		var want [][]string
		for range rnd.Intn(8) {
			row := make([]string, width)
			for i := range row {
				for range rnd.Intn(4) {
					row[i] += pieces[rnd.Intn(len(pieces))]
				}
			}
			want = append(want, row)
			_ = w.Write(row)
		}
		w.Flush()

		theirs := csv.NewReader(bytes.NewReader(file.Bytes()))
		r := newReader(iotest.HalfReader(bytes.NewReader(file.Bytes())), comma)
		for n, row := range want {
			if _, err := theirs.Read(); err != nil {
				t.Fatalf("encoding/csv: %v", err)
			}
			rec, err := r.next()
			if err != nil || rec.len() != width {
				t.Fatalf("row %d: %v, %v in\n%s", n, rec.fieldsText(), err, file.String())
			}
			if got := rec.fieldsText(); fmt.Sprint(got) != fmt.Sprint(row) {
				t.Fatalf("row %d: %q, want %q in\n%s", n, got, row, file.String())
			}
			if line, _ := theirs.FieldPos(0); rec.line != line {
				t.Fatalf("row %d is on line %d, want %d in\n%s", n, rec.line, line, file.String())
			}
		}
		if _, err := r.next(); err != io.EOF {
			t.Fatalf("after the last row: %v", err)
		}
	}
}

func (rec record) fieldsText() []string {
	if rec.r == nil {
		return nil
	}
	out := make([]string, rec.len())
	for i := range out {
		out[i] = string(rec.field(i).Text)
	}
	return out
}

// Whatever the bytes, it ends, does not depend on how they arrive, and only
// fails with an error the user can read.
func FuzzReader(f *testing.F) {
	for _, seed := range []string{"a,b\n1,2\n", `"a""`, "\"\"\"\"\"\"", "\"a\"\r\r\n\"", ",,\n\",\n", "\xEF\xBB\xBF\"", "\"\r\n\r\"\n\r"} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, in string) {
		whole, err := readAll(strings.NewReader(in), comma)
		bytewise, err2 := readAll(iotest.OneByteReader(strings.NewReader(in)), comma)
		if fmt.Sprint(whole, err) != fmt.Sprint(bytewise, err2) {
			t.Errorf("%q: %v %v, and one byte at a time %v %v", in, whole, err, bytewise, err2)
		}
		var known *apperr.Error
		if err != nil && !errors.As(err, &known) {
			t.Errorf("%q: %v", in, err)
		}
	})
}
