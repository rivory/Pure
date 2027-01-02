package csvimport

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"pureSQL/internal/apperr"
)

// File is a file the user chose, as it was then.
type File struct {
	Path     string
	Name     string
	Size     int64
	modified time.Time
}

const (
	// sampleSize is how much of a file is read to guess its encoding, and
	// guessSize how much of that to guess the rest.
	sampleSize = 1 << 20
	guessSize  = 1 << 16
	guessRows  = 100

	previewRows = 20
	// previewValue is how many characters of a value are shown.
	previewValue = 200
)

// Choose looks at a file and guesses how to read it.
func Choose(path string) (File, Options, error) {
	f, err := os.Open(path)
	if err != nil {
		return File{}, Options{}, fileError(err)
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return File{}, Options{}, fileError(err)
	}
	if !info.Mode().IsRegular() {
		return File{}, Options{}, invalid("That is not a file that can be imported.")
	}

	sample := make([]byte, sampleSize)
	n, err := io.ReadFull(f, sample)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return File{}, Options{}, fileError(err)
	}
	o, err := guess(sample[:n], int64(n) == info.Size())
	if err != nil {
		return File{}, Options{}, err
	}
	return File{Path: path, Name: filepath.Base(path), Size: info.Size(), modified: info.ModTime()}, o, nil
}

// open opens the file again, if it is still what was chosen.
func (f File) open() (*os.File, error) {
	file, err := os.Open(f.Path)
	if err != nil {
		return nil, fileError(err)
	}
	info, err := file.Stat()
	if err != nil {
		_ = file.Close()
		return nil, fileError(err)
	}
	if info.Size() != f.Size || !info.ModTime().Equal(f.modified) {
		_ = file.Close()
		return nil, apperr.New(apperr.CodeConflict, "The file changed since it was chosen. Choose it again.")
	}
	return file, nil
}

// guess tells how the file that starts with sample is to be read. whole says
// that there is no more of it.
func guess(sample []byte, whole bool) (Options, error) {
	o := Options{Separator: ",", Encoding: UTF8, Null: NullUnquoted}
	switch {
	case bytes.HasPrefix(sample, []byte{0xFF, 0xFE}), bytes.HasPrefix(sample, []byte{0xFE, 0xFF}):
		o.Encoding = UTF16
	case bytes.IndexByte(sample, 0) >= 0:
		return o, invalid("This is not a text file. If it is a spreadsheet, save it as CSV first.")
	case !utf8.Valid(wholeRunes(sample, whole)):
		o.Encoding = Windows1252
	}
	if len(bytes.TrimSpace(bytes.TrimPrefix(sample, utf8BOM))) == 0 && whole {
		return o, invalid("This file is empty.")
	}

	if len(sample) > guessSize {
		sample, whole = sample[:guessSize], false
	}
	best := 0.0
	var rows [][]string
	for _, separator := range separators {
		try := o
		try.Separator = string(separator)
		got, clean := guessedRows(sample, whole, try)
		if share := sameWidth(got, clean); share > best {
			best, o.Separator, rows = share, try.Separator, got
		}
	}
	if rows == nil { // one column
		rows, _ = guessedRows(sample, whole, o)
	}
	o.Header = len(rows) > 0 && looksLikeNames(rows[0])
	return o, nil
}

// wholeRunes leaves out a character cut at the end of a sample.
func wholeRunes(b []byte, whole bool) []byte {
	if whole {
		return b
	}
	for i := 1; i <= utf8.UTFMax && i <= len(b); i++ {
		if last := b[len(b)-i:]; utf8.RuneStart(last[0]) {
			if !utf8.FullRune(last) {
				return b[:len(b)-i]
			}
			break
		}
	}
	return b
}

// guessedRows reads the first rows of a sample. clean is false when the quotes
// do not fit.
func guessedRows(sample []byte, whole bool, o Options) (rows [][]string, clean bool) {
	r := newReader(bytes.NewReader(sample), o)
	r.lenient = true
	for len(rows) < guessRows {
		rec, err := r.next()
		if errors.Is(err, io.EOF) {
			if !whole && len(rows) > 1 {
				rows = rows[:len(rows)-1] // cut by the end of the sample
			}
			return rows, true
		}
		if err != nil {
			// A quoted value longer than the sample is not a mistake.
			return rows, !whole && r.at == r.end
		}
		row := make([]string, rec.len())
		for i := range row {
			row[i] = string(rec.field(i).Text)
		}
		rows = append(rows, row)
	}
	return rows, true
}

// sameWidth is the share of the rows that have the most common number of
// values, 0 when that is one.
func sameWidth(rows [][]string, clean bool) float64 {
	widths := map[int]int{}
	most := 0
	for _, row := range rows {
		widths[len(row)]++
		if n := len(row); widths[n] > widths[most] || widths[n] == widths[most] && n > most {
			most = n
		}
	}
	if most < 2 {
		return 0
	}
	share := float64(widths[most]) / float64(len(rows))
	if !clean {
		share /= 2
	}
	return share
}

// looksLikeNames: every value is there, differs from the others and does not
// start as a number or a date does.
func looksLikeNames(row []string) bool {
	seen := map[string]bool{}
	for _, v := range row {
		v = strings.ToLower(strings.TrimSpace(v))
		if v == "" || seen[v] || v == "true" || v == "false" || v == "null" {
			return false
		}
		if first := strings.TrimLeft(v, "+-."); first != "" && first[0] >= '0' && first[0] <= '9' {
			return false
		}
		seen[v] = true
	}
	return true
}

// Preview is the start of a file as it would be read.
type Preview struct {
	// Columns are the names in the file, or "Column 1" and so on.
	Columns []string `json:"columns"`
	// Rows are the first rows. A nil value is NULL, and a long one is cut.
	Rows [][]*string `json:"rows"`
	// Problem is why the rows after these cannot be read.
	Problem string `json:"problem,omitempty"`
}

// ReadPreview reads the first rows of a file.
func ReadPreview(file File, o Options) (Preview, error) {
	out := Preview{Columns: []string{}, Rows: [][]*string{}}
	if err := o.check(); err != nil {
		return out, err
	}
	f, err := file.open()
	if err != nil {
		return out, err
	}
	defer f.Close()

	r := newReader(f, o)
	for len(out.Rows) < previewRows {
		rec, err := r.next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			out.Problem = apperr.From(err).Message
			break
		}
		if len(out.Columns) == 0 {
			for i := range rec.len() {
				name := fmt.Sprintf("Column %d", i+1)
				if text := strings.TrimSpace(string(rec.field(i).Text)); o.Header && text != "" {
					name = shorten(text, previewValue)
				}
				out.Columns = append(out.Columns, name)
			}
			if o.Header {
				continue
			}
		}
		row := make([]*string, rec.len())
		for i := range row {
			if f := rec.field(i); !o.isNull(f) {
				text := shorten(string(f.Text), previewValue)
				row[i] = &text
			}
		}
		out.Rows = append(out.Rows, row)
	}
	return out, nil
}

// shorten cuts a text to n characters.
func shorten(s string, n int) string {
	at := 0
	for i := range s {
		if at == n {
			return s[:i] + "…"
		}
		at++
	}
	return s
}
