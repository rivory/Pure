// Words PostgreSQL does not take as a table or column name without quotes.
const RESERVED = new Set(
  `all analyse analyze and any array as asc asymmetric authorization binary both
  case cast check collate collation column concurrently constraint create cross
  current_catalog current_date current_role current_schema current_time
  current_timestamp current_user default deferrable desc distinct do else end
  except false fetch for foreign freeze from full grant group having ilike in
  initially inner intersect into is isnull join lateral leading left like limit
  localtime localtimestamp natural not notnull null offset on only or order
  outer overlaps placing primary references returning right select session_user
  similar some symmetric system_user table tablesample then to trailing true
  union unique user using variadic verbose when where window with`.split(/\s+/),
)

// Whether a name is not itself in SQL without quotes.
export const needsQuotes = (name: string) =>
  !/^[a-z_][a-z0-9_$]*$/.test(name) || RESERVED.has(name)

// A name in double quotes.
export const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`

// A name as one writes it: quoted only when it must be.
export const sqlIdent = (name: string) =>
  needsQuotes(name) ? quoteIdent(name) : name
