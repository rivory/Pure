package query

import "testing"

func TestMaskSecrets(t *testing.T) {
	for in, want := range map[string]string{
		"create role a password 'hunter2'":                 "create role a password '***'",
		"ALTER USER a ENCRYPTED PASSWORD E'a\\'b' LOGIN":   "ALTER USER a ENCRYPTED PASSWORD '***' LOGIN",
		"alter role a with password $x$ s3 $x$;":           "alter role a with password '***';",
		"select dblink('host=h password=s3 user=u', 'q')":  "select dblink('host=h password=*** user=u', 'q')",
		"options (user 'u', password 'p''q')":              "options (user 'u', password '***')",
		"select password from users where id = 1":          "select password from users where id = 1",
		"update users set password = 'x' where name = 'y'": "update users set password = 'x' where name = 'y'",
		"update users set password='x'":                    "update users set password='x'",
		"select dblink('host=h password=''a b'' user=u')":  "select dblink('host=h password=*** user=u')",
	} {
		if got := MaskSecrets(in); got != want {
			t.Errorf("MaskSecrets(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestOnlyTransactionControl(t *testing.T) {
	for sql, want := range map[string]bool{
		"BEGIN": true, "commit": true, "-- note\nrollback;": true,
		"begin; select 1; commit": false, "select 1": false,
	} {
		if got := OnlyTransactionControl(sql); got != want {
			t.Errorf("%q = %v, want %v", sql, got, want)
		}
	}
}
