// Package csvimport reads a CSV file and copies it into a table that exists. The
// file is read as it is sent, so its size does not matter, and all of it is
// written in one transaction, or nothing is.
package csvimport

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"unicode/utf8"

	"pureSQL/internal/apperr"

	"golang.org/x/text/encoding/charmap"
	"golang.org/x/text/encoding/unicode"
)

// The encodings a file can have. UTF-16 is told from its byte order mark.
const (
	UTF8        = "utf-8"
	UTF16       = "utf-16"
	Windows1252 = "windows-1252"
)

// What is read as NULL.
const (
	// NullUnquoted: an empty value, but not "", which is an empty text. It is
	// what COPY does, and what the exports of this application write.
	NullUnquoted = "unquoted"
	// NullEmpty: an empty value, quoted or not.
	NullEmpty = "empty"
	// NullWord: the word NULL without quotes. An empty value is an empty text.
	NullWord = "word"
)

// Options is how a file is read.
type Options struct {
	// Separator is the character between two values.
	Separator string `json:"separator"`
	Encoding  string `json:"encoding"`
	// Header: the first line has the names of the columns.
	Header bool   `json:"header"`
	Null   string `json:"null"`
}

// separators in the order they are believed when more than one fits: a comma is
// also in numbers and in texts.
const separators = "\t;|,"

func (o Options) check() error {
	known := len(o.Separator) == 1 && bytes.Contains([]byte(separators), []byte(o.Separator)) &&
		(o.Encoding == UTF8 || o.Encoding == UTF16 || o.Encoding == Windows1252) &&
		(o.Null == NullUnquoted || o.Null == NullEmpty || o.Null == NullWord)
	if !known {
		return invalid("These options are not known.")
	}
	return nil
}

func (o Options) isNull(f Field) bool {
	switch {
	case f.Quoted:
		return o.Null == NullEmpty && len(f.Text) == 0
	case o.Null == NullWord:
		return string(f.Text) == "NULL"
	}
	return len(f.Text) == 0
}

// maxRecord bounds one line of values. A quote that is never closed would
// otherwise take the rest of the file into memory.
const maxRecord = 64 << 20

// Field is one value. Encoding/csv does not say whether it was quoted, which is
// why this package has its own reader.
type Field struct {
	Text   []byte
	Quoted bool
}

// reader cuts a file into records. A record ends at LF, CRLF or CR, but not
// inside quotes. A quote is only special at the start of a value, so 5" is text.
type reader struct {
	src       io.Reader
	separator byte

	chunk    []byte
	at, end  int
	line     int  // of the next byte, from 1
	cr       bool // the last byte was a CR: a LF now belongs to it
	text     []byte
	fields   []mark
	width    int
	lenient  bool // for a guess: any width and any bytes
	startsAt int
}

type mark struct {
	end    int
	quoted bool
}

// record is valid until the next one is read.
type record struct {
	line int // of the file, where it starts
	r    *reader
}

func (rec record) len() int { return len(rec.r.fields) }

func (rec record) field(i int) Field {
	from := 0
	if i > 0 {
		from = rec.r.fields[i-1].end
	}
	m := rec.r.fields[i]
	return Field{Text: rec.r.text[from:m.end], Quoted: m.quoted}
}

// newReader reads src from its start, mark of byte order included.
func newReader(src io.Reader, o Options) *reader {
	switch o.Encoding {
	case UTF16:
		src = unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewDecoder().Reader(src)
	case Windows1252:
		src = charmap.Windows1252.NewDecoder().Reader(src)
	default:
		b := bufio.NewReader(src)
		if start, _ := b.Peek(len(utf8BOM)); bytes.Equal(start, utf8BOM) {
			_, _ = b.Discard(len(utf8BOM))
		}
		src = b
	}
	return &reader{src: src, separator: o.Separator[0], chunk: make([]byte, 1<<16), line: 1}
}

var utf8BOM = []byte{0xEF, 0xBB, 0xBF}

// next returns the next record, or io.EOF. Empty lines are left out, unless the
// file has one column: there they are values.
func (r *reader) next() (record, error) {
	for {
		if err := r.read(); err != nil {
			return record{}, err
		}
		n := len(r.fields)
		if n == 1 && len(r.text) == 0 && !r.fields[0].quoted && r.width != 1 {
			continue
		}
		if r.width == 0 {
			r.width = n
		}
		if !r.lenient {
			if err := r.checkRecord(n); err != nil {
				return record{}, err
			}
		}
		return record{line: r.startsAt, r: r}, nil
	}
}

