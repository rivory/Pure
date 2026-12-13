package query

import (
	"math"
	"math/big"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestConvert(t *testing.T) {
	ts := time.Date(2024, 3, 9, 14, 5, 6, 123456000, time.FixedZone("x", 3600))
	cases := []struct {
		name string
		oid  uint32
		in   any
		want any
	}{
		{"null", 0, nil, nil},
		{"bool", 0, true, true},
		{"text", 0, "é;", "é;"},
		{"int4", 0, int32(-7), int64(-7)},
		{"safe bigint", 0, int64(1 << 40), int64(1 << 40)},
		{"unsafe bigint is text", 0, int64(9007199254740993), "9007199254740993"},
		{"unsafe negative bigint", 0, int64(-9007199254740993), "-9007199254740993"},
		{"float", 0, 1.5, 1.5},
		{"NaN", 0, math.NaN(), "NaN"},
		{"Infinity", 0, math.Inf(1), "+Inf"},
		{"uuid", 0, [16]byte{0xa0, 0xee, 0xbc, 0x99, 0x9c, 0x0b, 0x4e, 0xf8, 0xbb, 0x6d, 0x6b, 0xb9, 0xbd, 0x38, 0x0a, 0x11}, "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"},
		{"numeric stays exact", 0, pgtype.Numeric{Int: big.NewInt(1234567890123456789), Exp: -2, Valid: true}, "12345678901234567.89"},
		{"numeric NaN", 0, pgtype.Numeric{NaN: true, Valid: true}, "NaN"},
		{"timestamptz in UTC", pgtype.TimestamptzOID, ts, "2024-03-09T13:05:06.123456Z"},
		{"timestamp without zone", pgtype.TimestampOID, time.Date(2024, 3, 9, 14, 5, 6, 0, time.UTC), "2024-03-09 14:05:06"},
		{"date", pgtype.DateOID, time.Date(2024, 3, 9, 0, 0, 0, 0, time.UTC), "2024-03-09"},
		{"time of day", 0, pgtype.Time{Microseconds: 3_723_500_000, Valid: true}, "01:02:03.5"},
		{"infinity", 0, pgtype.Infinity, "infinity"},
		{"interval", 0, pgtype.Interval{Months: 14, Days: 3, Microseconds: 4_000_000, Valid: true}, "1 year 2 mons 3 days 00:00:04"},
		{"zero interval", 0, pgtype.Interval{Valid: true}, "00:00:00"},
		{"negative interval", 0, pgtype.Interval{Microseconds: -90_000_000, Valid: true}, "-00:01:30"},
		{"bytea", 0, []byte{0, 255, 16}, `\x00ff10`},
		{"json object is compact text", 0, map[string]any{"a": []any{1.0, "x"}}, `{"a":[1,"x"]}`},
		{"array converts its elements", 0, []any{int64(1), nil, int64(1 << 60)}, []any{int64(1), nil, "1152921504606846976"}},
		{"range", 0, pgtype.Range[any]{Lower: int32(1), Upper: int32(5), LowerType: pgtype.Inclusive, UpperType: pgtype.Exclusive, Valid: true}, "[1,5)"},
		{"open range", 0, pgtype.Range[any]{Upper: int32(3), LowerType: pgtype.Unbounded, UpperType: pgtype.Inclusive, Valid: true}, "(,3]"},
		{"empty range", 0, pgtype.Range[any]{LowerType: pgtype.Empty, UpperType: pgtype.Empty, Valid: true}, "empty"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := Convert(tc.oid, tc.in); !reflect.DeepEqual(got, tc.want) {
				t.Errorf("Convert(%v) = %#v, want %#v", tc.in, got, tc.want)
			}
		})
	}
}

func TestConvertCutsALargeBytea(t *testing.T) {
	got := Convert(0, make([]byte, maxBytea+10)).(string)
	end := "…" + strconv.Itoa(maxBytea+10)
	if want := 2 + 2*maxBytea + len(end); len(got) != want || !strings.HasSuffix(got, end) {
		t.Errorf("len = %d, want %d ending with %q", len(got), want, end)
	}
}

func TestConvertNeverFailsOnAnUnknownType(t *testing.T) {
	type odd struct{ X chan int }
	if got := Convert(0, odd{}); got == nil {
		t.Error("an unknown type gave nil")
	}
}
