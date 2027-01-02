# pureSQL: product context

Written December 2026 to give another person or model the full picture of the product, so they can ask business questions. It describes the redesign as designed on a canvas. Nothing in it is built yet unless it says so. What the owner has decided, what is Claude's proposal and what is unknown are kept apart: read the last section before treating anything as fact.

## In one paragraph

pureSQL is a desktop app for PostgreSQL that is **AI-native**: the user states a goal in plain words, the app shows a plan, runs it, explains the result, and can turn a good question into a repeatable workflow. It is also a complete SQL client, so nobody is locked into the AI. The AI that runs on the user's own computer comes first, external AI services come later, and nothing changes in the database without the user seeing and approving it.

## Status and phasing (updated December 2026)

- The first release is a complete PostgreSQL client with no AI. SQL mode, first run, the relations map and editing with review ship first, because they are the base of the product.
- AI-native stays the long-term difference, but Ask AI, approvals, workflows and the local model come in a later phase, once the SQL client is solid. The model spike is the first step of that phase.
- The build plan is written in `docs/build-plan.md`. The Ask AI switch is shown greyed out in the app until the AI phase, because the first users are testers.

## The strategy: stand out by being AI-native

The owner's intent is to push the AI-native side hard, so the product stands out in a market of SQL clients that add a chat box or an "explain this query" button to an editor. Their direction, in the owner's words, is a base SQL app plus an AI-native workflow, with the AI as a first-class mode and not an add-on.

What "AI-native" means in this design, concretely:

1. **The goal is the starting point, not the query.** The first thing in Ask AI is a goal ("Who are our best customers since October, and do we ship to them fast?"). SQL is what the app produces, not what the user must write.
2. **The plan is visible before anything runs.** Steps are shown with plain names ("Kept orders since 1 October", "Totalled spend for each customer"), then each step reports its row count and time as it runs. Nothing is a black box.
3. **Every answer can be checked.** A side panel explains the generated SQL part by part, and "Open in SQL editor" hands the exact query to the SQL mode. The user can verify, edit and keep going by hand.
4. **Questions grow into workflows.** "Add a next step" turns a one-off question into a workflow: several steps in a line, where a later step uses the named result of an earlier one. Steps can be renamed, reworded, reordered and deleted, and a workflow can be run again. This is the route from "I asked once" to "this is now how we check it every Monday". Sample workflows in the design: "Late shipment credits", "Monday revenue check", "Quiet products review".
5. **The user stays in control, by design.** Read-only questions ask for approval with three choices (this time, all the time, decline), like a tool permission prompt. Changes to data always go through a review that shows before and after for each row, and stop for approval on every path of a workflow. The AI proposes, the user decides.
6. **Wrong answers are a designed flow, not a dead end.** "This looks wrong" starts a fix, and the corrected answer is shown against the earlier one. Other failures have their own states: offline, no AI set up, model downloading, download failed, AI not responding, question unclear, request the AI cannot do.
7. **The AI runs on the user's computer first.** A model downloaded to the machine answers questions, and the app always shows which AI is answering. External services come after.

### Why that could be a market advantage (hypotheses, not validated)

These follow from the design. None has been tested with users or checked against competitors.

- **Trust:** a visible plan, an explanation and an approval step answer the main objection to AI near a production database, which is "what is it going to do to my data".
- **Privacy:** with the model on the user's computer, the questions and the data do not have to leave the machine. For external AI, what is sent is not yet decided.
- **Repeatability:** workflows turn an AI answer into something a team can reuse, which a chat box does not.
- **Both audiences in one app:** people who write SQL get a full client, and people who do not can still get answers, with the SQL always one click away.
- **Learning loop:** the explanation panel teaches SQL as people use it.

### Gaps and open questions on the AI-native side

- AI inside SQL mode (fixing or explaining the query being typed) is not designed. Today the AI lives in Ask AI, and the SQL mode is the place to continue by hand.
- Whether the AI keeps notes per database ("Remember this for shop?") is a Claude proposal the owner has not answered.
- Branching workflows ("if more than 10 customers waited too long, do this, otherwise that") are parked. The first version is a straight line.
- Which AI opens by default and whether the app opens in SQL or Ask AI is undecided.
- Quality of a model that runs on a normal laptop is unknown. The design assumes it is good enough for the sample questions. This is the biggest product risk and has not been tested.

## Who it is for

Not formally decided. The design assumes someone who has a PostgreSQL database and wants answers or small changes without writing every query by hand, and a teammate or owner who wants the same checks repeated. The sample database is a shop (customers, orders, products, payments, shipments), and the sample questions are business questions: best customers, late shipments, products nobody orders.

## Technology and status

- Desktop app built with Wails (a Go backend with a React frontend). Runs on macOS, Windows and Linux.
- PostgreSQL only for now. The first-run screen says so.
- Status: the whole app has been redesigned on a design canvas with a clickable prototype. The repo is on the existing foundation, with query calls deliberately disabled while the app foundation is worked on. A build plan is not written yet.

## The two modes