func (r *reader) checkRecord(n int) error {
	switch {
	case !utf8.Valid(r.text):
		return invalid(fmt.Sprintf("Line %d is not UTF-8 text. Choose another encoding, such as Windows-1252.", r.startsAt))
	case bytes.IndexByte(r.text, 0) >= 0:
		return invalid(fmt.Sprintf("Line %d has a zero byte, which a database text cannot hold. Check the encoding.", r.startsAt))
	case n != r.width:
		return invalid(fmt.Sprintf("Line %d has %s, and the first line has %d. Check the separator and the quotes.",
			r.startsAt, count(n, "value"), r.width))
	}
	return nil
}

const (
	atStart = iota // of a value
	plain
	inQuotes
	afterQuote // closed, or the first of a doubled one
)

func (r *reader) read() error {
	r.text, r.fields, r.startsAt = r.text[:0], r.fields[:0], r.line
	state, opened, some := atStart, 0, false
	endField := func(quoted bool) { r.fields = append(r.fields, mark{len(r.text), quoted}) }

	for {
		if r.at == r.end {
			err := r.fill()
			if errors.Is(err, io.EOF) {
				if state == inQuotes {
					return invalid(fmt.Sprintf("The quote opened on line %d is never closed.", opened))
				}
				if !some {
					return io.EOF
				}
				endField(state == afterQuote)
				return nil
			}
			if err != nil {
				return err
			}
		}
		rest := r.chunk[r.at:r.end]

		if state == inQuotes {
			i := bytes.IndexByte(rest, '"')
			if i >= 0 {
				rest = rest[:i]
			}
			r.text = append(r.text, rest...)
			r.countLines(rest)
			r.at += len(rest)
			if i >= 0 {
				r.at++
				r.cr = false
				state = afterQuote
			}
			if len(r.text) > maxRecord {
				return tooLong(opened)
			}
			continue
		}

		c := rest[0]
		if r.cr {
			r.cr = false
			if c == '\n' {
				r.at++
				continue
			}
		}
		some = true

		switch {
		case state == atStart && c == '"':
			state, opened = inQuotes, r.line
			r.at++
		case state == afterQuote && c == '"':
			r.text = append(r.text, '"')
			state = inQuotes
			r.at++
		case c == r.separator:
			endField(state == afterQuote)
			state = atStart
			r.at++
		case c == '\n' || c == '\r':
			endField(state == afterQuote)
			r.cr = c == '\r'
			r.line++
			r.at++
			return nil
		case state == afterQuote:
			return invalid(fmt.Sprintf("Line %d has text after a closing quote. A quote inside a quoted value is written twice.", r.line))
		default:
			state = plain
			n := 1
			for n < len(rest) && rest[n] != r.separator && rest[n] != '\n' && rest[n] != '\r' {
				n++
			}
			r.text = append(r.text, rest[:n]...)
			r.at += n
			if len(r.text) > maxRecord {
				return tooLong(r.startsAt)
			}
		}
	}
}

// countLines follows the line number through the text of a quoted value.
func (r *reader) countLines(text []byte) {
	if len(text) == 0 {
		return
	}
	r.line += bytes.Count(text, []byte{'\n'})
	if r.cr && text[0] == '\n' {
		r.line--
	}
	if bytes.IndexByte(text, '\r') >= 0 {
		r.line += bytes.Count(text, []byte{'\r'}) - bytes.Count(text, []byte("\r\n"))
	}
	r.cr = text[len(text)-1] == '\r'
}

func (r *reader) fill() error {
	for {
		n, err := r.src.Read(r.chunk)
		r.at, r.end = 0, n
		if n > 0 {
			return nil // an error comes again with the next read
		}
		if errors.Is(err, io.EOF) {
			return io.EOF
		}
		if err != nil {
			return fileError(err)
		}
	}
}

func tooLong(line int) error {
	return invalid(fmt.Sprintf("The line that starts at %d is longer than 64 MB. A closing quote may be missing.", line))
}

func invalid(message string) error { return apperr.New(apperr.CodeValidation, message) }

// fileError says why the file cannot be read, without its path.
func fileError(err error) error {
	if err == nil {
		return nil
	}
	var path *fs.PathError
	if errors.As(err, &path) {
		err = path.Err
	}
	return apperr.New(apperr.CodeInternal, "The file could not be read: "+err.Error()+".")
}

func count(n int, noun string) string {
	if n == 1 {
		return "1 " + noun
	}
	return fmt.Sprintf("%d %ss", n, noun)
}
