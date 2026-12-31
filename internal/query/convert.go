package query

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

// maxBytea is how many bytes of a bytea value are sent to the screen. The rest
// is cut and marked with an ellipsis, so one large value cannot fill the memory
// of the window.
const maxBytea = 1024

// maxSafeInt is the largest integer a JavaScript number holds exactly.
const maxSafeInt = 1<<53 - 1

// Convert turns a value read by pgx (rows.Values) into one that crosses to the
// frontend as JSON without loss. oid is the type of the column, 0 if unknown; it
// tells a date from a timestamp, which pgx both gives as time.Time.
//
//   - null, bool and numbers stay as they are, except an integer beyond 2^53 and
//     a float that is NaN or infinite, which become text so that no digit is lost.
//   - numeric is text, so that 12345678901234567890.12 stays exact.
//   - uuid, inet, cidr and the like are text; dates and times are text in the
//     format PostgreSQL prints; timestamptz is ISO 8601 in UTC.
//   - json and jsonb are their compact text, not a nested value, so the grid
//     shows what the database holds.
//   - bytea is \x followed by hex. Past 1024 bytes it is cut, followed by an
//     ellipsis and the size of the whole value in bytes.
//   - an array is an array of converted values; a range is its text, as in [1,5).
func Convert(oid uint32, v any) any { return convert(oid, v, maxBytea) }

// convert is Convert with its own limit for bytea, 0 for none.
func convert(oid uint32, v any, limit int) any {
	switch x := v.(type) {
	case nil:
		return nil
	case bool, string:
		return x
	case int:
		return integer(int64(x))
	case int8:
		return int64(x)
	case int16:
		return int64(x)
	case int32:
		return int64(x)
	case int64:
		return integer(x)
	case uint8:
		return int64(x)
	case uint16:
		return int64(x)
	case uint32:
		return int64(x)
	case uint64:
		if x > maxSafeInt {
			return strconv.FormatUint(x, 10)
		}
		return int64(x)
	case float32:
		return float(float64(x), 32)
	case float64:
		return float(x, 64)
	case []byte:
		return byteaText(x, limit)
	case [16]byte:
		return uuidText(x)
	case time.Time:
		return timeText(oid, x)
	case pgtype.InfinityModifier:
		return x.String()
	case pgtype.Numeric:
		return numericText(x)
	case pgtype.Interval:
		return intervalText(x)
	case pgtype.Time:
		return timeOfDayText(x)
	case pgtype.Range[any]:
		return rangeText(x)
	case pgtype.Multirange[pgtype.Range[any]]:
		parts := make([]string, len(x))
		for i, r := range x {
			parts[i] = rangeText(r)
		}
		return "{" + strings.Join(parts, ",") + "}"
	case []any:
		out := make([]any, len(x))
		for i, e := range x {
			out[i] = convert(0, e, limit)
		}
		return out
	case map[string]any:
		return jsonText(x)
	case net.IP:
		return x.String()
	case netip.Prefix:
		return x.String()
	case netip.Addr:
		return x.String()
	case net.HardwareAddr:
		return x.String()
	case fmt.Stringer:
		return x.String()
	}
	// json arrays and scalars arrive as the types above ([]any, string, float64);
	// anything else is shown the way Go prints it, and never fails the query.
	if b, err := json.Marshal(v); err == nil {
		return string(b)
	}
	return fmt.Sprint(v)
}

func integer(n int64) any {
	if n > maxSafeInt || n < -maxSafeInt {
		return strconv.FormatInt(n, 10)
	}
	return n
}

func float(f float64, bits int) any {
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return strconv.FormatFloat(f, 'g', -1, bits)
	}
	return f
}

func byteaText(b []byte, limit int) string {
	if limit > 0 && len(b) > limit {
		return `\x` + hex.EncodeToString(b[:limit]) + "…" + strconv.Itoa(len(b))
	}
	return `\x` + hex.EncodeToString(b)
}

func uuidText(b [16]byte) string {
	h := hex.EncodeToString(b[:])
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

func timeText(oid uint32, t time.Time) string {
	switch oid {
	case pgtype.DateOID:
		return t.Format("2006-01-02")
	case pgtype.TimestampOID:
		return t.Format("2006-01-02 15:04:05.999999")
	}
	return t.UTC().Format(time.RFC3339Nano)
}

func timeOfDayText(t pgtype.Time) string {
	if !t.Valid {
		return ""
	}
	us := t.Microseconds
	s := fmt.Sprintf("%02d:%02d:%02d", us/3_600_000_000, us/60_000_000%60, us/1_000_000%60)
	if frac := us % 1_000_000; frac != 0 {
		s += strings.TrimRight(fmt.Sprintf(".%06d", frac), "0")
	}
	return s
}

func numericText(n pgtype.Numeric) any {
	if !n.Valid {
		return nil
	}
	b, err := n.MarshalJSON()
	if err != nil {
		return fmt.Sprint(n)
	}
	return strings.Trim(string(b), `"`)
}

// intervalText prints an interval the way PostgreSQL does by default.
func intervalText(iv pgtype.Interval) any {
	if !iv.Valid {
		return nil
	}
	var parts []string
	if years := iv.Months / 12; years != 0 {
		parts = append(parts, plural(int64(years), "year"))
	}
	if months := iv.Months % 12; months != 0 {
		parts = append(parts, plural(int64(months), "mon"))
	}
	if iv.Days != 0 {
		parts = append(parts, plural(int64(iv.Days), "day"))
	}
	if iv.Microseconds != 0 || len(parts) == 0 {
		us := iv.Microseconds
		sign := ""
		if us < 0 {
			sign, us = "-", -us
		}
		clock := fmt.Sprintf("%s%02d:%02d:%02d", sign, us/3_600_000_000, us/60_000_000%60, us/1_000_000%60)
		if frac := us % 1_000_000; frac != 0 {
			clock += strings.TrimRight(fmt.Sprintf(".%06d", frac), "0")
		}
		parts = append(parts, clock)
	}
	return strings.Join(parts, " ")
}

func plural(n int64, unit string) string {
	if n == 1 || n == -1 {
		return fmt.Sprintf("%d %s", n, unit)
	}
	return fmt.Sprintf("%d %ss", n, unit)
}

// rangeText prints a range as PostgreSQL does: [1,5), (,3] or empty.
func rangeText(r pgtype.Range[any]) string {
	if !r.Valid {
		return ""
	}
	if r.LowerType == pgtype.Empty {
		return "empty"
	}
	open, closeB := "[", "]"
	if r.LowerType == pgtype.Exclusive || r.LowerType == pgtype.Unbounded {
		open = "("
	}
	if r.UpperType == pgtype.Exclusive || r.UpperType == pgtype.Unbounded {
		closeB = ")"
	}
	return open + bound(r.Lower, r.LowerType) + "," + bound(r.Upper, r.UpperType) + closeB
}

func bound(v any, t pgtype.BoundType) string {
	if t == pgtype.Unbounded {
		return ""
	}
	switch c := Convert(0, v).(type) {
	case string:
		return c
	default:
		return fmt.Sprint(c)
	}
}

func jsonText(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return fmt.Sprint(v)
	}
	return string(b)
}
