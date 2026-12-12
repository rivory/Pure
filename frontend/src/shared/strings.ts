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
      disable: "No encryption",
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
