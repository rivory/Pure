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
    searchPlaceholder: "Search...",
    searchButton: "Search tables, queries and actions",
    searchShortcutMac: "⌘K",
    searchShortcutOther: "Ctrl K",
    sidebarLabel: "Database",
    switchToLight: "Switch to the light theme",
    switchToDark: "Switch to the dark theme",
    breadcrumbQueries: "Queries",
    crashDescription: "This part of the app hit an unexpected error.",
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
