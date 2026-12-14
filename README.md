# README

## Overview 

Pure is a graphical user interface (GUI) designed to help users create, access, query, and edit relational databases. With a powerful AI assistant integrated into the application, you can generate SQL queries based on human-readable descriptions, making it easier to interact with databases without needing to write complex queries manually. Additionally, users can save queries to their personal collection for future use.

## Features

- Graphical User Interface (GUI): Easy-to-use interface for managing and interacting with relational databases.
- AI-Powered Query Generation: Provide a natural language description, and the AI assistant will generate the corresponding SQL query for you.
- Query Collection: Save your queries for quick access and reuse in future database interactions.
- Database Connectivity: Supports connecting to multiple types of relational databases (e.g., MySQL, PostgreSQL, SQLite).
- Real-time Results: View query results instantly within the interface.



## Installation 


### Prerequisites 


## Contribute

### Technologies used 

- **App**: Wails (Go for backend, HTML/CSS/JS for frontend)
- **AI assistant**: Ollama
- **Database support**: PostgreSQL


### Installation

Before running the project, make sure you have the following installed:

Go (for backend development with Wails)
Node.js (for frontend development)
Wails (for building and running the Wails application)
A compatible database (e.g., PostgreSQL) with the correct drivers or connection configuration.

#### Step 1: Run the Application

To run in live development mode using wails:

```bash
wails dev
```

This will run a Vite development server that will provide very fast hot reload of your frontend changes. If you want to develop in a browser
and have access to your Go methods, there is also a dev server that runs on <http://localhost:34115>.

##### Debugging

