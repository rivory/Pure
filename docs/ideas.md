# Ideas for later

Things we want to remember but are not building yet.

## Branching in AI workflows

**Status:** parked (December 2026). The first version of workflows stays a straight line.

**Context:** the Ask AI redesign separates a one-off *question* from a *workflow*: several steps run in order, where a later step can use the named result of an earlier one. Workflows are a design only for now, on the "pureSQL redesign" canvas (page "Questions and workflows").

**The idea:** let a workflow take different paths depending on a result. For example: "if more than 10 customers waited too long, do this, otherwise do that".

**Why not yet:** a straight line is much easier to read, and to fix when a step fails. Today the only condition is that a workflow can stop when a step finds nothing.

**To work out when we come back to it:**

- How a condition is written: in plain words, or as a rule on a result (row count, a value).
- How the two paths are shown without turning the step list into a flowchart that is hard to follow.
- What a later step can use when the result it needs comes from a path that did not run.
- How past runs show which path was taken.
- Changes to data must still stop for approval on every path.

## Tabs that follow their connection, grouped by colour, vertical or horizontal

**Status:** parked (December 2026). Decided in a chat during S1 PR 4a. Not designed on the canvas yet, so draw it there before building.

**Context:** in 4a every query tab keeps the connection its session was opened on, and the tab shows the connection name. Selecting another connection does not touch the open tabs. We looked at hiding tabs per connection (like workspaces) and chose not to: you could not compare two databases, and it makes the "tx-switch" dialog on the canvas pointless.

**The idea:**

- **The active tab decides the connection.** Clicking a tab on another connection switches the sidebar tree and the connection switcher to it. Picking a connection in the switcher opens or focuses a tab on that connection and hides nothing. The sidebar and the editor can never disagree about which server you are on.
- **Colour per connection, grouped like Chrome tab groups.** Each connection has a colour (chosen in the connection form; a connection flagged as production defaults to red, once that flag exists). Tabs of one connection sit together in a group with the connection's name and colour. The colour also shows as a thin edge on the editor and on the sidebar header, so a DELETE on production is hard to mistake for staging. This makes the `on <name>` label in the tab redundant.
- **Vertical tabs as a choice.** A setting (in Settings, next to the motion setting) puts the tabs in the sidebar as a vertical list instead of a horizontal strip, the way Arc does. Groups become collapsible sections with the connection's name and colour; the tabs of one connection sit under it. Vertical is probably the better home for many tabs across several connections, and it frees the vertical space above the editor.

**Why not yet:** it needs a canvas design first (the group header, the colour picker, the vertical layout, how a transaction open on a tab shows in the list), and the connection colour needs a migration (like the production and read-only flags, which are also not built).

**To work out when we come back to it:**

- Where the vertical tabs live: inside the connections sidebar, under the tree, or in a second narrow rail.
- How a group collapses, and whether closing a group closes its tabs (and rolls back open transactions, with the existing question).
- Drag to reorder tabs within a group, and to move a tab to another connection (does it keep its text and drop the session?).
- The default for new tabs on a connection: next to the last tab of its group.
- Contrast of the colours in both themes, and a second cue besides colour (the name and an icon) for people who cannot tell the colours apart.
- Whether the saved tabs of the "restored" canvas state keep their groups.
- What Arc does well that we can borrow: pinned tabs at the top (a saved query kept open), and a compact list that shows the first line of the SQL under the title.

## Keep the tabs when the app closes

**Status:** parked (December 2026). Decided in a chat during S1 PR 4a. Today the tabs and their text live in memory only, so quitting the app loses every unsaved query.

**The idea:** when the app starts again, the tabs come back. If that proves too hard, ask before quitting ("You have queries that are not saved. Quit anyway?") instead of losing them silently.

**Preferred: restore.** Save the tabs as they change (debounced), in the local database or a file next to it: for each tab its title, its text, its connection (by uuid) and which tab was active. On start, reopen them. The canvas already has a "restored tabs" state (`Sql.dc.html`, screen `restored`) with "Start fresh" and a dismiss, so the design exists.

**What does not come back:** sessions and open transactions. A server connection cannot outlive the app, so a restored tab starts with no session (the first run opens a new one), and the result of the last run is gone. If a tab had a transaction open when the app closed, say so on restore ("The transaction was rolled back when the app closed").

