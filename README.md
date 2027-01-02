<div align="center">

# pureSQL

**A desktop SQL client for PostgreSQL, built with [Wails](https://wails.io) (Go and React).**

[![CI](https://github.com/rivory/Pure/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/rivory/Pure/actions/workflows/ci.yml)
![Go](https://img.shields.io/badge/go-1.26%2B-00ADD8?logo=go&logoColor=white)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
![Status](https://img.shields.io/badge/status-in%20development-orange)

</div>

---

## What it is

pureSQL connects to a PostgreSQL server, shows its schemas and tables, and runs SQL in tabs. Each tab has its own database session, so a transaction can span several runs. The Go side keeps the connections, passwords and sessions; the React side is the window.

- **PostgreSQL only.** No other database is supported.
- **No AI yet.** The Ask AI switch is shown and disabled. The [build plan](docs/build-plan.md) describes the phases.
- **Guards, not a security boundary.** Confirmations for bulk writes help avoid mistakes. What a session may do is decided by the database role it connects as.
- **Passwords stay out of files, logs and the window.** A saved password goes to the system keychain; otherwise it is kept in memory for the session.

## Install

There is no release build yet, so build from source.

|                    |                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| **Go**             | 1.26 or newer (`go.mod`)                                                                       |
| **Wails CLI**      | v2.17.1, the version in `go.mod`                                                               |
| **Node.js**        | 22 (CI). The frontend tests need 22.19 or newer                                                |
| **Platforms**      | macOS, Windows and Linux (CI builds all three)                                                 |
| **Linux packages** | `build-essential pkg-config libgtk-3-dev libwebkit2gtk-4.1-dev`; build with `-tags webkit2_41` |

```sh
git clone https://github.com/rivory/Pure.git
cd Pure
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1
cd frontend && npm ci && cd ..
wails dev                             # run in development mode
```

`wails build` writes a packaged app to `build/bin/`. The Go package embeds `frontend/dist`, so `go test` and `go vet` need that directory; `scripts/check.sh` creates a placeholder for it.

## Usage

### Connecting

Welcome opens when no connection is saved. Paste a `postgres://` URL, or fill in host, port, user, password and database. The connection is tested before it is saved. Advanced holds:

- **SSL mode**: automatic (prefer for a local host, require otherwise), disable, prefer, require, verify-ca or verify-full. The verify modes take a root certificate, or the system's trusted certificates.
- **Save the password**: offered only when the computer has a keychain.
- **Production** and **Read only** (recommended for production): a production connection asks before running anything that is not a read; a read-only one starts its sessions read only, which SQL can still turn off.
- **Statement timeout** (under Advanced): stops a statement of a query tab after that many seconds.

- **Connect through an SSH tunnel** (under Advanced): host, port and user of the SSH server, and how to sign in: the SSH agent (macOS and Linux), a private key with or without a passphrase, or a password.

A saved connection whose password is unknown asks for it when activated. The Connections window can search, test, edit and duplicate them; a copy keeps the saved secrets. The form can test what is typed before you save it.

About the SSH tunnel:

- The SSH server looks up the database host, so `localhost` means the SSH server itself. TLS runs from pureSQL to the database, and verify-full still checks the name of the database host.
- The first connection to a server shows the fingerprint of its key, and nothing is sent before you trust it. Keys are read from `~/.ssh/known_hosts` and from a `known_hosts` file in the app's data folder; pureSQL only writes to its own. A key that changed is refused, with the file and the line to check.
- The SSH password or passphrase is kept like the database password, and dropped when the SSH settings change.
- Not supported: `~/.ssh/config`, jump hosts, and the SSH agent on Windows.

### Browsing the schema

The **Schema** tab of the sidebar shows the tables and views of one schema, then its functions, sequences and enum types. Choose the database and the schema in the selects; the filter searches the chosen schema, by table, column or object name. The **⋯** menu refreshes the structure and shows system schemas. Double-click a table, or press Enter, to open a tab with `select * from "schema"."table" limit 100;` and run it.

The structure button on a table, its right-click menu or Alt+Enter opens a **structure** tab: columns, links, indexes, constraints and the `CREATE TABLE` rebuilt from the catalog, with a copy button. For a view or a materialized view it shows the definition and the `CREATE VIEW` or `CREATE MATERIALIZED VIEW`. **Cmd/Ctrl+P** also finds the tables and views of the current database by name or by column; Enter opens the rows, Alt+Enter the structure.

### Relations

**Show on map**, in a structure tab, in the right-click menu of a table or in the commands (Cmd/Ctrl+Shift+P), shows how tables link through their foreign keys. **Map** draws up to 40 linked tables: point at a table to light up its links, click a table or a link for its details, or move with the arrow keys. **Find a path** gives the shortest way between two tables and the `JOIN` of the whole path; in a larger database the map draws only that path. **One table** puts a table between those it points to and those that point to it: click one to move there, or search for it by name. **List** has every foreign key with its delete rule and whether an index covers it. The details of a link warn about a missing index and open the `JOIN` of its two tables in the editor, without running it.

### Running SQL

- Cmd/Ctrl+Enter runs the statement at the cursor, or the selection. Cmd/Ctrl+Shift+Enter runs the selection, or the whole script.
- A script stops at the first error. The error is underlined in the editor, and the result card offers "Go to line".
- An `UPDATE` or `DELETE` without `WHERE`, a `TRUNCATE` or a `DROP` asks for confirmation first and lists the statements.
- Press **Begin**, or run `BEGIN`, to open a transaction. While one is open, the tab shows **Commit** and **Rollback**, how many statements ran and for how long, and a list of everything run in it. Closing the tab asks first and rolls back. A commit is final.
- Completion offers tables, columns, aliases and schemas. **Format** (or the "Format query" command) tidies the SQL with `sql-formatter`, and leaves the text alone if the result would differ beyond spacing and letter case.
- Tabs and their text are kept across restarts. Results are not.
- Every run is kept in the connection's history, the last 1,000, listed in the **History** tab of the sidebar. Opening one starts a new tab and runs nothing. The password of a role (`PASSWORD '...'`) and of a connection string (`password=...`) are masked.
- **Cmd/Ctrl+S** saves a query under a name for its connection, and writes back to it afterwards. Find it in the **Saved** tab of the sidebar or with **Cmd/Ctrl+P**; there, F2 or the pencil renames it and the bin deletes it. A rename and a delete can be undone from the message that follows.

### Reading a plan

- **Explain** (or the "Explain query" command) shows the plan of the selection, or of the statement at the cursor, without running it. It shares the result area with the rows, under **Plan**.
- **Run with ANALYZE** runs the statement and shows the rows, the time and the share of each step, with the slowest one marked. What it writes is rolled back, also inside your own open transaction. Sequences and effects outside the database are not, so a statement that writes asks first.
- **Copy JSON** copies the whole plan as the server sent it. Running an `EXPLAIN` you typed shows its rows as usual; there, `EXPLAIN ANALYZE` of a write is not rolled back.

### Results

- The first 500 rows come with the run; later pages are read from the server (25 to 500 rows per page).
- Right-click a cell and choose **Filter by this value** or **Exclude this value**: the condition is added to the `WHERE` in the editor and the query runs again, so the whole table is filtered, not only the rows on screen. Undo in the editor takes it back. The conditions of the query are listed above the rows, those you wrote too, and each can be removed there. It works for a `SELECT` from one table or view; excluding a value keeps the rows with `NULL`.
- Click a column header to sort ascending, then descending, then the server's order. The rows are sorted in Go, so the query does not run again.
- Columns resize by dragging the edge of their header; double-click it to fit. **Expand** shows a long value in full.
- **Find** searches every row kept, not only the page on screen. Enter and Shift+Enter step through the matches.
- Select rows with click, Shift+click and Cmd/Ctrl+click. **Copy** writes the selection or the whole result as CSV, JSON or `INSERT` statements; Cmd/Ctrl+C copies the selection as tab-separated text.
- **Export** (Cmd/Ctrl+E) writes the result or the selected rows to a file as CSV, JSON or `INSERT` statements. When a result was cut at the cap, **All rows** runs the query again in a read-only transaction and writes everything; the tab is busy until it ends. CSV files are UTF-8, and values that look like formulas are written as they are: take care when opening untrusted data in a spreadsheet.
- Right-click a result to copy a value, a row, a row as SQL or a column name.
- **Edit** a cell with a double-click or F2: Enter stages the change, Esc leaves it, Tab goes on to the next cell. Right-click for **Set NULL** and **Delete row**; the Delete key deletes the selected rows. Nothing is written until you press **Review** (Cmd/Ctrl+S in the results), which shows each value before and after, and **Apply**, which writes all of it in one transaction or nothing. If someone else changed a row meanwhile, nothing is written. When deleting a row also changes linked rows in other tables, the review names them. An applied change cannot be undone.
- **Add row**, above the results, puts a new row under the others, and **Duplicate row** in the right-click menu starts it from a row without its key. A cell left alone says what it will get: **default** for the default of the column, **required** when the column needs a value, **auto** when the database fills it in. That is not the same as NULL or an empty text. New rows are reviewed and applied with the other changes; if the database refuses one, the review says which and why. After that the new rows are selected in the results, or you are told that the query does not return them.
- Only a plain `SELECT` from one table with its primary key can be edited, outside an open transaction. Double-click a cell of another result to read why it cannot.
- Results are capped at 50,000 rows and 64 MB in total. Server notices appear under **Messages**. Cancel stops a run; if the connection drops, **Reconnect** opens a new session.

### Importing a CSV file

**Import CSV** (the File menu on macOS, or Cmd/Ctrl+Shift+P) copies a file into a table that exists.

- The separator (comma, semicolon, tab or bar), the encoding (UTF-8, UTF-16 with its byte order mark, Windows-1252) and the line of names are guessed, and can be changed. The first rows are shown as they will be read.
- An empty value is NULL and `""` is an empty text, as in the files pureSQL exports. You can also read every empty value, or the word `NULL`, as NULL.
- Columns are matched by name, whatever the case, spaces and underscores; each can go elsewhere or be skipped. A column that is not in the file gets its default. Generated columns and `GENERATED ALWAYS AS IDENTITY` columns cannot be imported.
- All of it is written in one transaction, or nothing is. An error gives the line of the file, and the column and the value when PostgreSQL names them; a missing foreign key is reported without a line. Cancelling leaves no row.
- The file is never loaded in memory, and the statement timeout of the connection does not apply. You can hide the window and keep working.
- Numbers that come from the file do not move a sequence on, so a later `INSERT` can hit one that is taken: the form warns about it, and about triggers.
- Not possible: a read-only connection, a view, and a table whose row-level security applies to your user. A production connection asks first.
- Not built: creating a table from a file, and skipping rows that are there already.

### Dumping a database

**Connection > Dump Database…** in the macOS menu bar, or **Dump database** in the commands (Cmd/Ctrl+Shift+P), writes the database of the tab on screen to a file: the whole of it, some schemas or some tables, with the structure, the data or both, as SQL or as a compressed archive for `pg_restore`. The end of the dump shows the command that restores the file; add `--host` and `--username` to it for a server that is not the local one.

- **It runs your own `pg_dump`**, which has to be at least as new as the server. pureSQL looks in the `PATH`, Homebrew, Postgres.app and the usual places of Linux and Windows, and takes the one of the server's version first. Without one it says which version is needed and how to install it; **Choose…** picks another.
- **SQL needs a `pg_dump` with the latest security fixes**: 18.7, 17.11, 16.15, 15.19, 14.24, or any 19. `psql` runs more than SQL, and with older versions a hostile server could hide commands for your computer in a dump ([CVE-2025-8714](https://www.postgresql.org/support/security/CVE-2025-8714/), [CVE-2026-18408](https://www.postgresql.org/support/security/CVE-2026-18408/), and [CVE-2026-116318](https://www.postgresql.org/support/security/CVE-2026-116318/) for version 18). pureSQL takes a fixed one before any other, and without one it says how to install it and offers the archive, which `pg_restore` reads without `psql`. An old `pg_dump` has other holes ([CVE-2026-19385](https://www.postgresql.org/support/security/CVE-2026-19385/)), so use it only on servers you trust. In any format, a restore runs the SQL of the dump: restore only what you trust.
- The restore command uses the programs next to that `pg_dump`. There is none when the `psql` there is too old or, on Windows, when the path of the file has a character that a terminal would act on, such as `$` or `%`. In PowerShell, put `&` before a command that starts with a quote.
- The dump goes through the SSH tunnel and checks the certificate like any other use of the connection. With verify-full and no root certificate, `pg_dump` 16 or newer is needed; with verify-ca, a root certificate is.
- The password is never in the arguments of `pg_dump`: it is in a file that only you can read, deleted when the dump ends. While a dump goes through an SSH tunnel, a port of this computer leads to the database, which still asks for the password.
- A dump only reads, so read-only and production connections can be dumped. Only you can read the file. A dump that fails or is cancelled leaves no file, and a file it was to replace stays as it was.
- A dump of some tables does not hold what they depend on: types, functions, linked tables. Partitions come with their table.
- Restoring from the app is not supported yet.

### Keyboard shortcuts

Cmd is the modifier on macOS, Ctrl elsewhere.

| Shortcut             | Action                                                      |
| -------------------- | ----------------------------------------------------------- |
| Cmd/Ctrl+P           | Search tables, saved queries and history (`>` for commands) |
| Cmd/Ctrl+Shift+P     | Commands                                                    |
| Delete               | In the results: stage the deletion of the selected rows     |
| Cmd/Ctrl+S           | Save the query; in the results, review the staged changes   |
| F2                   | Edit the selected cell; in a list, rename the saved query   |
| Cmd/Ctrl+Shift+S     | Save it under another name                                  |
| Shift+Alt+F          | Format SQL (in the editor)                                  |
| Cmd/Ctrl+,           | Settings (theme, motion)                                    |
| Cmd/Ctrl+B           | Show or hide the sidebar                                    |
| Cmd/Ctrl+N           | New query tab                                               |
| Cmd/Ctrl+W           | Close the tab; the last one leaves an empty one              |
| Cmd/Ctrl+Shift+T     | Reopen the last closed tab that had text                    |
| Cmd/Ctrl+Enter       | Run the statement at the cursor, or the selection           |
| Cmd/Ctrl+Shift+Enter | Run the selection, or the whole script                      |
| Cmd/Ctrl+.           | Cancel the run                                              |
| Cmd/Ctrl+E           | Export the result to a file, or show the export going on    |
| Alt+Esc              | Start completion in the editor                              |

On macOS the menu bar has the same commands. A command that is not possible at that moment, such as an export without a result, does nothing.

## Development

### Running and debugging

```sh
wails dev
```

Vite reloads the frontend on every save, and the Go side prints to the terminal.

- **Web inspector.** Under `wails dev`, right-click in the SQL editor or a text field and choose **Inspect Element** (`Cmd+Option+I` on macOS). A packaged build has no inspector unless built with `wails build -debug`.
- **Browser.** Open <http://localhost:34115> while `wails dev` runs: the same frontend, with the Go calls. Window features of the desktop shell do not work there.
- **Calling a Go method.** Bound methods are on `window.go.app` and return promises. Paste one line at a time:

  ```js
  window.go.app.ConnectionsAPI.ListConnections().then((cs) => {
    window.id = cs[0].uuid;
    console.log(cs.map((c) => c.name));
  });
  window.go.app.SchemaAPI.GetSnapshot(window.id, "", false).then((s) => {
    window.snap = s;
    console.log(s);
  });
  ```

- **Bound methods changed.** Run `wails generate module`, then `git checkout frontend/wailsjs/runtime` (it only changes file modes).
- **Logs.** `pureSQL.log` (JSON lines) sits next to the database. Passwords never reach it.

### Tests and checks

```sh
nvm use 22                                  # the frontend tests need Node 22.19 or newer
PURESQL_TEST_PORT=5432 PURESQL_TEST_PASSWORD=1234 scripts/check.sh
```

To try or test the SSH tunnel, `scripts/ssh-test-server.sh` starts a throwaway OpenSSH server in Docker. CI connects through one; `internal/conn/openssh_test.go` lists the variables to do it locally.

`scripts/check.sh` runs what CI runs: gofmt, `go mod tidy -diff`, `go vet`, `go test -race`, the frontend lint, format check, tests, build, and the website check. Without `PURESQL_TEST_PORT` the PostgreSQL tests are skipped. `PURESQL_TEST_HOST` (default `127.0.0.1`) and `PURESQL_TEST_USER` (default `postgres`) select the server. The tests create and drop databases and roles, so use a throwaway server.

- One frontend test file: `cd frontend && npx vitest run src/features/sql`. Fuzz the splitter: `go test -run=^$ -fuzz=FuzzSplit ./internal/query`

- A large database: `scripts/large-database.sql` makes 10,001 tables with 100,000 columns in an empty database, to see that the app stays quick. Its first lines say how to run it.

To start a test server in Docker, and load the sample data in `dump.sql`:

```sh
docker run -d -P -p 127.0.0.1:5432:5432 -e POSTGRES_PASSWORD="1234" --name pg postgres:alpine
docker exec -i pg psql -U postgres < dump.sql
```

### Starting from a fresh install

Welcome shows when no connection is saved. To see it again, quit the app and move its data folder aside. The folder holds `pureSQL.db` (saved connections and tabs) and `pureSQL.log`.

| System  | Data folder                             |
| ------- | --------------------------------------- |
| macOS   | `~/Library/Application Support/pureSQL` |
| Linux   | `~/.config/pureSQL`                     |
| Windows | `%AppData%\pureSQL`                     |

On macOS, for example: `mv ~/Library/Application\ Support/pureSQL ~/Library/Application\ Support/pureSQL.bak`, run `wails dev`, then quit the app, delete the new folder and move the backup back. Saved passwords stay in the keychain (service `pureSQL`).

### Contributing

1. Branch from `main`. Changes reach `main` only through pull requests.
2. Run `scripts/check.sh` before opening the pull request.
3. For UI changes, read [`docs/design-canvas.md`](docs/design-canvas.md) first, and attach screenshots or a short recording.

## Roadmap

Stage names follow the [build plan](docs/build-plan.md). Checked items are built.

- [x] Connections: add, edit, delete and switch; URL paste; TLS modes up to verify-full; keychain or session passwords
- [x] First run, schema tree with completion, query tabs with their own sessions, transactions, guards and paging
- [x] Results: sorting and find in Go, column widths, row selection, copy as CSV, JSON and INSERT, notices, error marks in the editor; command palette and shortcuts
- [x] Transactions: a Begin button, and the list of what a transaction holds
- [x] Safety: production and read-only connections, a statement timeout
- [x] Query history and saved queries, searched from the palette
- [x] A structure tab with the `CREATE` statement of a table or view, and tables and views found from the palette
- [x] Functions, sequences and enum types in the tree
- [x] Editing with review: staged cell edits, new rows and row deletes, applied in one transaction
- [x] Export of a result to a file, with every row of a result that was cut short
- [x] Import of a CSV file into a table that exists
- [x] Dump of a database, its schemas or its tables to a file, with the user's own `pg_dump`
- [x] A plan viewer for EXPLAIN and EXPLAIN ANALYZE
- [x] Relations from the foreign keys: a drawn map, one table with what it links to, a list, and the `JOIN` of a link or of the path between two tables
- [x] Connect through an SSH tunnel; test and duplicate a connection from the list
- [ ] **Polish (P):** Windows and Linux builds run by hand (CI only builds them), a screen-reader pass, performance on large databases
- [ ] **AI phase (A0 to A5):** model spike, AI guard (read-only transactions, escape-attempt tests), Ask AI engine and screens, linear workflows, a library and external providers

### Not planned

Databases other than PostgreSQL, creating a table from a file, branching workflows, and AI inside the SQL editor (the last two are parked in [`docs/ideas.md`](docs/ideas.md)).

## CI

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on pushes to `main`, on every pull request and weekly. It builds the app on macOS, Linux and Windows (`go test`, `go vet`, gofmt, `wails build`), lints and tests the frontend, builds and checks the website, runs the backend tests against PostgreSQL 17, and scans for vulnerabilities (`npm audit`, `govulncheck`).

## Acknowledgements

Built on [Wails](https://wails.io), [pgx](https://github.com/jackc/pgx), [CodeMirror](https://codemirror.net), [shadcn/ui](https://ui.shadcn.com) and [sql-formatter](https://github.com/sql-formatter-org/sql-formatter).