- **Web inspector in the app window.** Under `wails dev`, right-click in the SQL editor or a text field and choose **Inspect Element** (macOS shortcut: `Cmd+Option+I`). It has the console, network, React state in the elements tree and the sources with breakpoints. A packaged build has no inspector unless you build it with `wails build -debug` (or `-devtools`).
- **Browser with the Go methods.** Open <http://localhost:34115> in Chrome or Safari while `wails dev` runs. It is the same frontend, with hot reload, the browser's own dev tools, and the Go calls available. The window features that only exist in the desktop shell (the native title bar, file dialogs) do not work there.
- **Call a Go method by hand.** In the console of either one, the bound methods are on `window.go.app`, for example `window.go.app.SchemaAPI.GetSnapshot`. They return promises, and a failure is a JSON string with a `code`. Paste one line at a time, and use `.then` rather than top-level `await`, which some consoles (Safari) do not accept over several lines:

  ```js
  window.go.app.ConnectionsAPI.ListConnections().then(cs => { window.id = cs[0].uuid; console.log(cs.map(c => c.name)) })
  window.go.app.SchemaAPI.ListDatabaseNames(window.id).then(console.log)
  window.go.app.SchemaAPI.GetSnapshot(window.id, "", false).then(s => { window.snap = s; console.log(s) })
  window.go.app.SchemaAPI.GetSnapshot(window.id, "no_such_db", false).catch(e => console.log(String(e)))
  ```

  The second argument of `GetSnapshot` is the database (`""` is the connection's own) and the third reads it again when `true`.

  The list of methods is `frontend/wailsjs/go/app/*.d.ts`. Run `wails generate module` after you add or change a bound method, and `git checkout frontend/wailsjs/runtime` afterwards (it only changes file modes).
- **Go logs.** `wails dev` prints the Go side in the terminal. The app also writes `pureSQL.log` next to its database: `~/Library/Application Support/pureSQL/` on macOS. Passwords never reach it.
- **Reload the frontend.** Vite reloads on every save. To reload by hand, use the browser tab at `localhost:34115` (`Cmd+R`) or right-click in the SQL editor, then **Reload**, in the app window. A reload forgets the tabs' sessions, and the app closes the ones it left behind on the server when the window loads again.
- **Reset the state.** See "Start from a fresh install" below to see the Welcome screen again.

##### Tests and checks

```bash
nvm use 22                                  # the frontend tests need Node 22.19 or newer
PURESQL_TEST_PORT=5432 PURESQL_TEST_PASSWORD=1234 scripts/check.sh
```

`scripts/check.sh` is what CI runs: Go vet, gofmt and tests, the frontend lint, format, typecheck, tests and build, and the site check. Without `PURESQL_TEST_PORT` the tests that need PostgreSQL are skipped. Point it at a throwaway server, because the tests create and drop databases and roles. To run one frontend test file: `cd frontend && npx vitest run src/features/sql`.


#### Step 2: Set up a database

1. **Create a Database**: Set up your database (e.g.,PostgreSQL) by creating a new database for the project.

```bash
docker run -d -P -p 127.0.0.1:5432:5432 -e POSTGRES_PASSWORD="1234" --name pg postgres:alpine
```

2. **Load Test Data**: To make testing easier, the project includes a dump.sql file that contains sample data for your database. You can import this dump into your database by running the following command:

```bash
docker exec -i pg psql -U postgres < dump.sql
```

#### Start from a fresh install (see the Welcome screen)

The Welcome screen (the first-run flow) only shows when there is no saved connection. To see it again, move the app's data folder aside, which holds the SQLite database of saved connections (`pureSQL.db`) and the log. Quit the app first.

| System  | Data folder                                  |
| ------- | -------------------------------------------- |
| macOS   | `~/Library/Application Support/pureSQL`      |
| Linux   | `~/.config/pureSQL`                          |
| Windows | `%AppData%\pureSQL`                          |

```bash
# macOS: move it aside, run, and put it back afterwards
mv ~/Library/Application\ Support/pureSQL ~/Library/Application\ Support/pureSQL.bak
wails dev
# when you are done: quit the app, then
rm -rf ~/Library/Application\ Support/pureSQL
mv ~/Library/Application\ Support/pureSQL.bak ~/Library/Application\ Support/pureSQL
```

Passwords saved in the system keychain stay (the service is called `pureSQL`). A new connection gets a new id, so the old entries are not used by it. Remove them in Keychain Access (macOS) if you want a fully clean start. Connections whose password is not saved never leave an entry.

#### Step 3: Build the Application (Optional)

To build a redistributable, production mode package:

```bash
wails build
```


## Contributing
We welcome contributions! If you have ideas for improvements, bug fixes, or new features, feel free to fork the repository and submit a pull request.


### Steps to Contribute:

1. Fork the repository.
2. Clone your forked repository locally.
3. Create a new branch for your changes.
4. Implement your changes and test them.
5. Submit a pull request with a detailed description of your changes. 

### Frontend Contributions:

If your pull request involves changes to the frontend (UI/UX), **please include screenshots or GIFs** demonstrating the changes you made. This helps reviewers quickly understand the visual impact of the changes and ensures consistency with the overall design.

The frontend is using shadcn ui components library <https://ui.shadcn.com/docs/components>

To add new ui components

```bash
npx shadcn@latest add button
```

## License
This project is licensed under the MIT License - see the LICENSE file for details.

## Roadmap
### Planned Features
- Advanced Query Templates: Offer users a set of pre-built query templates for common use cases (e.g., aggregations, joins, etc.).
- Query Optimization Suggestions: Provide AI-driven suggestions to optimize SQL queries for performance.
- Database Schema Visualization: Add a feature to visualize the structure of the database (tables, columns, relationships).
- Cross-Database Compatibility: Extend support to other databases like MySQL, SQLite, Microsoft SQL Server, Oracle, and MongoDB.
- Query History: Track and display the user's query history for easy access to previously run queries.
- Export Query Results: Allow users to export query results in various formats (CSV, JSON, etc.).


### Future Improvements
- Collaboration Features: Allow multiple users to collaborate on database queries and share saved queries with teammates.
- Customizable Themes: Provide users with the ability to choose or create custom themes for the UI.
