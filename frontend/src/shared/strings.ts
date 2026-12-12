// Every user-visible text of the app, in English, grouped by area. There is no
// i18n library yet: components import this object instead of writing literals.
export const strings = {
  common: {
    defaultErrorTitle: "Something went wrong",
    errorTitle: "Error",
    requestFailedTitle: "Uh oh! Something went wrong.",
    requestProblem: "There was a problem with your request.",
    tryAgain: "Try again",
  },

  app: {
    skipToContent: "Skip to content",
    modeLabel: "Mode",
    modeSql: "SQL",
    modeAskAi: "Ask AI",
    askAiLater: "Ask AI comes in a later version",
    searchButton: "Search tables, queries and actions",
    sidebarLabel: "Database",
    switchToLight: "Switch to the light theme",
    switchToDark: "Switch to the dark theme",
    breadcrumbQueries: "Queries",
    crashDescription: "This part of the app hit an unexpected error.",
  },

  firstRun: {
    title: "Welcome to pureSQL",
    intro: "Connect to a PostgreSQL database to begin.",
    submit: "Connect",
    connecting: {
      saving: (host: string) => `Testing the connection to ${host}`,
      activating: "Opening the connection",
      reading: "Reading the databases",
    },
    ready: {
      title: "Connected",
      summary: (name: string, count: number) =>
        count === 0
          ? `${name} answered, and it has no databases you can see.`
          : `${name} has ${count} ${count === 1 ? "database" : "databases"}.`,
      open: "Open pureSQL",
    },
    failed: {
      addTitle: "Could not connect",
      afterSaveTitle: "Connected, but the next step failed",
      afterSaveNote:
        "The connection is saved. Try again, or open the app and change it there.",
      back: "Back to the form",
      openApp: "Open the app",
      hints: {
        authFailed: "Check the user name and the password.",
        connRefused:
          "Check the host and the port, and that the server is running.",
        tls: "Check the SSL mode and the root certificate in Advanced.",
      },
    },
  },

  palette: {
    label: "Command palette",
    description: "Type to find a command, then press Enter to run it.",
    placeholder: "Type a command",
    empty: "Nothing matches.",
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
    newTab: { title: "New query tab", keywords: ["add", "editor", "open"] },
    switchConnection: {
      title: "Switch connection",
      keywords: ["database", "server", "change", "pick"],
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
    motions: { system: "System", full: "On", reduced: "Reduced" },
  },

  connections: {
    title: "Connections",
    addDatabase: "Add Database",
    addConnection: "Add Connection",
    newConnection: "New connection",
    editConnection: "Edit connection",
    deleteConnection: (name: string) => `Delete ${name}`,
    databaseOn: (database: string, host: string) => `${database} on ${host}`,
    loadFailedTitle: "Error loading connections",
    setActiveFailedTitle: "Error setting active connections",
    deleteFailedTitle: "Could not delete the connection",
    validationErrorTitle: "Validation error",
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
        rootCertFile:
          "A root certificate file in the URL is not read: choose the file under Advanced.",
        ignored: (names: string[]) => `Not used: ${names.join(", ")}.`,
      },
      advanced: "Advanced",
      namePlaceholder: "Defaults to database@host",
      required: {
        host: "Enter the host.",
        username: "Enter the user name.",
      },
      portInvalid: "The port is a number from 1 to 65535.",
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
      savePasswordHint:
        "Without it, you enter the password again each time you open the app.",
    },
    list: {
      description: "Establish or create a new connection.",
    },
    delete: {
      title: "Delete connection",
      description: (name: string) =>
        `Delete ${name}? Its saved password is removed too. The databases are not touched.`,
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
      title: "Edit Connection",
      description: "Edit your database connection settings.",
      submit: "Save Changes",
      updatedTitle: "Connection updated",
      updatedDescription: "Connection updated and reconnected successfully.",
    },
  },

  schema: {
    databases: "Databases",
    needConnectionLead: "You need to add ",
    needConnectionTail: "an active connection.",
    loadingTitle: "Loading databases",
    loadingDescription: "Fetching database information...",
    loadedTitle: "Databases loaded",
    loadedDescription: (count: number) =>
      `Successfully loaded ${count} databases`,
    noneFound: "No databases found or connection issue",
    loadErrorTitle: "Database loading error",
  },

  sql: {
    queryTabTitle: (id: string) => `Query ${id}`,
    selectQuery: "Select a query",
    closeTab: (title: string) => `Close ${title}`,
    runQuery: "Run Query",
    nullCell: "NULL",
    selectConnectionFirst: "Please select a connection first",
    queryErrorTitle: "Query Error",
    unknownTarget: "Unable to determine table or column name",
    updateNeedsWhere: "Cannot update without WHERE conditions",
    updateSuccessTitle: "Update successful",
    updateSuccessDescription: "The value has been updated in the database",
    updateErrorTitle: "Update Error",
  },
} as const
