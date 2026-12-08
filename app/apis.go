package app

import (
	"context"

	"pureSQL/internal/model"
	"pureSQL/internal/query"
	"pureSQL/internal/schema"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// The exported methods of the APIs are what the frontend can call: their names
// and arguments are the frontend's contract. Everything else is unexported,
// because Wails binds every exported method.

// connectionService is what ConnectionsAPI needs of internal/conn.
type connectionService interface {
	List(ctx context.Context) ([]model.Connection, error)
	Add(ctx context.Context, c model.Connection, password string) error
	Update(ctx context.Context, c model.Connection, password string) error
	SetActive(ctx context.Context, c model.Connection) error
}

// schemaService is what SchemaAPI needs of internal/schema.
type schemaService interface {
	Databases(ctx context.Context) ([]model.Database, error)
	TablesFor(ctx context.Context, db string) ([]string, error)
	Tables(ctx context.Context, connUUID string) ([]string, error)
	TableInfo(ctx context.Context, connUUID string) ([]schema.TableInfo, error)
}

// queryService is what QueryAPI needs of internal/query.
type queryService interface {
	Query(ctx context.Context, connUUID, sql string) (*query.QueryResult, error)
}

// canceller is what QueryAPI needs of the job registry.
type canceller interface {
	Cancel(id string) error
}

// ConnectionsAPI lists, adds, edits and activates saved connections.
type ConnectionsAPI struct {
	base func() context.Context
	svc  func() connectionService
}

// ListConnections returns the saved connections, without passwords.
func (a *ConnectionsAPI) ListConnections() ([]model.Connection, error) {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	conns, err := a.svc().List(ctx)
	if err != nil {
		return nil, fail("ListConnections", err)
	}

	return conns, nil
}

// AddConnection tests and saves a new connection.
func (a *ConnectionsAPI) AddConnection(conn model.Connection, password string) error {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	return fail("AddConnection", a.svc().Add(ctx, conn, password))
}

// UpdateConnection tests and saves the new settings of a connection. An empty
// password keeps the stored one.
func (a *ConnectionsAPI) UpdateConnection(conn model.Connection, password string) error {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	return fail("UpdateConnection", a.svc().Update(ctx, conn, password))
}

// SetActiveConnection makes a saved connection the active one. Only its UUID
// is used.
func (a *ConnectionsAPI) SetActiveConnection(conn model.Connection) error {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	return fail("SetActiveConnection", a.svc().SetActive(ctx, conn))
}

// SchemaAPI reads databases, tables and columns.
type SchemaAPI struct {
	base func() context.Context
	svc  func() schemaService
}

// ListDatabase returns the databases of the active connection's server, each
// with its tables.
func (a *SchemaAPI) ListDatabase() ([]model.Database, error) {
	dbs, err := a.svc().Databases(a.base())
	if err != nil {
		return nil, fail("ListDatabase", err)
	}

	return dbs, nil
}

// ListTableForDatabase returns the tables of one database of the active
// connection's server. An empty name means the connection's own database.
func (a *SchemaAPI) ListTableForDatabase(db string) ([]string, error) {
	tables, err := a.svc().TablesFor(a.base(), db)
	if err != nil {
		return nil, fail("ListTableForDatabase", err)
	}

	return tables, nil
}

// ListTables returns the tables of a saved connection's own database.
func (a *SchemaAPI) ListTables(connUUID string) ([]string, error) {
	tables, err := a.svc().Tables(a.base(), connUUID)
	if err != nil {
		return nil, fail("ListTables", err)
	}

	return tables, nil
}

// GetTableInfo returns the tables of a saved connection's own database with
// their columns.
func (a *SchemaAPI) GetTableInfo(connUUID string) ([]schema.TableInfo, error) {
	info, err := a.svc().TableInfo(a.base(), connUUID)
	if err != nil {
		return nil, fail("GetTableInfo", err)
	}

	return info, nil
}

// QueryAPI runs statements and cancels the jobs that run them. The frontend
// does not call Query yet: the query engine comes with stage S1.
type QueryAPI struct {
	base func() context.Context
	svc  func() queryService
	jobs canceller
}

// Query runs a statement on a saved connection.
func (a *QueryAPI) Query(connUUID string, sql string) (*query.QueryResult, error) {
	res, err := a.svc().Query(a.base(), connUUID, sql)
	if err != nil {
		return nil, fail("Query", err)
	}

	return res, nil
}

// Cancel stops the job with the given ID. An unknown ID is a NOT_FOUND error.
func (a *QueryAPI) Cancel(id string) error {
	return fail("Cancel", a.jobs.Cancel(id))
}

// windowRuntime is the window of the application.
type windowRuntime interface {
	IsMaximised(ctx context.Context) bool
	Maximise(ctx context.Context)
	Unmaximise(ctx context.Context)
}

// wailsWindow is the window as the Wails runtime has it.
type wailsWindow struct{}

func (wailsWindow) IsMaximised(ctx context.Context) bool { return runtime.WindowIsMaximised(ctx) }
func (wailsWindow) Maximise(ctx context.Context)         { runtime.WindowMaximise(ctx) }
func (wailsWindow) Unmaximise(ctx context.Context)       { runtime.WindowUnmaximise(ctx) }

// WindowAPI controls the window.
type WindowAPI struct {
	base func() context.Context
	rt   windowRuntime
}

// TitleBarPressedDouble maximises the window, or restores it if it is
// maximised. The frontend calls it on a double click on its own title bar.
func (a *WindowAPI) TitleBarPressedDouble() {
	ctx := a.base()
	if a.rt.IsMaximised(ctx) {
		a.rt.Unmaximise(ctx)
	} else {
		a.rt.Maximise(ctx)
	}
}

// SettingsAPI will hold the application settings (theme, motion). It has no
// methods yet, and the struct exists so that the bound API set is stable.
type SettingsAPI struct{}
