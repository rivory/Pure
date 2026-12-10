// Every user-visible text of the app, in English, grouped by area. There is no
// i18n library yet: components import this object instead of writing literals.
export const strings = {
  common: {
    genericError: "An error occurred",
    defaultErrorTitle: "Something went wrong",
    errorTitle: "Error",
    requestFailedTitle: "Uh oh! Something went wrong.",
    requestProblem: "There was a problem with your request.",
  },

  app: {
    searchPlaceholder: "Search...",
    searchHint: "Press Cmd+K to search",
    breadcrumbQueries: "Queries",
  },

  connections: {
    title: "Connections",
    addDatabase: "Add Database",
    addConnection: "Add Connection",
    newConnection: "New connection",
    editConnection: "Edit connection",
    deleteConnection: (name: string) => `Delete ${name}`,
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
    // The newer dialog, used from the connection list.
    add: {
      title: "New connection",
      description: "Add a new connection.",
      submit: "Add",
    },
    // The older dialog, used from the sidebar connection switcher.
    addLegacy: {
      title: "Add Connection",
      description: "Add a connection to connect to it.",
      submit: "Add",
    },
    // The newer and the older edit dialogs have the same text.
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
