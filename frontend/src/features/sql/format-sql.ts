// Tidies SQL: keywords in capitals, one clause per line, two spaces. The library
// is loaded on first use.

// What is left of a text when layout and letter case are put aside.
const essence = (sql: string) => sql.replace(/\s+/g, "").toLowerCase()

// The text formatted, with the white space around it as it was. It rejects when
// the formatter cannot read the SQL, or would change more than its layout.
export async function formatSql(sql: string): Promise<string> {
  const body = sql.trim()
  if (!body) return sql

  const { formatDialect, postgresql } = await import("sql-formatter")
  const formatted = formatDialect(body, {
    dialect: postgresql,
    keywordCase: "upper",
    tabWidth: 2,
  })
  if (essence(formatted) !== essence(body)) {
    throw new Error("formatting would change the SQL")
  }

  const start = sql.indexOf(body)
  return sql.slice(0, start) + formatted + sql.slice(start + body.length)
}
