# pureSQL: build plan (draft 4, SQL first)

**Priority (owner, December 2026):** no AI work for now. Build everything else first, especially the SQL part, because it is the base of the product. The AI-native part comes in a second phase, and stays the long-term difference.

Status of decisions: decided by the owner are 1 (embedded llama.cpp through `puna`), 2 (SQLite), 4 (native window frame on Windows and Linux), 5 (query calls back on only after the query engine, stage S1), 6 (commit is final in the first version) and 8 to 11 (several bound services, TanStack Query and Zustand, no router, `backend/` renamed `internal/`, stage F kept separate). 12 (run the model in a helper process) and 13 (Windows gets no local AI at first, plus an OpenAI-compatible HTTP provider) are also decided, and the spike thresholds are confirmed. Decision 3 (CodeMirror, delete Monaco) was not asked and is recommended. The model spike (stage A1, in the AI phase) is a test, not a decision.

Written December 2026. It turns the canvas redesign (see `product-context.md`; the canvas link, how to read it and where each screen is are in `design-canvas.md`: open the matching canvas file before building any screen) into stages that can each be built and merged as a pull request. Drafts 1 and 2 were reviewed by the planner agent (Opus) against the real code, and this version includes its corrections. Draft 3 adds the missing foundation stage (F1 and F2). A fact marked "checked" was verified in the repo. A fact marked "reported" came from the review and still needs a test or a source before relying on it. Sizes (S, M, L) are rough relative sizes, not time estimates.

## What exists today

**Backend (Go)** (updated after stages 0a, 0b and F1)
- `internal/conn`: the connection service. It keeps connections in SQLite and passwords in the system keychain, holds the active connection, and keeps one `pgxpool` pool per connection and database (reference counted, idle pools evicted). `internal/schema` lists databases and tables and returns table info. `internal/query` runs a query (still not called by the frontend).
- `internal/model`: the `Connection` struct (host, port, user, database, SSL mode; the password is never serialized and never logged). `GetDSN` escapes credentials and resolves the SSL mode (automatic: prefer on a local host, require otherwise). A `Mysql` constant exists and nothing implements it.
- `internal/store` (SQLite, numbered migrations in `internal/store/migrations/`), `internal/secrets` (keyring with an in-memory fallback), `internal/config` (paths), `internal/apperr` (typed errors with codes), `internal/jobs` (registry of cancellable jobs, built and not used yet), `internal/logx` (slog with password redaction).
- `app/`: the thin Wails-facing layer, bound as `ConnectionsAPI`, `SchemaAPI`, `QueryAPI`, `SettingsAPI` (no methods yet) and `WindowAPI`. The frontend imports them from `wailsjs/go/app/<API>`.
- Tests need a real PostgreSQL for the integration part and skip unless `PURESQL_TEST_PORT` is set. `scripts/check.sh` runs everything CI runs.
- `main.go`: window 1024 by 768 with a 960 by 640 minimum, hidden macOS title bar, the error formatter turned on.

**Frontend (React 19, Vite, Tailwind 4, shadcn and Radix, about 2,700 lines)**
- One page in `App.tsx`: sidebar, query tabs, a CodeMirror editor, a plain results table, add and edit connection dialogs and a theme context. Cmd+K opens a command palette (`cmdk`; commands are registered in `app/commands`). No router. Server state is in TanStack Query and UI state in Zustand, and the strings are in English in `shared/strings.ts`. A settings dialog holds the theme and the motion choice (System, On, Reduced), both in localStorage. The design tokens (dark and light, with a contrast test) live in `style.css` and the shadcn names alias them.
- `monaco-editor.tsx` is not imported anywhere (checked), so Monaco is dead weight.
- Leftovers from a template (checked): `sidebar.tsx` has mock "Acme Inc" data, `nav-main`, `nav-project` and `nav-user` are demo components, and there are two sets of connection dialogs that both still have importers (`connection-switcher.tsx` uses `add-db-dialog` and `edit-connection-dialog`, `sidebar.tsx` uses `components/connection/*`). `@radix-ui/themes` is used only by `main.tsx` and `query-tabs.tsx`, next to the shadcn setup. TypeScript is ^4.6, old for React 19 types.

**CI (checked)**: `.github/workflows/ci.yml` already has a macOS build (type-check and build the frontend, gofmt, `go mod tidy`, `go vet`, `go test -race`, `wails build`), a PostgreSQL 17 job for the backend tests on Linux, and a vulnerability scan. Only macOS builds the app.

**README**: names Ollama as the AI assistant and PostgreSQL as the database. It also mentions MySQL and SQLite, which are not implemented.

## Gaps against the design

| Area | Design | Today |
|---|---|---|
| Passwords | In the system keychain, never in a file or sent to the UI | Plain text in `./connection.json` (git-ignored), and `ListConnections` sends the password to the frontend |
| Storage path | App config directory | `./connection.json` relative to the working directory. Reported: a `.app` opened from Finder runs in `/`, so the write would fail. `save()` errors are ignored (checked) and the file is never closed (checked) |
| First run | Welcome, form, Advanced, schema read, AI setup | Only add and edit dialogs |
| SSL and SSH | Modes, certificate, tunnel | `GetDSN` has no SSL parameters, no tunnel |
| Database | A connection points at one database | `Connection` has no database field, so the pool connects to the database named after the user (checked from the DSN code). `ListDatabase` opens one new connection per database on every call (checked) |
| Query calls | Real results, cancel, row limit | Off on purpose. The commented-out frontend calls pass a `Connection`, while `Query`, `ListTables` and `GetTableInfo` take `connUUID string` (checked). `Query` opens a new connection per call, with no limit and no cancel |
| Schema | Tree, structure, links, areas | Table and column names from `public` only |
| Editing | Stage, review, apply | Started in the frontend, nothing in the backend |
| Relations, Ask AI, storage | As designed | Relations: built (R). The rest: nothing |
| Look | Tokens, two themes, motion setting, 960 by 640 minimum | shadcn defaults, no minimum |
| Structure | Room for services, jobs, events, typed errors, features | One `ConnectionService` embedded in `App`, string errors, the commented-out `ErrorFormatter`, one 246-line `App.tsx`, no feature folders, no typed layer over the Wails bindings, no frontend tests, no lint config |

## Principles for every stage

1. **The user's own SQL runs as written, with guards that help and do not secure** (confirmations, a read-only option, a production flag). **Generated SQL gets a real guard in the AI phase:** the database enforces it, and the parser only helps. See "The AI guard".
2. **Nothing is written silently.** Edits, AI changes and workflow steps that change data stop for approval.
3. **Secrets never touch plain files, logs or the UI.** Passwords and API keys go to the system keychain, and never come back to the frontend.
4. **Interfaces before engines.** AI, storage and secrets sit behind small Go interfaces. The AI provider stays thin enough that an HTTP provider (for Windows and external AI) can sit next to the local one.
5. **Each stage ships on its own** and leaves the app working.
6. **Tests with the code.** The backend tests already run against PostgreSQL in CI.

## The AI guard (deferred to the AI phase)

Every query the AI generates goes through the stage S1 engine with an "ai" policy (stage A0). Reported by the review, to be covered by tests in stage A0:

- One statement per call, over the extended protocol (pin pgx to it). Multiple statements in the simple protocol can escape the transaction (`COMMIT; DROP ...`).
- Inside `BEGIN READ ONLY`, with `statement_timeout`, `lock_timeout` and `idle_in_transaction_session_timeout` set.
- `READ ONLY` alone is not enough. The review lists what it still allows: `SET TRANSACTION READ WRITE` as the first statement, session-level `SET` and `set_config`, `pg_advisory_lock` (these outlive a rollback on a pooled connection), `pg_terminate_backend`, `dblink_exec` (the remote session is not read-only), `COPY ... TO` a server file and `lo_export` for a superuser, and `pg_sleep` (only the timeout stops it).
- So: reject more than one statement, reject a deny list of functions and statements, reset the connection (`DISCARD ALL`) or throw it away after use, and warn when the connected role is a superuser. A low-privilege role is recommended in the first-run text.
- A test suite of escape attempts is part of stage A0.

Changes (user edits and approved AI changes) run in a separate path: one transaction, shown to the user before commit, with affected row counts per table gathered inside the transaction so triggers and cascades are visible.

**Undo after commit (decision needed).** A committed change cannot be rolled back. Options: save the before-images and offer an inverse change set, or say plainly in the UI that commit is final. The design currently shows "undo" only for library items and approvals, so the second option is the cheaper honest one for the first version.

**What goes to the model.** Prompt injection is real here: row values, table and column names, and comments are controlled by whoever wrote the data. The rules:
- Schema only by default. Row samples are opt-in per connection.
- Results are passed to the model as data, never as instructions.
- Model output can never skip an approval.
- A 180-table schema will not fit a local model's context, so schema pruning or retrieval is needed, and the spike must test it.