**Fallback: confirm on quit.** Wails has an `OnBeforeClose` hook that can ask the user. It could ask only when some tab has text or an open transaction. It does not help after a crash or a force quit, which is why restoring is better.

**To work out when we come back to it:**

- Where to save: a table in the app database (versioned like the other migrations) or a JSON file.
- Save often enough to survive a crash (a few seconds after the last keystroke), without writing on every key.
- A connection that was deleted in the meantime: restore the text on a tab with no connection, and ask which one to use.
- Passwords: nothing secret is saved, only the connection uuid and the SQL text. The SQL text can contain secrets the user typed, so it stays on this computer like the rest of the app data.
- Size limits for very large scripts, and a "Start fresh" that clears the saved tabs.
- How it fits with grouping tabs by connection (see "Tabs that follow their connection"): the groups and the colours are restored as well.

## CSV files for Excel

**Status:** parked (December 2026). Exports are plain CSV: UTF-8 without a BOM, commas, LF, values unchanged.

**The idea:** a "For Excel" choice in the export dialog. Excel on Windows reads a CSV without a BOM in the system's code page, so accents break when the file is opened with a double click, and in many regions it expects semicolons.

**To work out when we come back to it:**

- One choice that sets the BOM, the separator and CRLF together, or one for each.
- Whether that choice also protects from formulas (a value starting with `=`, `+`, `-` or `@`), which changes the data, so never by default.

## Open design decisions from the canvas redesign

**Status:** deferred (December 2026). The redesign on the "pureSQL redesign" canvas is complete. These are the points where Claude made a proposal and the decision was left open. Nothing here is built, and none of it blocks the rest of the design.

### Window size

- **Decided:** a hard minimum window of 960 by 640, opening at 1024 by 768. At 800 by 600 the three-column Ask AI screen and the first-run form do not fit.
- **Larger windows (still Claude's proposal):** the Ask AI conversation stops at 840px and centres, side panels stop at 344px, the relations drawing stays at 744px and centres.

### Large databases

- **Proposal:** a "One table" view on the relations map for databases with many tables (the sample shows 184), with a list view beside it.
- **Open:** the sample uses the shop tables plus invented names for the rest. Only the shop tables open.

### First run, Advanced

- **Decided:** the keychain choice belongs here, and it works on every system. The checkbox reads "Save the password on this computer" and a note names the store: Keychain on macOS, Credential Manager on Windows, the system keyring on Linux (for example with `zalando/go-keyring`). On Linux without a Secret Service the option is disabled and pureSQL asks for the password each time. The password is never written to a plain file or the connection settings.
- **SSL default (accepted with the keychain answer):** "Prefer encryption" for a local host (`localhost`, `127.0.0.1`, a socket), "Require encryption" for any other host with a note saying why. "Verify the server certificate and name" needs a root certificate. "No encryption" stays available and warns on a remote host.
- **Decided:** choosing a certificate check or an SSH tunnel makes those fields (root certificate, SSH host, SSH user) required before Connect works.

### Buttons and colour

- **Filled-button hover:** the style sheet specifies that filled buttons lighten 12% on hover. The current app has no hover on them.
- **Area colours:** customers, sales and catalog colours are below 4.5 to 1 contrast in light mode, so they are used for lines and borders only, never text.

### Ask AI

- **Remembered notes:** keep or drop "Remember this for shop?", the notes the AI keeps per database.
- **Opening screen:** whether SQL or Ask AI is what the app opens on.
- **Approvals:** what "approve all the time" covers. Proposed: per connection, read-only only, never production, undo in Settings and beside the plan, one prompt per workflow run.
- **Name:** "Quiet products review" replaced "Stock reorder list" because the products table has no stock column.
- **Library:** the saved questions and workflows library (search, filter, rename, duplicate, delete with undo).

### Command palette

- **`>` for commands (done):** as in VS Code, `>` in the palette shows commands and plain text searches content, today the query history.

### Creating tables, and importing into a new one

- **Status:** left out of the SQL mode design on purpose. To work out when we come back to it: creating a table from the structure tab or from a CSV file (importing into a table that exists is built), and how both go through the same approval and undo as other changes.
