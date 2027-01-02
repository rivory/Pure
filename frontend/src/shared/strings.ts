// Every user-visible text of the app, in English, grouped by area. There is no
// i18n library yet: components import this object instead of writing literals.
// "Statement 1 ran", "Statements 1 and 2 ran", "Statements 1 to 3 ran".
function statementsRan(n: number): string {
  if (n === 1) return "Statement 1 ran"
  if (n === 2) return "Statements 1 and 2 ran"
  return `Statements 1 to ${n} ran`
}

// 14 ms, or 3.2 s from 1000 ms up.
function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}

// 1 row, 1,042,118 rows.
function countRows(n: number): string {
  return `${n.toLocaleString()} ${n === 1 ? "row" : "rows"}`
}

export const strings = {
  common: {
    undo: "Undo",
    defaultErrorTitle: "Something went wrong",
    errorTitle: "Error",
    requestFailedTitle: "Uh oh! Something went wrong.",
    tryAgain: "Try again",
    close: "Close",
    copyFailed: "Could not copy",
    copyFailedBody: "The clipboard refused it. Try again.",
  },

  app: {
    skipToContent: "Skip to content",
    modeLabel: "Mode",
    modeSql: "SQL",
    modeAskAi: "Ask AI",
    askAiLater: "Ask AI comes in a later version",
    searchButton: "Search tables, queries and actions",
    sidebarLabel: "Database",
    sidebarTabs: {
      label: "Sidebar",
      schema: "Schema",
      saved: "Saved",
      history: "History",
    },
    crashDescription: "This part of the app hit an unexpected error.",
  },

  firstRun: {
    welcome: {
      title: "Connect your first database",
      intro: "Then write SQL, or ask it questions in plain words.",
      add: "Add a connection",
      skip: "Skip for now",
    },
    skipped: {
      sidebar: "No connection yet",
      title: "Nothing to query yet",
      intro: "Add a connection when you are ready.",
      sql: "SQL",
    },
    details: {
      title: "Where is your database?",
      submit: "Connect",
      passwordRefused:
        "The server refused this password. Check it and connect again.",
    },
    connecting: {
      title: "Connecting",
      cancel: "Cancel",
      giveUp: "Gives up after 10 seconds",
      rows: {
        add: (host: string, user: string) =>
          `Find ${host} and sign in as ${user}`,
        open: (database: string) => `Open the database ${database}`,
        read: "Read the tables",
      },
    },
    failed: {
      signInTitle: "Could not sign in",
      connectTitle: "Could not connect",
      afterSaveTitle: "Connected, but the next step failed",
      afterSaveNote:
        "The connection is saved. Try again, or open the app and change it there.",
      checkPassword: "Check the password",
      backToForm: "Back to the form",
      startOver: "Start over",
      openApp: "Open the app",
      hints: {
        authFailed: "Check the user name and the password.",
        connRefused:
          "Check the host and the port, and that the server is running.",
        tls: "Check the SSL mode and the root certificate in Advanced.",
      },
    },
    ready: {
      title: (name: string) => `${name} is ready`,
      intro: "pureSQL found these tables.",
      noTables: "There are no tables yet in the public schema.",
      more: (count: number) => `and ${count} more`,
      start: "Start now",
    },
    addShortcutMac: "⌘N",
    addShortcutOther: "Ctrl N",
    addCommand: { title: "Add a connection", keywords: ["new", "database"] },
  },

  palette: {
    label: "Command palette",
    description: "Type to find a command, then press Enter to run it.",
    placeholder: "Type a command",
    empty: "Nothing matches. Type > for commands.",
    searchPlaceholder: "Search tables and queries, or type > for commands",
    tables: "Tables",
    shortened: (group: string) => `${group}, type to find more`,
    column: (name: string) => `column ${name}`,
    hintStructure: "show structure",
    hintRename: "rename",
    hintCancel: "cancel",
    history: "History",
    saved: "Saved",
    hintOpen: "open in a new tab",
    list: "Commands",
    hintMove: "move",
    hintRun: "run",
    hintClose: "close",
  },

  commands: {
    groups: {
      tabs: "Tabs",
      connections: "Connections",
      view: "View",
    },
    save: {
      title: "Save query",
      keywords: ["keep", "name"],
    },
    saveAs: {
      title: "Save query as",
      keywords: ["copy", "rename"],
    },
    newTab: { title: "New query tab", keywords: ["add", "editor", "open"] },
    runQuery: {
      title: "Run statement at the cursor",
      keywords: ["execute", "query", "sql"],
    },
    runAll: {
      title: "Run the selection, or everything",
      keywords: ["execute", "query", "all", "sql"],
    },
    cancelQuery: { title: "Cancel the run", keywords: ["stop", "query"] },
    explainQuery: {
      title: "Explain query",
      keywords: ["plan", "analyze", "cost", "slow", "sql"],
    },
    formatQuery: {
      title: "Format query",
      keywords: ["tidy", "indent", "beautify", "sql"],
    },
    exportResult: {
      title: "Export these results",
      keywords: ["save", "file", "download", "csv", "json", "sql"],
    },
    importCsv: {
      title: "Import CSV",
      keywords: ["file", "load", "copy", "table"],
    },
    exportProgress: {
      title: "Show the export",
      keywords: ["progress", "file", "cancel"],
    },
    closeTab: { title: "Close tab", keywords: ["remove", "editor"] },
    reopenTab: {
      title: "Reopen closed tab",
      keywords: ["restore", "undo", "editor"],
    },
    switchConnection: {
      title: "Switch connection",
      keywords: ["database", "server", "change", "pick"],
    },
    dumpDatabase: {
      title: "Dump database",
      keywords: ["backup", "export", "save", "file", "pg_dump", "sql"],
    },
    newConnection: {
      title: "New connection",
      keywords: ["add", "database", "server", "postgres"],
    },
    toggleTheme: {
      title: "Toggle theme",
      keywords: ["dark", "light", "appearance", "mode"],
    },
    settings: {
      title: "Settings",
      keywords: ["preferences", "motion", "animation", "appearance"],
    },
    showRelations: {
      title: "Show on map",
      keywords: [
        "relations",
        "foreign",
        "keys",
        "links",
        "joins",
        "path",
        "references",
      ],
    },
    toggleSidebar: {
      title: "Toggle sidebar",
      keywords: ["collapse", "expand", "hide", "show", "navigation"],
    },
  },

  settings: {
    title: "Settings",
    description: "Changes apply at once and are saved on this computer.",
    theme: "Theme",
    themes: { dark: "Dark", light: "Light" },
    motion: "Motion",
    motions: {
      system: "Follow the system",
      full: "Full, small movements that show what changed",
      calm: "Calm, fades only",
      off: "Off",
    },
    motionHint:
      "Following the system means calm when your computer asks to reduce motion, and full otherwise.",
    sectionsLabel: "Sections",
    sections: { general: "General", shortcuts: "Shortcuts" },
    shortcuts: {
      groups: { query: "Query", results: "Results", app: "App" },
      run: "Run the statement at the cursor",
      runAll: "Run the selection, or everything",
      cancel: "Cancel the run",
      format: "Format SQL",
      complete: "Suggest completions",
      save: "Save the query, or review the staged changes",
      saveAs: "Save the query as",
      renameSaved: "Rename a saved query, in its list",
      editCell: "Edit a cell",
      deleteRows: "Delete the selected rows",
      copyRows: "Copy the selected rows",
      export: "Export the result",
      search: "Search tables and queries",
      commands: "Commands",
      newTab: "New tab",
      closeTab: "Close the tab",
      reopenTab: "Reopen a closed tab",
      sidebar: "Show or hide the sidebar",
      settings: "Settings",
    },
  },

  connections: {
    title: "Connections",
    addDatabase: "Add Database",
    newConnection: "New connection",
    deleteConnection: (name: string) => `Delete ${name}`,
    databaseOn: (database: string, host: string) => `${database} on ${host}`,
    loadFailedTitle: "Error loading connections",
    setActiveFailedTitle: "Error setting active connections",
    deleteFailedTitle: "Could not delete the connection",
    connectionErrorTitle: "Connection error",

    fields: {
      name: "Name",
      username: "Username",
      password: "Password",
      host: "Host",
      port: "Port",
      database: "Database",
      ssl: "SSL",
    },
    placeholders: {
      database: "postgres",
      passwordUnchanged: "Unchanged",
    },
    sslModes: {
      automatic: "Automatic",
      prefer: "Prefer encryption",
      require: "Require encryption",
      verifyCa: "Verify the certificate (CA)",
      verifyFull: "Verify the certificate and the host name",
      disable: "No encryption",
    },

    form: {
      url: "Connection URL",
      urlPlaceholder: "Paste postgres://user:password@host:5432/database",
      urlHint: "Fills the fields below. The password stays in its field.",
      urlErrors: {
        notAUrl: "This is not a postgres:// or postgresql:// URL.",
        keyValue:
          "A host=... dbname=... string is not supported. Use a postgres:// URL or fill the fields.",
        manyHosts: "A URL with several hosts is not supported. Use one host.",
        invalid: "This URL could not be read. Check the port and any % signs.",
      },
      urlNotes: {
        allowMapped: "sslmode=allow was set to Prefer encryption.",
        unknownSslMode: (value: string) =>
          `The SSL mode "${value}" is not known, so it was left as it was.`,
        rootCertFile: (section: string) =>
          `A root certificate file in the URL is not read: choose the file under ${section}.`,
        sslMode: (mode: string) => `Under Security, SSL is now: ${mode}.`,
        ignored: (names: string[]) => `Not used: ${names.join(", ")}.`,
      },
      advanced: "Advanced",
      tabsLabel: "Sections",
      tabs: { general: "General", security: "Security" },
      hasErrors: "has errors",
      test: "Test connection",
      cancel: "Cancel",
      hideAdvanced: "Hide advanced",
      back: "Back",
      fillExample: "Fill an example",
      stackedHint:
        "PostgreSQL only for now. Encryption and SSH tunnels are under Advanced.",
      namePlaceholder: "Defaults to database@host",
      required: {
        host: "Enter the host.",
        username: "Enter the user name.",
      },
      portInvalid: "The port is a number from 1 to 65535.",
      timeoutInvalid: "The timeout is a number from 0 to 86400.",
      certificate: {
        label: "Root certificate",
        choose: "Choose file",
        replace: "Choose another file",
        remove: "Remove",
        none: "No certificate chosen.",
        issuedBy: (issuer: string) => `issued by ${issuer}`,
        expires: (date: string) => `expires ${date}`,
        expired: "expired",
        loadFailed: "The certificate could not be read.",
        required:
          "Choose the root certificate of the server, or use the system's trusted certificates.",
        useSystem: "Use the system's trusted certificates",
        useSystemHint:
          "For servers whose certificate comes from a public authority.",
      },
      unixSocket:
        "Certificate checks do not apply to a unix socket. Choose another mode.",
      remoteWarning:
        "This sends data to a remote server without checking who it is, or without encryption. Anyone on the network path can read or change it.",
      autoHint:
        "Automatic encrypts the connection to a remote server but does not check who it is. Choose a verify mode to check.",
      savePassword: "Save the password in the system keychain",
      readOnly: "Read only",
      readOnlyHint:
        "Recommended for production databases. Refuses writes, unless SQL turns it off.",
      production: "Production",
      productionHint: "Asks before running anything that is not a read.",
      statementTimeout: "Statement timeout (seconds)",
      statementTimeoutHint: "For query tabs. Empty means no limit.",
      savePasswordHint:
        "Without it, you enter the password again each time you open the app.",
    },
    list: {
      description: "Choose a connection, change it or add one.",
      search: "Search connections",
      groups: { local: "Local", remote: "Remote", production: "Production" },
      connected: "Connected",
      noMatch: "No connection matches.",
      empty: "No connection yet.",
    },
    // What the window says of the connection picked, and its buttons.
    manage: {
      environment: "Environment",
      environments: {
        local: "Local",
        remote: "Remote",
        production: "Production, asks before every change",
      },
      security: "Security",
      password: "Password",
      passwordSaved: "Saved in the system keychain",
      passwordAsked: "Asked each time you open the app",
      tunnel: "SSH tunnel",
      access: "Access",
      readOnly: "Read only",
      timeout: "Timeout",
      seconds: (n: number) => (n === 1 ? "1 second" : `${n} seconds`),
      connect: "Connect",
      test: "Test",
      edit: "Edit",
      duplicate: "Duplicate",
      delete: "Delete…",
      testName: (name: string) => `Test ${name}`,
      editName: (name: string) => `Edit ${name}`,
      duplicateName: (name: string) => `Duplicate ${name}`,
      testing: "Testing…",
      works: "Connection works",
      needsPassword: "Open it once to enter its password, then test it.",
      duplicateFailedTitle: "Could not duplicate the connection",
    },
    delete: {
      title: (name: string) => `Delete ${name}?`,
      description:
        "Its saved password is removed too. The databases are not touched.",
      confirm: "Delete",
      cancel: "Cancel",
    },
    password: {
      title: "Enter the password",
      description: (name: string, user: string) =>
        `${name} needs the password of ${user}.`,
      label: "Password",
      submit: "Connect",
      cancel: "Cancel",
      enter: "Enter password",
      wrong: "Wrong password. Try again.",
    },
    add: {
      title: "New connection",
      description: "Add a new connection.",
      submit: "Add",
    },
    edit: {
      title: "Edit connection",
      description: "Edit your database connection settings.",
      submit: "Save changes",
      updatedTitle: "Connection updated",
      updatedDescription: "Connection updated and reconnected successfully.",
    },
    // Connecting through an SSH tunnel: the fields, the prompts and the key of
    // the server.
    ssh: {
      enabled: "Connect through an SSH tunnel",
      enabledHint: "The SSH server looks up the database host and port.",
      host: "SSH host",
      port: "SSH port",
      user: "SSH user",
      auth: "Sign in with",
      auths: {
        agent: "SSH agent",
        key: "Private key",
        password: "Password",
      },
      agentHint:
        "Uses the keys loaded in the agent of this computer (ssh-add).",
      keyPath: "Key file",
      keyPathPlaceholder: "~/.ssh/id_ed25519",
      password: "SSH password",
      passphrase: "Passphrase",
      passphraseHint: "Leave it empty if the key has none.",
      enterAgain: "The SSH settings changed, so enter it again.",
      savedToo: "The SSH password or passphrase is kept the same way.",
      required: {
        host: "Enter the SSH host.",
        user: "Enter the SSH user.",
        keyPath: "Enter the path of the private key.",
      },
      unixSocket:
        "A unix socket cannot be reached through an SSH tunnel. Enter a host name, or localhost for a database on the SSH server.",
      trust: {
        title: (host: string) => `First connection to ${host}`,
        description:
          "Check this fingerprint. It should be the one the server's administrator gives you. If it is not, someone may be intercepting the connection.",
        keyType: (type: string) => `Key type: ${type}`,
        accept: "Trust and connect",
        cancel: "Cancel",
        refused:
          "The key of the SSH server was not trusted, so nothing was sent to it.",
      },
      prompt: {
        passwordTitle: "Enter the SSH password",
        passphraseTitle: "Enter the passphrase",
        password: (name: string, user: string, host: string) =>
          `${name} needs the SSH password of ${user} on ${host}.`,
        passphrase: (name: string, path: string) =>
          `${name} needs the passphrase of ${path}.`,
        wrongPassword: "The SSH server refused this password. Try again.",
      },
      testNeedsSecret:
        "Open it once to enter its SSH password or passphrase, then test it.",
      firstRun: {
        giveUp: "Gives up after 20 seconds",
        add: (host: string, ssh: string, user: string) =>
          `Find ${host} through ${ssh} and sign in as ${user}`,
        checkAdvanced: "The SSH settings are in Advanced.",
      },
    },
  },

  relations: {
    title: "Relations",
    show: "Show on map",
    close: "Close",
    viewLabel: "View",
    views: { map: "Map", table: "One table", list: "List" },
    reading: "Reading the relations…",
    failed: "Could not read the relations",
    empty: (database: string) => `No foreign keys in ${database}`,
    emptyHint:
      "Tables here are not linked in the database, so there is nothing to show.",
    // One table.
    showing: (table: string) =>
      `Showing ${table} and the tables it links with.`,
    partition: (table: string) =>
      `${table} is a partition. Keys made for the whole table are shown on`,
    pointsTo: (n: number) => `Points to ${n.toLocaleString()}`,
    pointedAt: (n: number) => `Pointed at by ${n.toLocaleString()}`,
    pointsToNone: (table: string) => `${table} does not point to any table.`,
    pointedAtNone: (table: string) => `No table points to ${table}.`,
    via: (from: string, to: string) => `${from} to ${to}`,
    linkDetails: (via: string) => `${via}, link details`,
    itself: (table: string) => `${table} (itself)`,
    more: (n: number) => `Show ${n.toLocaleString()} more`,
    fewer: "Show fewer",
    moreColumns: (n: number) => `${n.toLocaleString()} more columns`,
    // Map.
    map: "Map of the linked tables",
    card: (table: string, out: number, into: number) =>
      `${table}, points to ${out.toLocaleString()}, pointed at by ${into.toLocaleString()}`,
    rowKey: "key",
    rowLink: "link",
    mapHint:
      "Point at a table to light up its links. Click a table or a link to keep it.",
    mapLegend:
      "The fork is on the table that has the key, the dot on its target.",
    mapUnlinked: (n: number) =>
      n === 1
        ? "1 table without links is not drawn."
        : `${n.toLocaleString()} tables without links are not drawn.`,
    tooMany: (n: number) =>
      `${n.toLocaleString()} linked tables are too many to draw`,
    tooManyHint:
      "Pick two tables to draw the path between them, or see one table or the list.",
    longPath: (n: number) =>
      `This path passes ${n.toLocaleString()} tables, too many to draw. Its SQL is on the right.`,
    closeTable: "Close the table",
    // Path finder.
    findPath: "Find a path",
    pathGroup: "Find a path between two tables",
    pathFrom: "From",
    pathTo: "To",
    pathPlaceholder: "Name of a table",
    closePath: "Close the path",
    pathSame: "Pick two different tables.",
    pathNone: (from: string, to: string) =>
      `No path. No chain of foreign keys links ${from} and ${to}, so there is no JOIN to write.`,
    paths: "Paths",
    pathSteps: (n: number, through: string) =>
      `${n.toLocaleString()} ${n === 1 ? "step" : "steps"}${through ? ` through ${through}` : ", linked directly"}`,
    pathKeys: (columns: string) => `by ${columns}`,
    // List.
    column: "Column",
    target: "Points to",
    onDelete: "On delete",
    indexed: "Indexed",
    yes: "yes",
    no: "no",
    // Details.
    details: "Details",
    totals: (tables: number, links: number, connection: string) =>
      `${tables.toLocaleString()} ${tables === 1 ? "table" : "tables"}, ${links.toLocaleString()} ${links === 1 ? "link" : "links"}${connection ? ` on ${connection}` : ""}`,
    back: (table: string) => `Back to ${table}`,
    find: "Find a table",
    findPlaceholder: (n: number) => `Search ${n.toLocaleString()} tables`,
    findMore: (n: number) =>
      n === 1
        ? "1 more table matches. Keep typing to narrow it."
        : `${n.toLocaleString()} more tables match. Keep typing to narrow it.`,
    findNone: (query: string) =>
      `No table has \u201c${query}\u201d in its name.`,
    browse: "Browse rows",
    linkTitle: (from: string, to: string) => `${from} to ${to}`,
    linkEnds: (from: string, to: string) => `${from} points to ${to}`,
    closeLink: "Close the link",
    constraint: (name: string) => `Constraint ${name}`,
    deleteRule: (rule: string, from: string, to: string) =>
      rule === "cascade"
        ? `Deleting a row of ${to} also deletes the rows of ${from} that point to it.`
        : rule === "set null"
          ? `Deleting a row of ${to} keeps the rows of ${from} that point to it, with the link emptied.`
          : rule === "set default"
            ? `Deleting a row of ${to} keeps the rows of ${from} that point to it, with the link set to its default.`
            : `A row of ${to} cannot be deleted while rows of ${from} point to it.`,
    noIndex: (end: string) =>
      `No index on ${end}. Joins and deletes may be slow on a large table.`,
    openSql: "Open in SQL editor",
    sqlTitle: (from: string, to: string) => `${from} and ${to}`,
  },

  schema: {
    needConnectionLead: "You need to add ",
    needConnectionTail: "an active connection.",
    databaseLabel: "Database",
    schemaLabel: "Schema",
    matchesElsewhere: (n: number, schema: string) =>
      `${n} ${n === 1 ? "match" : "matches"} in ${schema}`,
    filterLabel: "Filter tables, columns and objects",
    treeLabel: "Tables and objects",
    objectKinds: {
      function: "function",
      procedure: "procedure",
      aggregate: "aggregate",
      sequence: "sequence",
      enum: "enum type",
    } as Record<string, string>,
    hint: "Double-click a table to browse its rows. Right-click for its structure.",
    noMatch: (query: string) => `Nothing is called \u201c${query}\u201d.`,
    empty: (database: string) => `No tables yet in ${database}.`,
    loadFailed: "Could not read the database structure.",
    retry: "Retry",
    menuLabel: "Tree options",
    refresh: "Refresh",
    selectRows: "Select rows",
    copyName: "Copy name",
    copiedName: "Copied the name.",
    showSystem: "Show system schemas",
    cannotRead: "You can't read this table",
  },

  // Rename, Empty, Drop and Refresh, in the menu of the tree.
  tableActions: {
    menu: {
      rename: "Rename…",
      empty: "Empty table…",
      drop: "Drop…",
      refresh: "Refresh data…",
    },
    readOnly: "This connection is read only",
    kinds: {
      table: "table",
      partitioned: "table",
      view: "view",
      matview: "materialized view",
      foreign: "foreign table",
    } as Record<string, string>,
    title: {
      rename: (kind: string, name: string) => `Rename the ${kind} ${name}`,
      empty: (_: string, name: string) => `This empties ${name}`,
      drop: (kind: string, name: string) => `This drops the ${kind} ${name}`,
      refresh: (_: string, name: string) => `Refresh the data of ${name}`,
    },
    schema: "Schema",
    name: "Name",
    database: "Database",
    connection: "Connection",
    production: "production",
    newName: "New name",
    renameEffect:
      "Views and foreign keys follow the new name. Queries and functions that have the old one in their text do not.",
    emptyEffect: (rows: number | null) =>
      `${rows === null ? "" : `About ${rows.toLocaleString("en-US")} ${rows === 1 ? "row" : "rows"}, from table statistics. `}It removes every row at once and runs no delete triggers.`,
    emptyPartitions: "Its partitions are emptied too.",
    dropEffect: {
      table: "The table, its rows and its indexes are removed.",
      partitioned: "The table, all its partitions and their rows are removed.",
      view: "The view is removed. The tables it reads stay.",
      matview:
        "The view, the rows it keeps and its indexes are removed. The tables it reads stay.",
      foreign:
        "The foreign table is removed here. The table on the other server stays.",
    } as Record<string, string>,
    partitionOf: (parent: string) =>
      `It is a partition of ${parent}, which loses these rows.`,
    refreshEffect:
      "Its query runs again and the rows it keeps are replaced. Nobody can read it until that is done.",
    noUndo: "This cannot be undone.",
    typeName: (name: string) => `Type ${name} to confirm`,
    blockedTitle: {
      drop: (name: string) => `Other objects depend on ${name}`,
      empty: (name: string) => `Other tables have a foreign key to ${name}`,
    },
    says: (message: string) => `PostgreSQL says: ${message}`,
    nothingYet: "Nothing was changed.",
    cascadeTitle: {
      drop: (name: string, n: number) =>
        `This drops ${name} and what depends on it (${n})`,
      empty: (name: string, n: number) =>
        `This empties ${name} and ${n} more ${n === 1 ? "table" : "tables"}`,
    },
    dependents: {
      drop: "What depends on it, as PostgreSQL says it",
      empty: "These can only be emptied with it, as their rows point to it",
    },
    cascade: {
      drop: "CASCADE removes all of these as well",
      empty: "CASCADE removes every row of these as well",
    },
    useCascade: "Use CASCADE…",
    cancel: "Cancel",
    cancelling: "Cancelling…",
    confirm: {
      rename: () => "Rename",
      empty: () => "Empty the table",
      drop: (kind: string) => `Drop the ${kind}`,
      refresh: () => "Refresh",
    },
    confirmCascade: {
      drop: "Drop all of these",
      empty: "Empty all of these",
    },
    running: {
      rename: "Renaming…",
      empty: "Emptying…",
      drop: "Dropping…",
      refresh: "Refreshing…",
    },
    done: {
      rename: (name: string, to: string) => `Renamed ${name} to ${to}.`,
      empty: (name: string) => `Emptied ${name}.`,
      drop: (name: string) => `Dropped ${name}.`,
      refresh: (name: string) => `Refreshed ${name}.`,
    },
    cancelled: "Cancelled. Nothing was changed.",
  },

  structure: {
    show: "Show structure",
    showFor: (name: string) => `Show the structure of ${name}`,
    reading: "Reading the structure…",
    gone: (name: string) => `${name} no longer exists.`,
    definitionsFailed: "The constraints and indexes could not be read.",
    kinds: {
      table: "table",
      partitioned: "partitioned table",
      view: "view",
      matview: "materialized view",
      foreign: "foreign table",
    } as Record<string, string>,
    browse: "Browse rows",
    copyDdl: (kind: string) =>
      kind === "view"
        ? "Copy CREATE VIEW"
        : kind === "matview"
          ? "Copy CREATE MATERIALIZED VIEW"
          : "Copy CREATE TABLE",
    copied: "Copied the statement.",
    overview: "Overview",
    ddl: "DDL",
    ddlNote:
      "Rebuilt from the catalog. It is close to what pg_dump writes, not identical.",
    columns: "Columns",
    links: "Links",
    indexes: "Indexes",
    constraints: "Constraints",
    name: "Name",
    type: "Type",
    nullable: "Null",
    fallback: "Default",
    definition: "Definition",
    from: "From",
    to: "To",
    yes: "yes",
    no: "no",
    identity: "identity",
  },

  sql: {
    queryTabTitle: (id: string) => `Query ${id}`,
    newTab: "New tab",
    openTransaction: "open transaction",
    closeTab: (title: string) => `Close ${title}`,
    run: "Run",
    cancel: "Cancel",
    runKeyMac: "⌘↵",
    runKeyOther: "Ctrl ↵",
    runAllKeyMac: "⇧⌘↵",
    runAllKeyOther: "Ctrl Shift ↵",
    runAllHint: (key: string) =>
      `Runs the selection or the statement at the cursor. ${key} runs everything.`,
    cancelKeyMac: "⌘.",
    cancelKeyOther: "Ctrl .",
    editorLabel: "SQL",
    editorPlaceholder: "Write SQL, then press Run",
    noConnection: "Select a connection to run SQL.",
    autoCommit: "Auto-commit",
    begin: "Begin",
    txLog: "Statements of the transaction",
    txLogDropped: (count: number) => `${count} earlier statements not listed.`,
    txOpen: (statements: number, age: string) =>
      `Transaction, ${
        statements === 0
          ? "no statements yet"
          : `${statements} ${statements === 1 ? "statement" : "statements"}`
      }${age && statements > 0 ? `, ${age}` : ""}`,
    txFailed: "Failed. Roll back to continue.",
    txHint: "Press Rollback to continue.",
    tabsNotSaved: "Your tabs could not be saved",
    tabsNotRestored: "Your tabs could not be restored, and are not being saved",
    restoredTitle: (n: number) =>
      n === 1
        ? "Restored your tab from your last session"
        : `Restored ${n} tabs from your last session`,
    restoredBody:
      "Your text is back. Results are not kept, so nothing has run yet.",
    restoredTx: "An open transaction was rolled back.",
    startFresh: "Start fresh",
    keepTabs: "Keep them",
    connectionGone:
      "This tab's connection was deleted. It will run on the selected one.",
    commit: "Commit",
    rollback: "Rollback",
    committing: "Committing…",
    rollingBack: "Rolling back…",
    committed: "Committed.",
    rolledBack: "Rolled back.",
    running: (seconds: number, cancelKey: string) =>
      `Running for ${seconds} s. You can keep editing, or cancel with ${cancelKey}.`,
    rowCount: (n: number, ms: number) =>
      `${n.toLocaleString()} ${n === 1 ? "row" : "rows"} in ${formatMs(ms)}`,
    pageRange: (from: number, to: number, total: number) =>
      `${from.toLocaleString()}–${to.toLocaleString()} of ${total.toLocaleString()}`,
    previousPage: "Previous page",
    nextPage: "Next page",
    pageSizeLabel: "Rows per page",
    done: "Done",
    inserted: (n: number) => `${n} ${n === 1 ? "row" : "rows"} inserted`,
    updated: (n: number) => `${n} ${n === 1 ? "row" : "rows"} updated`,
    deleted: (n: number) => `${n} ${n === 1 ? "row" : "rows"} deleted`,
    selected: (n: number) => `${n} ${n === 1 ? "row" : "rows"}`,
    failedStatement: (message: string) => `Failed: ${message}`,
    statementColumn: "Statement",
    statementSub: "in the order they ran",
    resultColumn: "Result",
    resultSub: "per statement",
    timeColumn: "Time",
    timeSub: "ms",
    multiHint: (n: number, ms: number) =>
      `${n} statements in ${formatMs(ms)}. Each one has its own result.`,
    multiFailHint: (ran: number, total: number, ms: number) =>
      `${ran} of ${total} statements ran in ${formatMs(ms)}`,
    stoppedAt: (n: number) => `Stopped at statement ${n}`,
    stoppedBody: (n: number, skipped: number, committed: boolean) =>
      `${
        n > 1
          ? committed
            ? "The statements before it ran and were committed. "
            : "The statements before it ran inside the open transaction. "
          : ""
      }${
        skipped > 0
          ? `${skipped} ${skipped === 1 ? "statement" : "statements"} did not run. `
          : ""
      }Fix statement ${n} and run the rest again.`,
    queryFailed: "Query failed",
    queryFailedAt: (line: number, column: number) =>
      `Query failed on line ${line}, column ${column}`,
    resizeColumn: (column: string) => `Resize column ${column}`,
    sortedHere: "Sorted here, not in the query.",
    copyResult: "Copy",
    copyAs: { csv: "CSV", json: "JSON", insert: "SQL (INSERT)", tsv: "text" },
    copyRowAsSql: "Copy row as SQL",
    copySelection: (rows: number) =>
      `Selection (${rows} ${rows === 1 ? "row" : "rows"})`,
    copyWhole: "Whole result",
    copyRowsAs: (rows: number, format: string) =>
      `Copy ${rows} rows as ${format}`,
    rowsSelected: (rows: number) => `${rows} selected`,
    copiedResult: (rows: number, format: string) =>
      `Copied ${rows} ${rows === 1 ? "row" : "rows"} as ${format}.`,
    copiedCut: (count: number) =>
      `${count} binary ${count === 1 ? "value was" : "values were"} too long to keep whole, and ${count === 1 ? "is" : "are"} cut in the copy.`,
    copyFailed: "The result could not be copied.",
    resultRows: "Result rows",
    find: "Find",
    findLabel: "Find in results",
    findCount: (at: number, total: number, more: boolean) =>
      `${at} of ${total}${more ? "+" : ""}`,
    noMatches: "No matches",
    findPrev: "Previous match",
    findNext: "Next match",
    dontShowAgain: "OK, don't show again",
    closeNotice: "Close",
    expand: "Expand",
    expandValue: (column: string, row: number) =>
      `Expand ${column}, row ${row}`,
    valueTitle: (column: string, row: number) => `${column}, row ${row}`,
    valueDescription: "The whole value.",
    copyValue: "Copy",
    copyId: (id: string) => `Copy id ${id}`,
    copiedId: "Copied the id.",
    copiedValue: "Copied the value.",
    copyCellValue: "Copy value",
    copyRow: "Copy row",
    copiedRow: "Copied the row.",
    copyColumnName: "Copy column name",
    copiedName: "Copied the name.",
    format: "Format",
    formatted: "Formatted. ⌘Z undoes it.",
    formatHint: "Format (⇧⌥F)",
    history: {
      search: "Search history",
      list: "Past runs",
      today: (time: string) => `today ${time}`,
      yesterday: (time: string) => `yesterday ${time}`,
      failed: "failed",
      rows: (count: number) => (count === 1 ? "1 row" : `${count} rows`),
      empty: "Nothing has run on this connection yet.",
      noMatch: "No run matches.",
      loadFailed: "Could not read the history.",
      hint: "History is saved per connection. Opening an entry never replaces what you are typing.",
    },
    saved: {
      search: "Search saved queries",
      list: "Saved queries",
      savedAgo: (ago: string) => `Saved ${ago}`,
      empty: (keys: string) =>
        `Nothing is saved yet. ${keys} saves the query you are writing.`,
      noMatch: "No saved query matches.",
      loadFailed: "Could not read the saved queries.",
      hint: "Saved queries belong to this connection. Deleting one never touches the data.",
      deleteQuestion: (name: string) => `Delete "${name}"? Its history stays.`,
      keep: "Keep it",
      title: "Save this query",
      body: "Saved for this connection.",
      name: "Name",
      save: "Save",
      cancel: "Cancel",
      saved: (name: string) => `Saved "${name}".`,
      nothing: "There is nothing to save.",
      noConnection: "Choose a connection to save for.",
      failed: "Could not save the query",
      deleteTitle: (name: string) => `Delete "${name}"?`,
      deleteBody: "Its history stays. An open tab keeps its text.",
      delete: "Delete",
      deleteFailed: "Could not delete the query",
      deleteLabel: (name: string) => `Delete ${name}`,
      deleted: (name: string) => `Deleted "${name}".`,
      restored: (name: string) => `"${name}" is back.`,
      restoreFailed: (name: string) => `Could not bring back "${name}"`,
      rename: "Rename",
      renameLabel: (name: string) => `Rename ${name}`,
      newName: "New name",
      needsName: "Type a name.",
      renamed: (name: string) => `Renamed to "${name}".`,
      renameFailed: "Could not rename the query",
    },
    alreadyFormatted: "Already formatted.",
    formatFailed: "This SQL could not be formatted, and was left as it is.",
    goToLine: (line: number) => `Go to line ${line}`,
    copyError: "Copy error",
    copiedError: "Copied",
    cancelledAfter: (seconds: number) => `Cancelled after ${seconds} s`,
    cancelledBody: (ranBefore: number, txOpen: boolean) =>
      [
        "The server stopped the query.",
        ranBefore > 0
          ? `${statementsRan(ranBefore)} ${
              txOpen ? "inside the open transaction." : "and were committed."
            }`
          : txOpen
            ? ""
            : "Nothing was changed.",
        txOpen ? "Your transaction is still open." : "",
      ]
        .filter(Boolean)
        .join(" "),
    cancelledUnsent: "Cancelled",
    cancelledUnsentBody:
      "The query was not sent to the server. Nothing was changed.",
    runAgain: "Run again",
    confirmTitle: "This script changes data in bulk",
    confirmProductionTitle: "This writes to a production database",
    confirmBody: "Nothing ran. Run it only if you mean it.",
    confirmRun: "Run anyway",
    confirmCancel: "Cancel",
    lostTitle: "Lost the connection",
    lostNoteTx:
      "Your editor text is kept. The open transaction was rolled back by the server.",
    lostNoteNone: "Your editor text is kept. Nothing was open on the server.",
    reconnect: "Reconnect",
    reconnecting: "Reconnecting…",
    tabRows: "Rows",
    tabMessages: (n: number) => `Messages ${n}`,
    messagesLabel: "Result views",
    levelColumn: "Level",
    messageColumn: "Message",
    noticeStatementColumn: "Statement",
    loadingRows: (from: number, to: number) =>
      `Loading rows ${from.toLocaleString()} to ${to.toLocaleString()}`,
    evicted: "These rows are no longer kept. Run the query again to see them.",
    pageError: (message: string) => `Could not load more rows: ${message}`,
    truncatedRows: (n: number) =>
      `Showing the first ${n.toLocaleString()} rows`,
    truncatedRowsBody:
      "The rest were not loaded. Add a WHERE or a LIMIT to narrow the query.",
    truncatedMemory: (n: number) =>
      `Showing the first ${n.toLocaleString()} rows`,
    truncatedMemoryBody:
      "The result used all the memory pureSQL keeps for results. Add a WHERE or a LIMIT, or select fewer columns.",
    connectionLabel: (name: string) => `on ${name}`,
    plan: {
      explain: "Explain",
      explainHint:
        "Shows the plan of the selection or of the statement at the cursor. It does not run.",
      tab: "Plan",
      estimated: "Estimated, the query was not run",
      measured: "Measured. The query ran and any writes were rolled back.",
      analyze: "Run with ANALYZE",
      back: "Back to estimate",
      copyJson: "Copy JSON",
      copiedJson: "Copied the plan as JSON.",
      copyFailed: "The plan could not be copied.",
      steps: "Steps of the plan",
      level: (n: number) => `Level ${n}: `,
      sortKey: (key: string) => `(${key})`,
      filter: (filter: string) => `Filter: ${filter}`,
      cost: (cost: string, rows: string) => `cost ${cost}, ${rows} rows`,
      readsAll: (table: string) =>
        `Every row of ${table} is read, then filtered.`,
      stepColumn: "Step",
      stepSub: "inner steps are indented",
      rowsColumn: "Rows",
      rowsSub: "read, then kept",
      timeColumn: "Time",
      timeSub: "ms",
      shareColumn: "Share",
      shareSub: "of the total",
      readThenKept: (read: string, kept: string) => `${read} then ${kept}`,
      sortedBy: (method: string, key: string) => `${method} on ${key}`,
      removed: (rows: string) => `removed ${rows} rows by the filter`,
      loops: (n: string) => `ran ${n} times`,
      never: "never ran",
      slowest: "slowest step",
      footer: (planning: string, execution: string) =>
        `Planning ${planning} ms, execution ${execution} ms.`,
      triggers: (ms: string) => `Triggers took ${ms} ms of it.`,
      slowestMarked: "The slowest step is marked.",
      none: "The server gave no plan: a rule turned this statement into nothing.",
      failed: "Explain failed",
      cancelled: "Cancelled",
      // Also for one that was not sent: the connection was still being opened.
      cancelledBody: (txOpen: boolean) =>
        `The query was stopped. Nothing was changed.${
          txOpen ? " Your transaction is still open." : ""
        }`,
      again: "Try again",
      confirmTitle: "Run this write to measure it?",
      confirmProductionTitle:
        "Run this write on a production database to measure it?",
      confirmBody:
        "It will be rolled back. Sequences and outside effects are not.",
      confirmRun: "Run and roll back",
    },
    txClose: {
      title: "Close with a transaction open?",
      description: (tab: string) =>
        `${tab} has a transaction that is not finished. Closing it rolls the transaction back.`,
      keep: "Keep open",
      rollback: "Roll back and close",
    },
  },

  // Changing rows on screen, and the review before they are written.
  editing: {
    staged: (n: number) => `${n} ${n === 1 ? "change" : "changes"} staged`,
    stagedHint: "Nothing is written until you apply it",
    discard: "Discard",
    review: "Review",
    reviewKeyMac: "⌘S",
    reviewKeyOther: "Ctrl S",
    cellLabel: (column: string, row: number) => `${column} of row ${row}`,
    stage: "Stage",
    nullPlaceholder: "NULL",
    addRow: "Add row",
    addRowHint: "Add a new row. Nothing is written until you apply it",
    duplicateRow: "Duplicate row",
    duplicateFailed: "The row was not copied",
    newRow: (n: number) => `New row ${n}`,
    newRowMark: (n: number) => `+${n}`,
    newCellLabel: (column: string, row: number) =>
      `${column} of new row ${row}`,
    discardNewRow: "Discard new row",
    discardNewRowN: (n: number) => `Discard new row ${n}`,
    // What a cell of a new row says while it has no value.
    unset: { default: "default", required: "required", auto: "auto" },
    unsetDefault: (value: string) =>
      `Left out, so the database uses the default: ${value}`,
    unsetNull: "Left out, and the column has no default, so it will be NULL",
    unsetRequired: "This column needs a value",
    useDefault: "Use the default",
    addedElsewhere: (n: number) =>
      n === 1
        ? "The new row is not in these results"
        : `${n} new rows are not in these results`,
    addedElsewhereBody:
      "Saved, but the query filters or limits what it returns.",
    wasBefore: (before: string) => `Was ${before}`,
    rowDeleted: "Will be deleted",
    setNull: "Set NULL",
    deleteRows: (n: number) => (n === 1 ? "Delete row" : `Delete ${n} rows`),
    noDelete: "You may not delete rows from this table.",
    undoCell: "Undo change",
    undoDelete: "Keep row",
    readOnlyTitle: "This cannot be edited",
    readFailed: "Could not open the cell",
    lineBreaks:
      "The text mixes different line breaks, which the editor would change. Use an UPDATE statement.",
    stageFailed: "The change was not kept",
    tooMany: (n: number) =>
      `At most ${n.toLocaleString()} rows can be changed at once. Apply these first.`,
    reviewFailed: "The changes cannot be reviewed",
    reviewTitle: (n: number, tables: string) =>
      `Review ${n} ${n === 1 ? "change" : "changes"} to ${tables}`,
    reviewWhere: (connection: string) =>
      connection
        ? `It runs in one transaction on ${connection}`
        : "It runs in one transaction",
    columnHead: "column",
    beforeHead: "before",
    afterHead: "after",
    wholeRow: "whole row",
    deleted: "deleted",
    rowHead: "row",
    allDefaults: "all defaults",
    counts: (
      table: string,
      inserts: number,
      updates: number,
      deletes: number,
    ) => {
      const rows = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`
      const parts = [
        ...(inserts ? [`${rows(inserts)} added`] : []),
        ...(updates ? [`${rows(updates)} changed`] : []),
        ...(deletes ? [`${rows(deletes)} deleted`] : []),
      ]
      return `${table}: ${parts.join(", ")}`
    },
    linkedDelete: "Also deletes the linked rows in",
    linkedClear: "Clears the link in",
    linkedRows: (n: number, more: boolean) =>
      n === 0
        ? "none now"
        : `${n.toLocaleString("en-US")}${more ? "+" : ""} ${n === 1 ? "row" : "rows"}`,
    linkedMore: (n: number) => `and ${n} more ${n === 1 ? "table" : "tables"}`,
    linkedUnknown:
      "Linked rows in other tables could not be checked. The delete may remove or change some.",
    reviewHint:
      "Each row is found by its key. If someone else changed it meanwhile, nothing is written and you are told.",
    reviewHintNew:
      "If the database refuses a row, nothing is written and you are told which.",
    noUndo: "This cannot be undone.",
    copySql: "Copy SQL",
    copiedSql: "SQL copied",
    keepEditing: "Keep editing",
    cancelApply: "Cancel",
    apply: (n: number) => `Apply ${n} ${n === 1 ? "change" : "changes"}`,
    applying: "Applying",
    applyKeyMac: "⌘↵",
    applyKeyOther: "Ctrl ↵",
    nothingWritten: "Nothing was written.",
    applied: (
      n: { added: number; updated: number; deleted: number },
      tables: string,
    ) => {
      const rows = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`
      const parts = [
        ...(n.added ? [`${rows(n.added)} added`] : []),
        ...(n.updated ? [`${rows(n.updated)} updated`] : []),
        ...(n.deleted ? [`${rows(n.deleted)} deleted`] : []),
      ]
      const last = parts.pop()
      const all = parts.length ? `${parts.join(", ")} and ${last}` : last
      return `${all} in ${tables}`
    },
    discardTitle: (n: number) =>
      `Discard ${n} staged ${n === 1 ? "change" : "changes"}?`,
    discardBody: "They were not written to the database.",
    discardKeep: "Keep editing",
    discardConfirm: "Discard",
    droppedTitle: (n: number) =>
      `${n} staged ${n === 1 ? "change was" : "changes were"} dropped`,
    droppedBody: "The connection was lost.",
  },

  export: {
    button: "Export",
    buttonBusy: "Exporting…",
    hint: (key: string) => `Export to a file (${key})`,
    title: (rows: number) => `Export ${countRows(rows)}`,
    titleAll: "Export all rows",
    format: "Format",
    formats: { csv: "CSV", json: "JSON", insert: "SQL inserts" },
    preview: "Preview",
    rows: "Rows",
    rowsSelected: (rows: number) => `The ${countRows(rows)} selected`,
    rowsLoaded: (rows: number) => `The ${countRows(rows)} loaded`,
    rowsAll: "All rows (runs the query again, read-only)",
    onlyLoaded:
      "The query has more rows than were loaded. Only the loaded ones are exported.",
    onlyLoadedTx:
      "The query has more rows than were loaded. To export them all, commit or roll back the transaction first.",
    stagedLeftOut: (n: number) =>
      `${n} staged ${n === 1 ? "change is" : "changes are"} not in the file. Apply first to export the new values.`,
    header: "Include column names",
    nullAs: "Write NULL as",
    nullEmpty: "An empty field",
    nullWord: "The word NULL",
    cancel: "Cancel",
    save: "Save to file…",
    failed: "The result could not be exported",
    writingTitle: (rows: number) => `Exporting ${countRows(rows)}`,
    writingAll: "Exporting all rows",
    writing: (file: string, folder: string) =>
      folder ? `Writing ${file} to ${folder}.` : `Writing ${file}.`,
    progress: "Export progress",
    written: (rows: number, total: number, size: string) =>
      total > 0
        ? `${rows.toLocaleString()} of ${countRows(total)}, ${size}.`
        : `${countRows(rows)}, ${size}.`,
    keepWorking: "You can keep working while it writes.",
    tabBusy: "This tab is busy until it ends.",
    otherTabBusy: (tab: string) => `${tab} is busy until it ends.`,
    hide: "Hide",
    stop: "Cancel export",
    stopping: "Cancelling…",
    done: (rows: number, file: string) =>
      `Exported ${countRows(rows)} to ${file}.`,
    cut: (count: number) =>
      `${count.toLocaleString()} binary ${count === 1 ? "value was" : "values were"} too long to keep whole, and ${count === 1 ? "is" : "are"} cut in the file.`,
    cancelled: "Export cancelled. The partial file was deleted.",
  },
  dump: {
    title: (database: string) => `Dump ${database}`,
    description: "Writes a database to a file, with pg_dump.",
    source: (connection: string, version: string) =>
      version ? `${connection}, PostgreSQL ${version}` : connection,
    checking: "Looking for pg_dump…",
    checkFailed: "The server could not be asked for its version",
    what: "What to dump",
    scopes: {
      database: "Whole database",
      schemas: "Some schemas",
      tables: "Some tables",
    },
    filter: { schemas: "Filter schemas", tables: "Filter tables" },
    selected: (n: number) => `${n.toLocaleString()} selected`,
    selectAll: "Select all",
    clear: "Clear",
    reading: "Reading the structure…",
    noMatch: "Nothing matches.",
    more: (n: number) => `${n.toLocaleString()} more. Use the filter.`,
    partitions: (n: number) =>
      `${n.toLocaleString()} ${n === 1 ? "partition" : "partitions"}`,
    tableCount: (n: number) =>
      `${n.toLocaleString()} ${n === 1 ? "table" : "tables"}`,
    leftOut: {
      schemas: "Extensions, and what is in other schemas, are not in the file.",
      tables:
        "Only these tables are in the file. The types, functions and linked tables they need are not.",
    },
    content: "Contents",
    contents: {
      all: "Structure and data",
      schema: "Structure only",
      data: "Data only",
    },
    format: "Format",
    formats: { plain: "SQL", custom: "Archive" },
    formatHints: {
      plain: "text you can read, restored with psql.",
      custom:
        "compressed, restored with pg_restore, which can also take a part of it.",
    },
    uses: (version: string) => `pg_dump ${version}`,
    choose: "Choose…",
    chooseFailed: "That program cannot be used",
    chosenTooOld: (version: string, needed: number) =>
      `That is pg_dump ${version}. This database needs ${needed} or newer.`,
    chosenUnsafe: (version: string, used: string) =>
      `That is pg_dump ${version}, which lacks security fixes. ${used} is used.`,
    unsafeTitle: (safe: string) => `SQL needs pg_dump ${safe} or newer`,
    unsafe: (version: string) =>
      `Yours is ${version}. An SQL file it makes could run commands on your computer when you restore it.`,
    unsafeUpdate: "Update it with this command, then check again:",
    unsafeUpdateNone: "Update it from postgresql.org, then check again.",
    useArchive: "Use an archive",
    unsafeArchive: (version: string, safe: string) =>
      `pg_dump ${version} lacks security fixes that ${safe} has. Only dump servers you trust with it.`,
    cancel: "Cancel",
    save: "Save to file…",
    failedToStart: "The dump could not be started",

    missingTitle: (needed: number) => `pg_dump ${needed} or newer is needed`,
    missing:
      "Dumps are made by pg_dump, which comes with PostgreSQL. It is not on this computer.",
    tooOld: (server: string, newest: string) =>
      `The server runs PostgreSQL ${server}. The newest pg_dump on this computer is ${newest}, and it refuses a server newer than itself.`,
    systemRoots: (newest: string) =>
      `This connection trusts the certificates of the system, which pg_dump can do since version 16.${newest ? ` The newest one on this computer is ${newest}.` : ""} You can also add the root certificate to the connection.`,
    install: "Install it with this command, then check again:",
    installSlow:
      "On an Intel Mac, Homebrew compiles it and what it needs, which can take a long time.",
    installNone:
      "Install the PostgreSQL command line tools from postgresql.org, then check again.",
    installElsewhere: "If you have it somewhere else, choose it.",
    checkAgain: "Check again",
    copyCommand: "Copy command",
    copiedCommand: "Copied the command.",

    runningTitle: (database: string) => `Dumping ${database}`,
    writing: (file: string, folder: string) =>
      folder ? `Writing ${file} to ${folder}.` : `Writing ${file}.`,
    progress: "Dump progress",
    readingStructure: "Reading the structure",
    table: (name: string) => `Table ${name}`,
    written: (tables: number, size: string) =>
      tables > 0
        ? `${tables.toLocaleString()} ${tables === 1 ? "table" : "tables"} so far, ${size}`
        : size,
    keepWorking: "You can keep working while it writes.",
    hide: "Hide",
    stop: "Cancel dump",
    stopping: "Cancelling…",
    stopFailed: "The dump could not be cancelled",

    doneTitle: (database: string) => `Dumped ${database}`,
    done: (file: string) => `Dumped to ${file}.`,
    doneHidden: "Dump database shows how to restore it.",
    file: "File",
    size: "Size",
    warnings: "pg_dump warned",
    restore: "To restore it",
    restoreHow: {
      all: "Create an empty database, put its name in place of new_database, and run:",
      data: "Put the name of a database that has these tables in place of new_database, and run:",
      tables:
        "Put the name of a database that has what these tables need in place of new_database, and run:",
    },
    restoreNone: {
      plain:
        "Use a psql with the security fixes of August 2026. There is none next to pg_dump, or the path of the file is not safe to paste in a terminal.",
      custom:
        "Use pg_restore. The path of the file is not safe to paste in a terminal, so there is no command here.",
    },
    restoreElsewhere:
      "On another computer, use psql 18.7, 17.11, 16.15, 15.19, 14.24 or newer: an older one can run commands hidden in a dump.",
    restoreSchemas:
      "An error that the schema public already exists can be ignored.",
    another: "New dump",
    close: "Close",

    failedTitle: "The dump failed",
    cancelledTitle: "The dump was cancelled",
    nothingWritten:
      "No file was written. If you chose one that exists, it did not change.",
    back: "Back to the options",
  },

  csvImport: {
    title: "Import CSV",
    description: "Copies the rows of a CSV file into a table that exists.",
    chooseFailed: "This file cannot be imported",
    otherFile: "Choose another file…",
    separator: "Separator",
    separators: {
      ",": "Comma ,",
      ";": "Semicolon ;",
      "\t": "Tab",
      "|": "Bar |",
    },
    encoding: "Encoding",
    encodings: {
      "utf-8": "UTF-8",
      "utf-16": "UTF-16",
      "windows-1252": "Windows-1252",
    },
    nullAs: "Read as NULL",
    nulls: {
      unquoted: 'An empty value, not ""',
      empty: 'An empty value or ""',
      word: "The word NULL",
    },
    header: "The first line has the column names",
    table: "Import into",
    tablePlaceholder: "Type the name of a table",
    tableNone: "No table has this in its name.",
    tableMore: (count: number) => `${count} more. Type to find them.`,
    where: (database: string, connection: string) =>
      `in ${database}, on ${connection}`,
    preview: "First rows of the file",
    goesInto: (column: string) => `${column} goes into`,
    skip: "Skip",
    null: "NULL",
    noRows: "The file has no rows.",
    chooseTable: "Choose the table, and the columns are matched by name.",
    readingTable: "Reading the table…",
    laterProblem: (problem: string) =>
      `${problem} Nothing can be imported yet.`,
    noneMapped:
      "No column of the file has the name of one in the table. Choose where each goes above its values.",
    required: (names: string) =>
      `The table needs a value for ${names}, which the file does not give.`,
    requiredTrigger: (names: string) =>
      `The table needs a value for ${names}, which the file does not give. The import fails unless a trigger adds it.`,
    excluded: (name: string, reason: string) =>
      `${name} is left out. ${reason}`,
    sequences: (names: string) =>
      `The numbers of ${names} come from the file, and the sequence behind does not follow. A later INSERT can then fail on a number that is taken.`,
    triggers: (names: string) =>
      `The table has triggers that run on each insert: ${names}.`,
    absent: (names: string) => `Left to their default or NULL: ${names}.`,
    list: (names: readonly string[]) => {
      const shown = names.slice(0, 6)
      const rest = names.length - shown.length
      return rest > 0
        ? `${shown.join(", ")} and ${rest} more`
        : shown.join(", ")
    },
    cancel: "Cancel",
    start: "Import",
    starting: "Importing…",
    importing: (file: string) => `Importing ${file}`,
    into: (table: string) => `Into ${table}.`,
    progress: "Import progress",
    read: (rows: number, bytes: string, total: string, percent: number) =>
      `${countRows(rows)}, ${bytes} of ${total} (${percent}%).`,
    finishing: (rows: number) =>
      `${countRows(rows)} sent. The server is checking and saving them.`,
    allOrNothing:
      "You can keep working. Nothing is in the table until the end.",
    hide: "Hide",
    stop: "Cancel import",
    stopping: "Cancelling…",
    cancelled: "Import cancelled. Nothing was written.",
    done: "Import finished",
    doneBody: (rows: number, table: string) =>
      `${countRows(rows)} added to ${table}.`,
    doneToast: (rows: number, file: string, table: string) =>
      `Imported ${countRows(rows)} from ${file} into ${table}.`,
    leftOut: (rows: number) =>
      `${countRows(rows)} of the file ${rows === 1 ? "was" : "were"} not added: a trigger of the table refused ${rows === 1 ? "it" : "them"}.`,
    show: "Show the table",
    failed: "The import failed",
    nothing: "Nothing was written.",
    back: "Back to the form",
  },
} as const