The app has two main modes, switched at the top: **Ask AI** and **SQL**. A search and command palette (⌘P, ⇧⌘P for commands) is the same in both. Relations (the foreign-key map) is not a third mode. It is a layer opened from SQL.

## Ask AI mode in detail

**A question**
1. The user types a goal.
2. The app shows the plan as steps.
3. Steps run, each with row count and time.
4. The answer is one sentence and a table. The side panel explains the SQL ("Part 2, explained"), with "Open in SQL editor" and "Copy".
5. Follow-ups: "Why is Lucie Martin slow?", "Cancel stale pending orders", "This looks wrong", "Add a next step".

**A workflow**
Several questions back to back, with named results passed between steps. Edit steps, run, and approve. Failed runs show what went wrong. Straight line only for now.

**Changing data**
A question that would change data goes through a review screen showing before and after, and applies only after approval.

**Approvals**
Read-only questions also ask: approve this time, approve all the time, or decline. The owner decided this. What "all the time" covers is still a proposal: per connection, read-only only, never production, undo in Settings and beside the plan, one prompt per workflow run.

**Saved work**
Questions and workflows appear in the sidebar, with a library page, search (⌘P), filter, rename, duplicate and delete with undo.

## SQL mode

- Tabs for tables and queries, and a database tree in the sidebar (schemas, tables, saved queries).
- Results grid with a row inspector for one row.
- Editing: change a cell, then "Stage". Changes are staged first, then reviewed and applied. Nothing is written silently.
- Structure tab for a table: columns, types, indexes, constraints and links, with "Show on map".
- Saved queries, Format (undoable with ⌘Z), Copy SQL, Duplicate connection, export of results in several formats.
- Connections and settings dialogs, including a connection test.
- Relations open from the structure tab, the menu of a table in the tree and the palette, not from the results toolbar.
- Creating a table, by hand or from a file, is not in this version. A CSV file can be imported into a table that exists.

## Relations map

A picture of how tables link through foreign keys, opened from SQL. Built so far: the "One table" view, the list and the details of a link. The drawn map, its colours and the path finder come next; PostgreSQL has no areas, so tables are told apart by schema.

- Tables are grouped into areas (in the sample: Customers, Sales, Catalog), each with its own colour used for lines and borders.
- A link takes the colour of the area it points to. The fork marks the many side. Pointing at a table lights up its links.
- Details panel, a path finder between two tables, and a list view.
- Large databases (the design shows 184 tables): a "One table" view shows a table in the middle with what links to it on each side, a finder and a back trail.

## First run

1. Welcome, with a small animation (database discs and a plug that follows the pointer).
2. Where is your database? Paste a connection URL or fill in host, port, user, password, database and a name.
3. Advanced (closed by default):
   - SSL mode. Default depends on the host: "Prefer encryption" for a local database, "Require encryption" for any other host. "Verify the server certificate and name" needs a root certificate. "No encryption" stays available and warns on a remote host.
   - SSH tunnel with a host and user.
   - "Save the password on this computer", stored in the system's own store: Keychain on macOS, Credential Manager on Windows, the system keyring on Linux. If Linux has no keyring, the app asks each time. The password is never written to the connection settings or a plain file.
   - A certificate check or an SSH tunnel makes its fields required before Connect works.
4. Connecting, with a clear "Could not sign in" state, then reading the database, then ready.
5. AI setup at the end: download a model to run on the computer, or use an external service with an API key. It can be skipped.

The app does not look for a local database on its own, and there is no bundled sample database.

## Look and behaviour

- Dark and light themes, one accent colour, and a written style sheet.
- Light animation by default, with one motion setting in Settings that follows the system "reduce motion" setting.
- Window: minimum 960 by 640, opens at 1024 by 768, grows without stretching.
- Keyboard use throughout, and text contrast checked in both themes. Not tested with a screen reader yet.

## Decided, proposed, unknown

**Decided by the owner**
- Two main modes plus Relations as a layer on SQL, not a third mode.
- The AI on the computer comes first, external AI after.
- Read-only AI questions ask for approval with three choices.
- Linear workflows for now, branching parked.
- First run: no local database detection, no sample database, AI setup at the end, keychain on every system, SSL default by host, required certificate and SSH fields.
- Hard minimum window of 960 by 640.

**Claude's proposals the owner has not answered**
- Wide-window caps (Ask AI column 840px, side panels 344px).
- Notes the AI remembers per database.
- What "approve all the time" covers.
- Renaming the sample workflow "Stock reorder list" to "Quiet products review".
- The library design.
- The large-database sample (the 184-table names are invented).

**Unknown, not researched**
- Pricing, licence, distribution and who pays.
- Competitors and exactly how they position AI. None were researched in this work.
- Which mode the app opens on.
- When external AI is added, which services, and what data is sent to them.
- Support for databases other than PostgreSQL.
- Creating a table, by hand or from a file.
- The build plan and release timing.

## Where the design lives

The design canvas "pureSQL redesign" holds every screen with a clickable prototype (link, file map and how to read it: `docs/design-canvas.md`). Open decisions are in `docs/ideas.md`.