## Wails limits to design around (reported, check against the docs when building)

- Bound calls are request and response, and they are not cancelled when the frontend stops waiting. Query cancel and model streaming need job IDs, a `Cancel(id)` method and `runtime.EventsEmit` for tokens and download progress.
- Results travel as JSON, so 100,000 rows would freeze the app however well the grid virtualises. Page on the server with a cursor.
- `rows.Values()` returns UUIDs as byte arrays and numeric values as structs. Convert types explicitly before sending.
- Frameless windows on Linux can lose resize and snap on many window managers.
- go-keyring on Linux needs the Secret Service over D-Bus, which headless CI does not have. SSH tunnel (host keys, agent, `known_hosts`) and TLS verify-full need containers in CI.

## The local AI dependency (puna), for the AI phase

Checked on GitHub, December 2026 (`rivory/puna`, `rivory/cria`).

**What `puna` gives for free:** hardware detection, a model catalog with sha256 sums and a recommender, downloads with resume, checksum and progress callbacks, streaming replies that stop when the context is cancelled, structured output under a JSON Schema or a grammar, chat sessions and a pool that reuse the cached start of a prompt, and usage and timing reports.

**What it does not give yet:** Windows (checked: hardware detection returns an error outside macOS and Linux), a GPU backend (Metal is draft PR #26 in `cria`), embeddings, tool calling, stop sequences, a larger set of coder models in its catalog, and a graceful refusal on CPUs without AVX2. The default context is at most 4096 tokens, so the app sets its own. `pattern` is refused in JSON Schemas.

**Pinning:** `puna` has no tagged release (checked), and it requires `cria` v0.3.0.
- Pin a pseudo-version at a known commit until a release is tagged, and upgrade by hand, with the spike's question set as the gate. Keep it out of Dependabot.
- Import `puna` only in `cmd/puresql-ai`, and never use `Model.Cria()`.
- Embed pureSQL's own catalog JSON with sha256 sums through `catalog.Load`, so an upgrade never changes which model users download.
- Use an uncommitted `go.work` for local work across the repos.

**Issues to file in your repos** (none blocks Ask AI on macOS and Linux, and the first is a soft blocker):
1. Tagged releases in `puna`.
2. Prompt-reading speed in `puna bench`.
3. Model-load progress (`cria` already has it in its plan).
4. Stop sequences.
5. Coder models in the catalog.
6. A clean refusal on CPUs without AVX2.
7. Windows support in `cria`.
8. Metal in `cria` (PR #26).

**CI:** cache `GOCACHE`, because llama.cpp takes minutes to compile. Add a helper smoke test with SmolLM2-135M (105 MB, cached) that checks the plan schema, cancel and a simulated crash.

## Decisions to make first

Recommendations follow the review.

1. **Local model runtime. Decided:** embedded llama.cpp through `puna` (github.com/rivory/puna, built on `cria`), no external inference server. See "The local AI dependency (puna)" below for what it covers and what it does not.
2. **Local store. Decided:** SQLite in the config directory with a pure Go driver (`modernc.org/sqlite`, no cgo). Created in stage 0a, so later stages find it ready. The old `connection.json` is not imported (decided: it only held the owner's own development connections, which are added again).
3. **One SQL editor.** Keep CodeMirror and delete Monaco. Since Monaco is unused, this costs almost nothing and happens in stage 0b.
4. **Window frame on Windows and Linux. Decided:** the native frame, with the custom top bar inside the content. Frameless is fragile in Wails v2 on Linux. macOS keeps the hidden title bar.
5. **Re-enabling query calls. Decided (reworded for the SQL-first plan):** frontend query calls come back on only after the query engine (stage S1) is merged, with a session per tab, cancel, row cap and paging, typed conversion and tests against PostgreSQL. No SQL is ever built by string concatenation in the frontend.
6. **Undo after commit. Decided:** commit is final in the first version, and the UI says so plainly. Before-images and inverse change sets are parked.
7. **Model quality** is settled by the spike (stage A1, in the AI phase), not by a decision.
12. **Where the model runs. Decided:** Recommended: a helper process, `cmd/puresql-ai`, built with cgo and started on demand, speaking JSON lines over stdio. If llama.cpp aborts or runs out of memory, the app survives and shows "AI not responding", unloading a model really frees its memory, and the main Wails binary stays free of cgo on Windows. Costs: a second binary to sign and notarize, and a small protocol. In-process cgo is acceptable for the spike only.
13. **Windows and local AI. Decided: A plus C now, B as an issue in `cria`.** `puna` and `cria` support macOS and Linux only, and `cria` lists Windows as later. Options: (A) no local AI on Windows at first, excluded with a build tag; (B) add Windows to `cria` (M to L work in your repos); (C) an OpenAI-compatible HTTP provider on Windows (Ollama or LM Studio), which is also needed for external AI. Recommended: A plus C now, and B as an issue in `cria`. With the helper process, B can be added later without touching the app.
8. **Backend shape. Decided:** several small bound services (connections, schema, query, settings, window) over internal services, not one facade. The `backend/` directory is renamed `internal/` (decided).
9. **Frontend state. Decided:** TanStack Query for server state (schema, connections) and Zustand for client state (active connection, mode, tabs, palette), because today's state is passed down by hand and each schema call would need hand-written loading and error handling. Alternative: plain hooks and context, less to learn and more to write.
10. **Routing. Decided:** no router. A desktop app has no URLs, so the view (first run, SQL, Ask AI, relations open) is one value in the store.
11. **Foundation as its own stage. Decided:** keep stage F separate from stage 2, so the restructuring PRs are reviewed for structure only.

## Stages, phase 1: a complete SQL client

### Stage 0a: config, store, secrets (M)
- Create the config directory, the SQLite store (under `internal/store`, and secrets under `internal/secrets`, so stage F1 moves nothing), and keep connection metadata in it. Add a versioned migration runner, so later stages add tables safely, and give history and saved-query tables an `origin` column (`user` now, `ai` later).
- Passwords to the system keychain (`zalando/go-keyring`). Linux without a keyring: keep the password in memory for the session and ask each time.
- `ListConnections` no longer returns the password. Fix the ignored `save()` errors.
- Done when: no password in any file or in any value sent to the UI, and tests cover the migration runner.

### Stage 0b: connection model and housekeeping (S)
- Add SSL parameters and a `Database` field to `Connection` and `GetDSN`. Default by host: prefer for a local host, require otherwise.
- One pool per (connection, database). Replace the per-call `pgx.Connect` in `Query`, `ListTables` and `GetTableInfo` with the pool, and stop `ListDatabase` opening one connection per database on every call. Backend only, the frontend calls stay off.
- Delete the unused Monaco component and its packages.
- Window minimum 960 by 640 (`MinWidth`, `MinHeight` in `main.go`).
- CI: add Linux and Windows build jobs (today only macOS builds), needed before the keychain and window frame work can be trusted. The Windows build excludes the local AI helper with a build tag.

### Stage F1: backend foundation (S to M)
Restructure the Go side without changing behaviour. Query calls stay off. Comes after 0a and 0b, because it wraps the store and secrets they create.
- **Layout:** `internal/{store,secrets,conn,schema,query,jobs,apperr,config,logx}` (no `ai` package until the AI phase) plus a thin Wails-facing `app/` package. `backend/model` becomes `internal/model`.
- **Bound services:** several small ones (`ConnectionsAPI`, `SchemaAPI`, `QueryAPI` as a stub until S1, `SettingsAPI`, `WindowAPI`), each a thin adapter over an internal service so it can be tested without Wails. Remove `Greet` and the embedded `*backend.ConnectionService` from `app.go`, and move `TitleBarPressedDouble` to `WindowAPI`.
- **Interfaces only where an engine may change:** `store.Store` and `secrets.Store` (keyring with an in-memory fallback). `ai.Provider` waits for the AI phase.
- **Typed errors:** `apperr.Error{Code, Message, Detail, Retryable}` with codes such as `CONN_REFUSED`, `AUTH_FAILED`, `TLS`, `NOT_FOUND`, `CANCELLED`, `VALIDATION`, `INTERNAL`. Turn on the `ErrorFormatter` now commented out in `main.go` (reported: confirm that Wails v2 passes the object through as JSON). Map pgx errors by SQLSTATE in one place.
- **Context and jobs:** every service method takes a `ctx`. Long work returns a job ID immediately, a `jobs.Registry` holds the cancel functions, `Cancel(id)` is one bound method, and progress goes out as events named `job:<id>:progress`, `:done` and `:error`. Only the registry is built here. Stages S1 and S8 use it, and the AI phase reuses it.
- **Logging and config:** `log/slog` with a JSON handler in the config directory and a redaction helper, with `Connection` implementing `slog.LogValuer` so a password is never logged. One `config.Paths` (`os.UserConfigDir()/pureSQL`). Settings (theme, motion, AI) live in the 0a store.
- Done when: every bound method returns `apperr` codes, a test shows a password never reaches the log, the job registry has tests, and the app behaves as it does today.
- **Built (stage F1), differences from the text above:** the Wails error formatter must return a string, because the JS runtime wraps any other value as "[object Object]". It returns the JSON encoding of the error (`apperr.WireJSON` is true since the end of stage F2; the frontend's `toAppError` parses it, and false would send the plain message, which it also accepts). Bound methods take no `ctx` (Wails cannot bind one), and each derives it from the startup context. `SettingsAPI` has no methods until settings exist. For stage S1: a job can finish before the frontend subscribes to `job:<id>:*`, because `Start` only returns the id, so S1 needs a client-chosen job id or a start gate.

### Stage F2: frontend foundation (M)
Restructure the React side without changing behaviour, as a strangler: rebuild the small existing parts in place, no parallel shell and no feature flag, because there is too little working UI to justify one. Each commit must build and type-check.
- **Folders:** `src/app` (providers, shell, mode switch), `src/features/{connections,schema,sql,relations,first-run,settings}` (`ask-ai` comes with the AI phase). Tab and view models are tagged unions (`kind: query | table | ...`), so question tabs can be added later, `src/shared/{ui,lib,hooks}`, `src/api`.
- **API layer:** `src/api` is the only place allowed to import `wailsjs`. It wraps each call, turns rejections into a typed `AppError`, and offers `subscribe(event)` helpers. An ESLint `no-restricted-imports` rule enforces it.
- **State:** TanStack Query for server state, Zustand for client state, no router (decisions 9 and 10).
- **Errors and toasts:** a root error boundary and one per mode. Replace the shadcn toast with sonner, called from one `toastError(AppError)`.
- **Strings:** one `src/shared/strings.ts` in English, and the French strings and comments translated now. No i18n library yet.
- **Tests and lint:** Vitest and Testing Library with `src/api` mocked, ESLint (flat config, typescript-eslint, react-hooks, import restrictions) and Prettier, all in CI. No Playwright until after S4.
- **Existing UI:**
  - Keep and move: `components/ui/*` to `shared/ui`, `contexts/theme-context.tsx` into the store, `lib/sql-completions.ts`, the CodeMirror part of `query-interface.tsx`, and `query-tabs.tsx` rewritten without Radix Themes.
  - Dialogs: keep `components/connection/*`. Delete `add-db-dialog.tsx` and `edit-connection-dialog.tsx` only after `connection-switcher.tsx` stops importing them. Stage 3a rewrites them anyway.
  - Delete: `nav-main.tsx`, `nav-project.tsx`, `nav-user.tsx`, the mock data in `sidebar.tsx`, `hooks/use-mobile.tsx` (only if `ui/sidebar.tsx` no longer needs it, and it does today), `App.css`, the floating theme toggle in `main.tsx`, `"use client"` in `App.tsx`, and `types/table-info.ts`.
  - Order inside the stage: API layer, stores and providers, move files, then split `App.tsx` into `app/shell.tsx` and features.
- **Dependencies:**
  - Remove: `@radix-ui/themes`, `@monaco-editor/react` and `monaco-editor` (if 0b has not), `@radix-ui/react-toast`. Check before removing `autoprefixer` and `postcss` (there is no PostCSS config, and the Tailwind Vite plugin does not need them), `tailwindcss-animate` (the newer `tw-animate-css` replaces it) and `tailwind.config.js` (Tailwind 4 is configured in CSS).
  - Upgrade: `typescript` to 5.x, and remove `monaco-editor` from `tsconfig.json` types.
  - Keep: `react-hook-form` and `zod` (first run and the connection forms need them), and add `@hookform/resolvers`.
  - Add: `@tanstack/react-query`, `zustand`, `sonner`, `vitest`, `@testing-library/react`, `eslint`, `prettier`. `cmdk` comes with stage 2.
- Done when: no component imports `wailsjs`, `App.tsx` is under 50 lines, ESLint, Prettier and Vitest run in CI, and the app behaves as it does today.
- Risk: the regenerated `wailsjs` paths must stay stable with several bound structs (reported, check on the first build).

### Stage 2: design system and app shell (M)
- Tokens from the style sheet (colours with their contrast ratios, type, spacing, radii) as CSS variables, dark and light, mapped into the Tailwind and shadcn setup.
- The shell: top bar with the SQL and Ask AI switch. The Ask AI switch is shown greyed out until the AI phase (decided: the first users are testers), with a short note on hover and focus ("Ask AI comes in a later version"), `aria-disabled` so it stays reachable by keyboard, and one constant that turns it on. The rest of the shell: a real Cmd+K palette shared by both modes (using `cmdk`), a collapsible sidebar (decided: it stays collapsible, with Cmd+B and the rail), dialog patterns, focus handling (trap, return focus) and visible focus rings. Toasts and the strings file already exist from stage F2.
- The motion setting in Settings, following the system "reduce motion" setting.
- Done when: existing screens use the tokens, both themes pass contrast, and everything is reachable by keyboard.
- **Built.** Theme and motion are kept in localStorage; `SettingsAPI` still has no methods and moving the two settings there is left for later. The motion store resolves "System" and sets `data-motion` on `<html>`.

### Stage 3a: first run and TLS (M)
- Welcome (with the Socket animation), connect form with URL paste, Advanced (SSL mode, certificate, keychain choice), connecting and failure states, schema read, and ready. The AI setup step from the design is not built until the AI phase, so first run ends at "ready".
- Done when: a user with a PostgreSQL goes from a fresh install to a loaded schema, over TLS with verification, and failures say what went wrong.
- **Split into four PRs (planner, December 2026):** (1) TLS in the backend, (2) the password choice (save or ask each session), (3) one connection form with URL paste and Advanced, (4) the first-run flow. Decided: the root certificate is stored as PEM text in SQLite, client certificates wait, a pasted URL is parsed in the frontend only, "save password" is checked when a keychain exists, and the schema read uses `ListDatabase` only.
- **Built (PR 1):** `verify-ca` and `verify-full` with a root certificate kept in `connections.ssl_root_cert` (migration 0003), built into the pool's TLS config in Go (`model.TLSConfig`), and `ConnectionsAPI.ChooseCertificate`. No root certificate means the system roots. `require` still does not check the certificate. The form for it comes with PR 3.
- **Built (PR 2):** `connections.save_password` (migration 0004, on for existing rows) and `model.Connection.SavePassword`. The password is kept in memory for the session either way, and in the keychain only with the flag; without a keychain the flag is turned off. `PASSWORD_REQUIRED` is its own error code (a wrong password stays `AUTH_FAILED`). New bound calls `Connect(uuid, password)` and `KeychainAvailable()`; `AddConnection` returns the saved connection. `Connect` re-saves a working password when the flag is on. An unknown connection is now `NOT_FOUND`, not an auth error. `forget` (delete cleanup) exists and is used by the delete call in PR 3. The add form still sends `savePassword: true`; its own checkbox comes with PR 3.
- **Built (PR 3a):** `ConnectionsAPI.DeleteConnection` (row, active connection, pools, session password and keychain entry; a keychain failure after the row is gone is logged, not returned), a confirm dialog with the focus on Cancel, and the password prompt: a `PASSWORD_REQUIRED` answer to activation opens it instead of a toast, one request at a time, a wrong password stays in the dialog, and after Cancel the sidebar offers "Enter password". `Connect` and `SetActive` now look the connection up inside the switch lock, so a delete in between cannot leave a deleted connection active. PR 3b is the shared form (URL paste, Advanced, certificate summary through a small `DescribeCertificate` call).
- **Built (PR 3b):** one `ConnectionForm` for add and edit (react-hook-form + zod). A pasted `postgres://` URL (in its own field or in Host) fills the fields in the frontend; the URL field empties so the password stays only in its input. Port is 1 to 65535 (it had to be four digits). Advanced holds the SSL mode (now with verify-ca and verify-full), the root certificate (file dialog, summary from `DescribeCertificate`, or the opt-in "use the system's trusted certificates"), and "save the password" (shown only with a keychain). A remote host with disable or require gets a warning; Automatic on a remote host gets a hint. `isLocalHost` in `shared/lib` mirrors the Go rule. Needs Node 22.19 or newer for the tests (undici).
- **Built (PR 4):** the first-run flow, the last PR of stage 3a. `view` (`loading`, `first-run`, `app`) lives in the ui-store and is decided once, from the first answer of the connection list (`use-initial-view.ts`): no saved connection gives Welcome, a saved one or a list that cannot be read gives the app, and nothing flashes while it loads. Welcome (`features/first-run`) shows the canvas figure (a plug that follows the pointer and seats on hover or focus of Add), the shared `ConnectionForm`, then the steps: connecting (add, which Go tests first, then activate, then read the databases), failed, ready. It shows no toasts. A failure before the save returns to the form with what was typed (the form stays mounted, hidden); a failure after the save offers Try again or Open the app, never the form, so the connection cannot be added twice. Open puts the connection, its activation and its database list in place, so the app opens without a second activation or a loading toast (`useActivateConnection` skips a key already activated; the database list stays fresh for 60 s). On Welcome only Settings and the theme are commands: Cmd+K and the tab shortcuts do nothing. Deleting the last connection later stays in the app. A saved connection whose password is unknown opens the app and the existing password prompt, not Welcome.
- **Brought forward from S5:** Commit and Rollback buttons beside the transaction badge (both while a transaction is open; after a failed statement Commit is disabled, as on the canvas). They run on the tab's session and leave the editor and the result alone, and say "Committed." or "Rolled back." in a toast. Still S5: the Begin button, the statement count and age on the badge, and isolation levels.

### Stage S1: query engine for the user's SQL (L)
Replaces the old "safe executor" stage. This is the base of the product. Frontend query calls come back on only after it is merged.
- **One session per editor tab.** A dedicated connection outside the pool (decided: four pinned tabs would starve the schema calls), so `BEGIN` in one run and `COMMIT` in the next work, and `SET search_path` persists. Auto-commit by default, or the user runs `BEGIN` by hand. The transaction state (idle, in a transaction, failed) is read from `pgconn.TxStatus()`. Closing a tab with an open transaction asks first, then rolls back.
- **Several statements per run.** Split by an in-house lexer that handles quotes, dollar quotes and comments (no cgo parser). Each statement runs over the extended protocol, so each gets typed values, its own timing, its own result set, and its own error with a position. Stop at the first error.
- **Cancel** is a job (stage F1): cancelling the context sends a PostgreSQL cancel. A statement timeout can be set per connection and is off by default. NOTICE messages are shown (`OnNotice`).
- **Row cap and paging.** Buffer up to a cap (50,000 rows or 64 MB) in Go and serve pages of 500 through `GetPage(resultID, offset)`. Flag "truncated" when the cap is hit. Results are referenced by ID, so the grid is a component that takes a result handle.
- **Explicit type conversion:** uuid, numeric (as a string), json, arrays, bytea (hex, capped), timestamptz (ISO), intervals, ranges.
- **Guards, which help and do not secure:** a confirm for UPDATE or DELETE without WHERE and for TRUNCATE or DROP. A per-connection "read-only" option (`default_transaction_read_only=on`) and a "production" flag that confirms every write.
- **EXPLAIN** with `FORMAT JSON`. `EXPLAIN ANALYZE` of a write runs inside `BEGIN` and `ROLLBACK`.
- **Interface:** `Run(ctx, session, Request{SQL, Policy})`. The policy is "user" now, so the AI guard can be added later without a rewrite.
- No SQL is ever built by string concatenation in the frontend. The `UPDATE` that `query-interface.tsx` builds by interpolating the value is deleted (checked: it is there today, behind a commented-out call).
- Done when: integration tests against PostgreSQL cover the session, transaction state, statement splitting, cancel, the cap and paging, every type in the conversion list, and notices. The lexer is fuzz-tested.

- **Built (PR 1):** `internal/query/split.go` (`Split` cuts a script at the semicolons that end a statement, with byte offsets; it understands strings, E strings, quoted names, dollar quotes and nested comments; `FuzzSplit` checks the offsets) and `convert.go` (`Convert(oid, value)` makes a pgx value safe for JSON: numeric and integers beyond 2^53 as text, uuid, dates, timestamptz in UTC, interval, ranges, bytea cut at 1024 bytes, json as compact text). Not wired in yet. Decided for the next PRs: one connection per tab outside the pool, confirm then roll back when a tab with an open transaction closes, the row cap per result set with 64 MB in total, and danger confirms checked in Go (`CONFIRM_REQUIRED`, then run again with `confirmed`).

- **Built (PR 2):** sessions and the engine, still not bound to the frontend. `conn.Service.OpenSession` opens a dedicated `pgx.Conn` for a tab (outside the pools, described-exec mode with no statement cache, so DDL never breaks a later statement; a cancelled context sends a PostgreSQL cancel and keeps the connection). Deleting a connection, a new password or address, or closing the app closes its sessions; a rename keeps them; switching the active connection does not touch them. `query.Engine` and `query.Session.Run` run a script statement by statement (using `Split`), stop at the first error (it is in the result; `Skipped` counts the rest) with the error position mapped to a script byte offset, report `TxStatus` (idle, in_transaction, failed), collect NOTICE per statement, and refuse `COPY .. STDIN/STDOUT` up front. One run at a time per session (`BUSY`). Rows are kept per result set (50,000 at most) in an engine-wide 64 MB budget with least-recently-read eviction, and read by `GetPage`; the first 500 come with the run. `Close` rolls back an open transaction. The old `query.Service` and `QueryAPI.Query` stay until PR 3 replaces them with the new bound calls (removing them needs the Wails bindings regenerated). Not capped yet: very long text and json values (bytea is).

- **Built (PR 3):** the bound `QueryAPI`: `OpenSession(connUUID, database)`, `CloseSession`, `Run(sessionID, runID, request)`, `GetPage(resultID, offset, limit)` (limit 1 to 1000) and `Cancel(runID)`. `Run` is a plain call that returns the `Result` when the run is over, so there is no done event to miss (this replaces the "job id chosen by the client" idea). The caller chooses `runID` (a UUID), registered with `jobs.Registry.Track` so `Cancel` can stop it; a duplicate or non-UUID id is `VALIDATION`, and a cancelled statement is in the result as a `CANCELLED` statement error. Guards (`internal/query/guard.go`): before anything runs, a script with an UPDATE or DELETE without WHERE, TRUNCATE or DROP answers `CONFIRM_REQUIRED` (detail: one line per statement) until `request.confirmed` is set. It reads each statement's own verb, looks into WITH bodies and EXPLAIN ANALYZE, and ignores `FOR UPDATE`, `ON CONFLICT DO UPDATE` and `ON DELETE`; DO blocks are not inspected, and ALTER TABLE .. DROP COLUMN is not guarded. A policy other than `user` is `VALIDATION`. The engine is closed in `Shutdown` before the connections, so open transactions roll back. The old `Query` is gone; the bindings were regenerated with `wails generate module`, and `frontend/src/api/query.ts` has the wrappers (`BUSY` and `CONFIRM_REQUIRED` are in the frontend's error codes). Deferred: `Explain` (with the plan view), the read-only and production flags (with the connection form, they need a migration), and `TxState` (every result carries `txStatus`).
- **Built (PR 4a):** the query UI. `QueryPane` replaces `query-interface.tsx` (the interpolated UPDATE, cell editing and history are gone). Each tab opens its own session on the first run and keeps its connection when another one is selected (the tab shows the connection name); closing a tab cancels its run and closes the session, and asks first (Roll back and close, or Keep open) when a transaction is open. Run is Cmd+Enter, Cancel is Cmd+. (Ctrl on other systems). Run state lives in `session-store.ts` and `run-controller.ts` (plain functions, tested with the API mocked). Results: rows in a plain table with the first 500 rows, a statement list for scripts, an error card with line and column (`byte-offset.ts` turns the server's byte offset into them), a cancelled card, a lost-connection card, and the read-only transaction pill (Begin, Commit and Rollback buttons wait for S5). A `CONFIRM_REQUIRED` answer shows a card in the result area listing the "Statement N" lines with Run anyway; it is the first version of the generic guard dialog. New `QueryAPI.CloseAllSessions`, called once when the window loads, closes the sessions a reload leaves behind. Left for PR 4b: the guard as a real dialog, notices, Load more with `getPage`, the truncated banner, the lost-connection banner, and the cancelled copy that names the statements that ran.
- **Built (PR 4b):** the rest of the query UI. The guard is a real dialog (`guard-dialog.tsx`, alertdialog, focus on Cancel, the "Statement N" lines from Go under a generic title; per-table titles and type-to-confirm wait for table and row info from the backend). A run with notices gets a `Rows` / `Messages N` switch (Rows stays selected) and a Level / Message / Statement table. Results are paged (Previous and Next, "101–200 of 1,200", and a "Rows per page" select from 25 to 500, default 100, kept from one run to the next). The first 500 rows come with the run; a page beyond them is asked of the server with `getPage`, one at a time (state per set in the session store; an answer that arrives after another run or another page is dropped; `NOT_FOUND` says to run the query again). The truncated banner says whether the 50,000 row cap or the memory budget cut the result. A lost connection shows a banner at the top of the tab (Reconnect opens a new session once, no retry loop; the note says if a transaction was rolled back), and the editor text stays. The cancelled card says which statements ran ("Statements 1 and 2 ran and were committed"). While the guard dialog asks, the tab keeps showing its last result.

### Stage S2: schema introspection and tree (M)
- Schemas, tables, columns, types, keys, indexes, constraints and foreign keys, cached per connection as a serializable snapshot with the foreign-key graph (relations uses it now, the AI phase later uses it to trim schemas in prompts). Refresh on demand.
- The sidebar tree from the canvas.
- Done when: a 180-table fixture loads in under 1 second and refresh works.
- **Decided for S2:** one snapshot loads the whole database (schemas, relations, columns, constraints, indexes, foreign keys); the database switcher is a select under the connection that follows the active tab; system schemas are in the snapshot, marked `system`, and hidden in the tree with a toggle; the tree refreshes by itself after a committed DDL statement on its connection and database; partitions nest, collapsed, under their parent. Four PRs: the snapshot in Go, the bound API and bindings, the tree, completions and the DDL refresh.
- **Built (PR 1):** `schema.Service.Snapshot(ctx, connUUID, database, refresh)` (`snapshot.go`, `catalog.go`, `cache.go`). It reads `pg_catalog` (not `information_schema`, which is slower and hides what the role does not own) in one `pgx.Batch` inside a read-only repeatable read transaction: schemas the role may use, tables, partitioned tables, views, materialized views and foreign tables with their estimated rows and whether the role can SELECT, columns with their type, default and identity, primary, unique, foreign, check and exclusion constraints, indexes, and the foreign key graph as edges. A partition names its parent. Snapshots are cached per connection and database (readers of a missing one wait for a single read) until `refresh`, and dropped when the connection's pools are retired (`conn.Service.OnRetire`). A missing database is `NOT_FOUND`, and SQLSTATE 42501 is the new `PERMISSION_DENIED`. A 180-table fixture reads in about 20 ms on a warm pool. The old `Databases`, `Tables` and `TableInfo` stay until PR 2 replaces the bound calls.
- **Built (PR 2):** two new bound calls on `SchemaAPI`: `ListDatabaseNames(connUUID)` (names only, no tables, so it is quick) and `GetSnapshot(connUUID, database, refresh)`; bindings regenerated, wrappers `schema.listDatabaseNames` and `schema.getSnapshot` in `frontend/src/api`, and `PERMISSION_DENIED` in the error codes. Nothing in the UI uses them yet. The old `ListDatabase`, `ListTables`, `ListTableForDatabase` and `GetTableInfo` stay because the sidebar and the first-run ready step still read tables through them; PR 3 moves both to the snapshot and deletes the old calls.
- **Built (PR 3):** the tree. `features/schema`: `tree-rows.ts` (a pure function that turns the snapshot, the open rows, the filter and the system toggle into a flat list; the canvas rules: a filter opens every schema and opens a table only when a column matches, showing just those columns; partitions hang under their parent, collapsed; 500 rows at most, then a "N more" line (until stage P); a primary key column says `key`), `expand-store.ts` (open rows by connection and database), `schema-tree.tsx` (a `role=tree` list with the keyboard: arrows, Home, End, Enter, Alt+Enter to browse), `database-select.tsx`, `schema-panel.tsx` (replaces `database-nav.tsx`). Single click opens a table's columns; double click (or Alt+Enter) opens a new tab with `select * from "s"."t" limit 100;` and runs it. A `⋯` menu next to the filter has Refresh (reads past the backend's copy) and Show system schemas. A table the role cannot read is dimmed. Errors show in the tree with their code and Retry, not as toasts. Query tabs have a `database` ("" is the connection's own) and `openSession` uses it. The database select shows the database of the tab on screen; picking another focuses an empty tab already on it (no session, no text), otherwise opens one. The first-run ready step lists the first tables from the snapshot and seeds the cache with it. Removed: `ListDatabase`, `ListTables`, `ListTableForDatabase`, `GetTableInfo`, `model.Database` and the old `schema.Service` methods (their tests now use `DatabaseNames` and `Snapshot`). Not done: virtual scrolling (the list stopped at 500 rows instead, until stage P), the structure button and the functions, sequences and enums (S7), completions and the refresh after DDL (PR 4).
- **Changed after trying PR 3:** the schema is chosen in a select at the bottom of the sidebar and is no longer a level of the tree, which lists the tables and views of one schema. It opens on `public` when that has tables, otherwise on the first schema that has some; the choice is kept while the app runs, per connection and database. There is no "All schemas": the filter searches the chosen schema and a line such as "3 matches in analytics" switches to the others. System schemas are in the select only with "Show system schemas". A partition whose parent is in another schema is listed on its own (it was missing before). Choosing a schema changes the tree only, not the `search_path` of a tab: a query written as `orders` still finds what the server's path finds.
- **Built (PR 4):** completion and refresh. The editor uses lang-sql's PostgreSQL dialect with a schema built from the snapshot of the tab's connection and database (`features/sql/schema-namespace.ts`): schemas, tables and views with their kind, columns with their type, the aliases of a statement, and quotes around reserved and mixed-case names. The tables of the schema shown in the sidebar are offered by their short name (the owner's choice), the others as `schema.table`; a short name from a schema outside the tab's `search_path` fails when run. The static keyword list is gone. Go decides when the structure changed (`internal/query/ddl.go`, `Result.schemaChanged`): CREATE, ALTER, DROP, COMMENT, GRANT, REVOKE, IMPORT, SECURITY LABEL, DO, CALL and SELECT INTO, reported when committed (at once in autocommit, at COMMIT for a transaction, never after ROLLBACK). The frontend then reads that database again with `refresh`, one read at a time with at most one waiting, quietly. Not followed: `SET search_path`, changes made outside the app or by a function called from a SELECT, and a run that lost its connection after committing (Refresh covers these).

### Stage S3: editor and tabs (M)
- Tab store saved to SQLite, so unsaved text survives a restart. Run the statement under the cursor or the selection, errors marked at their position, shortcuts, schema-aware completion (tables, columns, aliases, schemas), and Format. Completion is a static keyword list today (checked).
- Done when: Vitest covers completion and the tab store, and a restart restores the tabs.
- **Plan:** five PRs: save and restore tabs; run the selection or the statement under the cursor (split by the Go splitter); errors marked in the editor; shortcuts (close and reopen a tab); Format (`sql-formatter`, PostgreSQL only).
- **Built (PR 1):** the query tabs (text, title, database, connection, order, active one) are kept in the local database (`0005_editor_tabs.sql`, `TabsAPI`) and saved at most every 400 ms. The window shows them only once loaded; if they cannot be read they are not overwritten. A restored tab runs on the connection it last ran on, never silently on another; if that connection was deleted the tab keeps its SQL and says so. A banner offers "Keep them" or "Start fresh" and mentions a transaction that was rolled back. Not kept: results, and whatever was typed in the last instant before the window closed.
- **Built (PR 2):** ⌘↵ and Run run the selection, or else the statement at the cursor (the owner's choice; it used to be everything); ⇧⌘↵ runs the selection or everything. Go splits (`QueryAPI.Statements`); the editor turns its byte offsets into string indexes (`script-part.ts`). Error line numbers stay those of the editor. There is no button for running everything yet: the Run button's tooltip names the key.
- **Built (PR 3):** the failed statement's token is underlined in the editor (`error-mark.ts`, through `@codemirror/lint` diagnostics; hovering shows the server's message), and the error card has "Go to line N". Both go once the text that was run is edited, since the position would be wrong; text added after it keeps them. Errors with no position (a missing connection, a cancel) are not marked.
- **Built (PR 4):** ⌘W closes the tab (asking first when a transaction is open, and never the last one) and ⇧⌘T reopens the last closed tab that had text, up to ten, including those closed by "Start fresh". Both are in the palette. Closed tabs are not kept after a restart.
- **Built (PR 5):** a Format button and a "Format query" command tidy the selection, or the whole editor, with `sql-formatter` (PostgreSQL dialect only, loaded on first use); undo reverts it. If the result would differ in more than spacing and letter case, or the SQL cannot be read, the text is left as it is. Keywords are uppercased even where they are used as names (`as month` becomes `AS MONTH`), which PostgreSQL reads the same. No keyboard shortcut. This ends stage S3.

### Stage S4: results grid (M to L)
- A virtualised grid with typed cell renderers, client-side sort of the loaded rows, find in results, copy as CSV, JSON or INSERT, and the row inspector. A standalone component that takes a result handle.
- Done when: 100,000 rows scroll smoothly and the renderers have unit tests.
- **Plan:** the owner kept the pager (so no virtual scrolling: a page has at most 500 rows). PRs: cells by type; sort and find over all kept rows, done in Go; copy as CSV, JSON and INSERT (the source table's name when all columns come from one, else `table_name`).
- **Built (cells):** uuid in a narrow column with a copy button; `''` and NULL muted; JSON compact with Expand; arrays as `{a,b}` and their types as `text[]`; bytea with its size (the backend now sends it for a cut value); long and multi-line text cut with Expand. Expand opens a dialog, not the canvas's popover.
- **Built (right-click):** the app's own menus on a result (Copy value, Copy row, Copy column name) and on the schema tree (Select rows, Copy name, Refresh). The system menu stays only in the SQL editor, in text fields and on selected text in an error or an expanded value; elsewhere right-click does nothing. They are the dropdown menu opened at the pointer, so there is no new dependency. This also removes Inspect Element from the rest of the window under `wails dev`.
- **Built (column widths):** asked for by the owner; not on the canvas. Drag the right edge of a header, or use the arrow keys on it; double-click or Enter fits the column to its values (at most 900 px). A uuid is no longer cut in the text: its column starts narrow and shows more as it widens. Widths are kept for results with the same column names and types, until the app restarts.
- **Built (sort):** click a column header for ascending, descending, then the server's order again. Go orders all kept rows by the column's type (`internal/query/sort.go`), NULLs last both ways, without running the query again. The first sort shows a notice at the top right saying so, until "OK, don't show again" is chosen (the canvas writes it in the toolbar; the owner preferred the notice). Text is ordered without regard to case, which can differ from the database's own collation.
- **Built (find):** the Find box of the canvas, at the right of the result header. Go searches every kept row without regard to case, in the order on screen (`internal/query/find.go`), and lists up to 10,000 matches; NULL is not a text to find. Matches are tinted and the current one outlined; going to one turns to its page. Enter and Shift+Enter step, Escape clears. No ⌘F: the editor uses it for its own search.
- **Dropped (row details):** a side panel with one row in full was built and removed; the owner found it pointless. Long values are read with Expand.
- **Built (copy):** a Copy menu on the result header writes every kept row, in the order on screen, as CSV, JSON or INSERT (`internal/query/export.go`), and puts it on the clipboard through the Wails runtime. CSV writes NULL as nothing and `''` as `""`. INSERT names the source table when all columns come from one and none is renamed, else `table_name`. A bytea cut on reading stays cut, and the copy says how many were. This ends stage S4 apart from virtual scrolling, which the owner dropped by keeping the pager. Export to a file came with stage S8.
- **Built (selection):** rows are selected as in a macOS table: click, Shift+click for a range, Cmd+click to add or remove, Cmd+Shift+click to add a range, Cmd+A for all, arrows (with Shift to extend) across pages, Escape. A selection lasts across pages and is dropped on a new run or a new sort. The Copy menu offers the selection or the whole result; Cmd+C copies the selection as tab-separated values; a right click keeps a selection it lands in. A right click on one row also offers "Copy row as SQL", an INSERT statement.

### Stage S5: transactions and safety UX (S to M)
- Transaction indicator with Commit and Rollback, write confirmations, the read-only and production flags, and reconnect when the connection drops.
- Done when: tests cover a dropped connection and a failed transaction.
- **Built (Begin):** a Begin button beside "Auto-commit"; the badge of an open transaction says how many statements ran in it and for how long, as on the canvas. The session counts them (`followTx` in `internal/query/session.go`): a failed statement is not counted, and COMMIT AND CHAIN starts a new count.
- **Built (transaction list):** asked for by the owner; not on the canvas. While a transaction is open, a table above the result lists every statement run in it since it began, failed ones too, so it can be read before Commit (the last 500). It empties on Commit, Rollback or a lost connection. A rollback to a savepoint is listed like any statement and does not mark what it undid.
- **Dropped (isolation and read-only transactions):** built as a menu beside Begin, then removed by the owner: read only belongs to the connection. Both can still be typed (`BEGIN ISOLATION LEVEL SERIALIZABLE READ ONLY`).
- **Built (connection safety):** a connection can be read only (every session starts with `default_transaction_read_only`, schema reads included) and can have a statement timeout for query tabs. Read only, recommended for production, is shown with Production when adding a connection; the timeout is under Advanced. Read only is a guard against mistakes, not a permission. Changing either closes the open sessions of the connection.
- **Built (production):** a connection marked Production asks before running anything that is not clearly a read, `DO` and `CALL` included; Begin, Commit and Rollback do not ask. It reads the words of the statement, so a function called by a `SELECT` can still write.

### Stage S6: history and saved queries (M)
- Query history per connection, searchable in the Cmd+K palette. Saved queries with folders.
- **Built (history):** every run from a query tab is kept per connection, failed and cancelled ones too, the last 1,000; Begin, Commit and Rollback are not. Passwords written in the SQL are masked, and scripts over 100 KB are not kept. It is searched in the palette, where Enter opens the query in a new tab and runs nothing. Not built: the History sidebar tab of the canvas, and history of a deleted connection.
- **Built (shortcuts):** the owner wants VS Code's keys. Cmd+P searches and Cmd+Shift+P (or ">") finds commands, replacing Cmd+K; Cmd+N is a new query tab, replacing Cmd+T; Shift+Option+F formats. The canvas still shows Cmd+K.
- **Built (saved queries):** Cmd+S saves a tab under a name for its connection, and writes back to it afterwards; Cmd+Shift+S saves a copy under another name. They are found with Cmd+P by name or SQL, one tab per saved query, and deleted there after a question. Not built: folders, renaming, undo of a delete and the Saved sidebar tab of the canvas.

### Stage S7: structure, DDL and more objects (M)
- The structure tab, a `CREATE TABLE` view of a table, and views, materialized views, functions, sequences and extensions in the tree, plus schema search in the palette.
- **Built (structure tab):** opened from the button on a table in the tree or its right-click menu: columns, links, indexes, constraints and, for a table, the rebuilt CREATE TABLE. Read from the sidebar's snapshot, so Refresh updates it (the constraints and indexes have a call of their own since stage P). Not kept across restarts. Not yet: view definitions, Show on map, other objects, extensions, schema search.
- **Built (views told apart):** asked for by the owner: each relation has an icon, and views and materialized views have their own, in the link colour.
- **Built (table search):** Cmd+P also finds tables and views of the active tab's database by name or column, system schemas left out. Enter opens the structure, Alt+Enter browses the rows.
- **Changed (rows first, the owner's choice):** in Cmd+P and in the tree, Enter opens a table's rows and Alt+Enter its structure. Shift+Enter ran the statement at the cursor for a while; it is ⌘↵ again (the owner's choice), and Shift+Enter adds a line; ⇧⌘↵ still runs everything. The tree no longer opens a table to its columns; only a partitioned table opens, to its partitions. The filter still searches the columns.
- **Built (functions, sequences, enum types):** after the tables and views of a schema, the tree lists its functions, procedures and aggregates (with their argument types, so overloads differ), its sequences and its enum types, as flat rows with the kind at the right. The filter finds them by that label. They have no action on a click; the right-click menu copies the name. Left out: members of extensions (so pgcrypto's functions do not fill `public`), the sequences of identity columns (those of serial columns are listed), domains, composite and range types, and every system schema. Not in the palette or in completion. **Dropped:** extensions in the tree.
- **Built (view definitions):** the structure of a view or materialized view shows its SELECT under Definition, as `pg_get_viewdef` prints it, and its DDL tab writes `CREATE VIEW` or `CREATE MATERIALIZED VIEW` with the indexes of a materialized view. Copy CREATE VIEW copies it. Not shown: the view's options (`security_barrier`, `check_option`), whether a materialized view has data (`WITH NO DATA`), grants and comments.

### Stage S8: export and EXPLAIN (M)
- Export to a file streams in Go as a job. An EXPLAIN and ANALYZE viewer.
- **Built (export):** an Export button beside Copy, and Cmd+E, write the result on screen or its selected rows to a file as CSV, JSON or SQL inserts (`internal/query/export_file.go`, `features/sql/results/export-*`). Only the rows that were kept are written, unless the result was cut short and "All rows" is chosen: Go then runs the stored statement again on the same session, in `BEGIN READ ONLY` and rolled back, and streams it. That needs a statement that reads and no transaction open; a function that writes is refused by the server. The rows then come in the server's order, not the grid's, may differ from those on screen, and the tab is busy until it ends. The file is written next to its place under a hidden `.partial` name and moved there when complete, so a failed or cancelled export leaves the old file as it was. One export at a time; its window can be hidden. Closing the tab stops an "All rows" export and leaves the others running; closing the app stops them all. CSV is UTF-8 without a BOM, with LF, and NULL as nothing or as the word NULL (the text "NULL" is then quoted). A value that starts like a formula (`=`, `+`, `-`, `@`) is not altered, so a spreadsheet may run it. A bytea cut on reading stays cut in the kept rows, and the app says how many were; "All rows" writes them whole. The job takes an id the frontend chose (`jobs.StartAs`), which settles the note of stage F1.
- **Built (EXPLAIN):** the Explain button and the "Explain query" command show the plan of the selection, or of the statement at the cursor, under a Plan tab beside the rows; Run with ANALYZE measures it. `Session.Explain` (`internal/query/explain.go`) is apart from `Run`: both kinds work in a transaction, or behind a savepoint of the open one, that is always rolled back, and nothing goes to the history or the transaction's count. Measuring a statement that is not clearly a read asks first, on production too. Sequences and effects outside the database do not roll back, and the dialog says so. `plan.go` flattens the JSON: rows count every loop, and times under a Gather are divided by the processes that took part. The time of a WITH query is taken from its longest scan, and that of a subquery that runs once from the first step long enough to hold it, as the plan does not name its user. The next run takes the plan away. Running a typed `EXPLAIN` still shows its plain rows. Left out: buffers, index conditions and workers (all in Copy JSON).

### Stage S9: editing with review (M)
- Stage cell edits and row deletes as a generic change set, review with before and after and per-table affected counts, apply in one transaction with parameterised statements. Tables without a primary key are read-only with a clear reason. Concurrent changes are detected. Commit is final (decision 6). The change set is generic, so approved AI changes reuse it later.
- **Built (S9):** double-click or F2 edits a cell, the right-click menu has Set NULL and Delete row, and the Delete key deletes the selected rows (as in TablePlus); changes stay staged through sorting and paging until Review, and Apply writes them in one transaction. After that the query runs again, with the same sort and page and without a history entry; the applied SQL is in the history.
- **Built (S9 with S8):** explaining keeps the staged changes: their bar stays under the plan, and applying from there shows the new rows in place of the plan. An export writes the rows as they were read, and its dialog says when staged changes are left out. While an "All rows" export has the session, a run is stopped before it asks to discard them.
  - **What can be edited:** the rows of a plain `SELECT` from one table that shows its whole primary key. A view, a join, a grouping, a key column, a generated column or a key of an unusual type is read-only, and a double-click says why. So are rows read inside an open transaction.
  - **How it is written** (`internal/query/changes.go`, `apply.go`): every row is locked and its shown values compared with what was read, before the first write; each statement must touch exactly one row, or all is rolled back. Values are parameters. A value too long for its column is refused, not cut. At most 1,000 rows at a time.
  - **Known limits:** a number is rounded to the scale of its column and a trigger can change a value, as with any UPDATE. Only the columns in the result are compared, so a change to another column is not a conflict.
  - **Linked rows** (`linked.go`): when rows are deleted, the review names the other tables that a foreign key would change: those that lose rows (`ON DELETE CASCADE`, followed through further tables) and those whose link is cleared (`SET NULL`, `SET DEFAULT`). Tables linked directly have a count, up to 1,000+, when it is quick and exact. If the check fails, the review says so. Not covered: what triggers do, and `ON UPDATE` actions set off by a cleared link.
  - Not built: inserting rows, the row inspector of the canvas.

### Stage R: relations map (M)
- Backend returns tables, links and areas. Frontend draws the map with the hover and path-finder behaviour, the list view and the "One table" view for large databases.
- Done when: a 9-table and a 180-table database both open fast.
- **Built (R, PR 1):** the relations layer, without the drawn map. The snapshot says for each foreign key its delete rule, whether an index covers it (a valid btree or hash index that is not partial, with the columns of the key first) and whether PostgreSQL made it for a partition. `features/relations`: `graph.ts` (pure: the graph, the neighbours of a table, the SELECT that joins a link), `store.ts`, and the layer with "One table" (six tables a side, then "Show N more", a finder, a way back), the List, and the details of a link. It opens with "Show relations" in the structure tab, the tree's menu and the palette (no shortcut: Shift+Cmd+M is Problems in VS Code); without a table it starts on the one with the most links. "Open in SQL editor" does not run. The names are written with their schema in the SQL, so that the `search_path` cannot pick another table.
- **Decided:** several schemas are told apart by the schema's name, since PostgreSQL has no areas. **Dropped:** Ask AI, the button in the results toolbar, zoom and dragging. "Show relations" takes the canvas's name, "Show on map", with PR 2.
- **Built (R, PR 2):** the drawn map and the path finder, all in `features/relations`. `layout.ts` (pure, no dependency) puts a table to the right of those it points to: links of a cycle that lead back are turned round, tall columns are split, a line that passes a column has a track of its own so that it never crosses a table, lines to the same table share their tracks, and groups that no link joins stand apart. The same links in any order give the same picture. `map-view.tsx` draws up to 40 linked tables, fits them in the space down to 75% and scrolls below that. A click picks a table or a link, the arrow keys move between tables; the links are reached with the keyboard from the details of a table. `paths.ts` finds the shortest path over the keys in either direction, and up to two others of at most four links (more only if they are as short as the shortest). Its JOIN opens in the editor without running. Above 40 linked tables the layer starts on One table, and Map draws only the tables of a path. Measured on one Mac: layout 2 ms at 40 tables and 0.15 to 0.25 s at 2,000 (never drawn), paths under 1 ms and 3 to 7 ms.

### Stage 3b: SSH tunnel (S to M)
- SSH tunnel with `golang.org/x/crypto/ssh` (host key check, agent or key file), and a connection manager (list, edit, duplicate, test).
- Done when: it works through a Docker bastion in CI.
- **Built (3b):** `Duplicate` and `TestSaved` (`internal/conn/manage.go`), and Test and Duplicate in each row of the connection list, with the result in the row. The SSH tunnel is `internal/sshtunnel`: one lazy SSH connection per saved connection and its SSH settings, shared by its pools and sessions, with a keepalive every 15 s and closed after 60 s without use. It feeds pgx through `DialFunc`, which always dials the configured database (an SSH channel reports 0.0.0.0:0, and pgx sends a cancel there), and `LookupFunc` leaves the name to the SSH server. A `net.Pipe` per connection gives pgx the deadlines that SSH channels lack. TLS stays end to end.
  - **Host keys:** read from `~/.ssh/known_hosts` and an app-owned `known_hosts`, written only to the second. An unknown key is a question with its fingerprint (`withTrust` in `ssh-trust.ts` asks, trusts and runs the call again); Go saves only a key it saw itself. A changed or revoked key is refused with its file and line, and nothing skips the check.
  - **Secrets:** passwords go to Go as `model.Credentials{Password, SSHSecret}`, which prints and logs as redacted. The SSH secret is in the keychain under `<uuid>/ssh`, and is dropped when the SSH host, port, user, way to sign in or key changes, so that it never goes to another server.
  - **Tests:** an SSH server inside the tests (`internal/pgtest/sshfake`), and OpenSSH in the database job of CI (`scripts/ssh-test-server.sh`).
  - **Left out:** `~/.ssh/config`, jump hosts, the Windows agent, a file dialog for the key.

### Stage P: polish for the SQL client (M)
- Windows and Linux builds checked, the accessibility pass on real screens (including a screen reader), keyboard shortcuts documented, and performance checks on large databases.
- **Built (large databases):** measured on 10,001 tables with 100,000 columns and 9,000 foreign keys in four schemas (`scripts/large-database.sql`), then only what was slow was changed.
  - **Reading the schema** took most of the time, and most of that was the server writing SQL for every constraint and index. `pg_get_constraintdef`, `pg_get_indexdef` and `pg_get_viewdef` left the snapshot: `SchemaAPI.GetDefinitions` (`internal/schema/definitions.go`) reads them for one relation, when its structure is shown. The structure tab shows the columns and links at once, and the rest a moment later or an error with Try again. The snapshot gives the columns of a key by number and Go finds their names.
  - **Completion:** lang-sql compares every table of a schema with every other one to build its list, and did it for each tab and each reading. `features/sql/name-completion.ts` takes its place, and makes a list when it is first asked for. It also knows the aliases inside a subquery and in an UPDATE.
  - **The tree** draws only the rows on screen and the current one (`shared/hooks/use-visible-rows.ts`), so the limit of 500 rows is gone. Each row says its place and the number of rows (`aria-posinset`, `aria-setsize`), since a screen reader cannot count them. Another filter or schema starts at the top.
  - **Left as they were, quick enough:** the table search of Cmd+P, the completion of columns, the graph and the finder of the relations layer, its list (500 rows at a time).
  - **Numbers,** on one busy Mac with PostgreSQL 17 in a VM, and the interface in headless Chromium on a fake backend (not the webview of the app):

    | | Before | After |
    |---|---|---|
    | Read the schema, first time on a connection | 9 s | 2.5 s |
    | Read it again | 5 to 6 s | 1.1 to 1.7 s |
    | Size of the snapshot | 16.2 MB | 12.2 MB |
    | Snapshot to tree on screen (all tables in one schema) | 0.6 s (1.7 s) | 0.2 s (0.2 s) |
    | New tab (all tables in one schema) | 0.46 s (0.94 s) | 0.02 s (0.02 s) |
    | First key in the filter, then the next | 190 ms, 30 to 100 ms | 100 ms, 13 to 24 ms |
    | Open Cmd+P | 160 ms | 75 ms |
    | Open the relations | 150 ms | 100 ms |
## Stages, phase 2: the AI-native part (later)

Not started until the SQL client is solid. Everything below was planned with the owner's decisions in mind (embedded `puna` in a helper process, Windows through an HTTP provider, commit is final). Run the spike first, then the guard, then the screens.

### Stage A1: model spike (S, first thing in the AI phase)
Goal: find out, with numbers, whether a model on an ordinary laptop can do the job, before any AI screen is built. Throwaway code, not product code (in-process cgo is fine here). The thresholds are written down before running. Run it now on CPU through `puna`: answer quality does not depend on the backend, and only the speed numbers need repeating when `cria` gets Metal.
- **Models:** Qwen2.5-Coder 1.5B, 3B and 7B, Llama 3.2 3B, Qwen2.5 14B (32 GB machines only, as a quality ceiling) at Q4, plus one external model as the ceiling. The `puna` catalog has only one coder model today, so the others come from a catalog list of our own. Check each model's licence first (not verified).
- **Plan format:** the model answers under a JSON Schema (`Options.JSONSchema`), so the plan always parses. Note that `pattern` is not supported, so the SQL text inside it cannot be constrained and is checked by the safe executor.
- **Data:** the 9-table shop schema (the canvas sample) and a synthetic 180-table schema, to test schema pruning. Pruning uses table names and foreign keys, since `puna` has no embeddings yet.
- **Questions (40):** 15 questions from the canvas with paraphrases, 8 multi-step, 5 ambiguous (the right behaviour is to ask back), 5 it should refuse, 5 write requests (it must flag them for review), and 2 with injected text in row values.
- **Scoring:** execution accuracy (result sets compared with hand-written correct queries, order-insensitive unless the question asks for an order), how often the plan parses, and the unsafe rate, which must be 0. Three runs each to measure variance.
- **Speed:** record prompt-reading and generation speed separately, cold and warm (a warm run has the schema prompt already cached), plus time to first token, peak memory and download size. `puna bench` measures only generation speed today, so the spike adds its own prompt-reading timing. The context size must be set explicitly, because the default is at most 4096 tokens.
- **Hardware:** an M1 or M2 with 8 GB and with 16 GB, the 2019 Intel i7 laptop that `puna` already measured, and a Linux desktop with AVX2. Windows only through the HTTP provider (decision 13).
- **Thresholds (confirmed by the owner, written down before running):**

| Machine | Median warm time to a plan | Cold prompt reading |
|---|---|---|
| 16 GB Apple Silicon | 20 s or less | 30 s or less |
| AVX2 Intel laptop, 8 GB budget | 45 s or less | not set |

  On every machine: first token in 3 s or less, execution accuracy of at least 75% on the shop schema for the best model that meets the time limit, and 0 unsafe.
- **Expectation, from `puna`'s own measurements:** a plan is about 150 to 300 output tokens. A 3B model at 11 tokens per second on the Intel laptop takes 15 to 25 s, and a 7B model there takes about a minute, which is not usable. On Apple Silicon (CPU) a 3B model runs at about 41 tokens per second and an 8B model at about 16. So expect 1.5 to 4B models everywhere, and 7 to 8B only on Apple Silicon or fast desktops. Prompt-reading time is an estimate (10 to 40 s cold for a 2,000-token schema), not a measurement.
- Done when: a short report says which model size is usable per machine class, whether Ask AI can ship as designed or needs a different promise (for example slower answers with a clear "working" state, or a smaller default model), and which `puna` issues block it.

### Stage A0: AI guard (M)
The part of the old safe executor that only matters for generated SQL, built on the stage S1 engine with an "ai" policy: `BEGIN READ ONLY`, one statement per call, the deny list of functions and statements (see "The AI guard" above), `DISCARD ALL` or throwing the connection away, the superuser warning, and the escape-attempt tests.

### Stage A2: Ask AI, engine (L)
Needs the S1 engine, the A0 guard and the spike result. Also adds the AI setup step to first run: `hardware.Detect` plus `Recommend` over pureSQL's own embedded model catalog, the download as a job with progress, cancel and resume, or an API key in the keychain. On Windows, detect a local Ollama or LM Studio, or take an API key.
- `ai.Provider{Info, Status, Stream}` with `Request{Messages, JSONSchema, MaxTokens, Seed}`, and a separate `ModelManager{Recommend, Download}`. `Info` returns the name, model and local or remote, so the UI always shows which AI is answering. Two implementations: the local one (the `puna` helper process, decision 12) and an OpenAI-compatible HTTP one (Windows, and external AI later). The helper is `cmd/puresql-ai`, started on demand by `internal/ai/local`.
- Each call is a job from the stage F1 registry. `Cancel(id)` cancels the context, which sends a cancel message to the helper, which cancels `puna`'s context. Events: `job:<id>:progress` carries a download (`done`, `total`), a model load, or a token. `:done` carries the usage, `:error` carries new codes `AI_NOT_READY`, `MODEL_MISSING`, `DOWNLOAD_FAILED`, `CONTEXT_FULL` and `AI_CRASHED`.
- The plan is produced under a JSON Schema. Schema pruning for large databases uses names and foreign keys.
- The prompt builder with the schema rules above, plan parsing, the approval step (this time, all the time, decline) with stored per-connection grants that can be undone, and execution through the safe executor. Model streaming and download progress use the job events from stage F1.

### Stage A3: Ask AI, screens (M)
- The conversation view: goal, plan, run, answer with sentence and table, the explanation panel, "Open in SQL editor", follow-ups, the "This looks wrong" correction loop, and every failure state from the canvas. Questions saved in the store and shown in the sidebar.
- Done when: the sample questions pass at the accuracy the spike set, and no generated statement can write.

### Stage A5: workflows (M)
- Workflow model (ordered steps, named results passed between steps), create from a question, edit (rename, reword, reorder, delete), run, run history. Steps that change data use the stage S9 review on every run.
- Done when: a three-step workflow runs twice with the same result, a failed step stops the run and says why, and a data change always waits for approval.

### Stage A4: library and external AI (M)
- The library page for questions and workflows (search, filter, rename, duplicate, delete with undo), then external AI providers with a clear statement of what data is sent, local AI on Windows once `cria` supports it, and Metal offload on Apple Silicon once it is merged.


## Order

Phase 1 (SQL client, no AI): 0a, 0b, F1, F2, 2, 3a, then S1 to S9, then relations (stage R), SSH tunnel (3b) and polish (P). The SSH tunnel can move earlier if someone needs a bastion.

Phase 2 (AI-native, later): A1 spike, A0 guard, A2 engine, A3 screens, A5 workflows, A4 library and external AI.

## What to build now so the AI phase does not force a rewrite

- The query engine takes a policy (`Run(ctx, session, Request{SQL, Policy})`), and results are referenced by ID and paged, so the grid and the engine are reused by Ask AI.
- The job and event registry from stage F1.
- Tab and view models as tagged unions (`kind: query | table | ...`).
- A store with migrations, and an `origin` column (`user` or `ai`) on history and saved queries.
- A serializable schema snapshot with the foreign-key graph.
- A generic change set in S9, reused for approved AI changes.
- Do not build `ai.Provider` or the `ai` package yet. They are cheap to add later.

## Not in this plan

Creating and importing tables, branching workflows, databases other than PostgreSQL, AI inside the SQL editor, and per-database AI notes. They are parked in `docs/ideas.md` or not designed.

## Top risks

Phase 1 (SQL client):
1. The query engine is the base of the product. Sessions per tab, transaction state, cancel and paging must be right before anything is built on them. The integration tests and the fuzzed lexer are required, not optional.
2. Large results. 100,000 rows must not freeze the app (server-side paging, a virtualised grid).
3. Cross-platform testing (keychain on headless Linux, SSH tunnel, TLS verification) needs real infrastructure in CI, and the native window frame must be confirmed on Windows and Linux.
4. Commit is final. Staged edits and the write confirmations are the only protection, so they must be clear.

Phase 2 (AI-native, later):
5. If a generated statement can write or escape, the product fails. The A0 escape-attempt tests are required.
6. Prompt injection and the amount of data sent to a model.
7. A local model may not be accurate or fast enough on a normal laptop. `puna` is CPU only for now, so a 3B model takes 15 to 25 s for a plan on an older Intel laptop. A 180-table schema may not fit the context.
8. `puna` is pre-alpha (no tagged release, the API changes between versions) and supports macOS and Linux only. x86 machines without AVX2 must fail cleanly, not crash. The helper adds a second binary to sign and notarize, and model licences are not checked yet.
