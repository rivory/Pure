package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"pureSQL/internal/config"
	"pureSQL/internal/conn"
	"pureSQL/internal/model"
	"pureSQL/internal/query"
	"pureSQL/internal/schema"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// appName is the service name for the keychain entries.
const appName = "pureSQL"

// App struct
type App struct {
	ctx    context.Context
	store  *store.Store
	conns  *conn.Service
	schema *schema.Service
	query  *query.Service
}

func (a *App) setConns(c *conn.Service) {
	a.conns = c
	a.schema = schema.New(c)
	a.query = query.New(c)
}

// NewApp creates a new App application struct
func NewApp() *App {
	a := &App{}
	a.setConns(conn.Unavailable(errors.New("the application has not started")))
	return a
}

// startup is called when the app starts. The context is saved
// so we can call the runtime methods
func (a *App) startup(ctx context.Context) {
	a.ctx = ctx

	svc, st, err := openConnectionService()
	if err != nil {
		// The window still opens, and every connection call reports the cause.
		log.Printf("startup: %v", err)
		a.setConns(conn.Unavailable(err))
		return
	}

	svc.Start(ctx)
	a.store = st
	a.setConns(svc)
}

// openConnectionService opens the local storage and builds the service on it.
func openConnectionService() (*conn.Service, *store.Store, error) {
	paths, err := config.Default()
	if err != nil {
		return nil, nil, err
	}
	st, err := store.Open(paths.DB)
	if err != nil {
		return nil, nil, fmt.Errorf("open %s: %w", paths.DB, err)
	}

	return conn.New(st, secrets.Detect(appName)), st, nil
}

func (a *App) shutdown(ctx context.Context) {
	a.conns.Close()
	if a.store != nil {
		if err := a.store.Close(); err != nil {
			log.Printf("shutdown: close store: %v", err)
		}
	}
}

// Greet returns a greeting for the given name
func (a *App) Greet(name string) string {
	return fmt.Sprintf("Hello %s, It's show time!", name)
}

func (a *App) TitleBarPressedDouble() {
	// maximize window or minimize window in wails
	if runtime.WindowIsMaximised(a.ctx) {
		runtime.WindowUnmaximise(a.ctx)
	} else {
		runtime.WindowMaximise(a.ctx)
	}
}

// Temporary bridge to the services in internal/, removed by the app package.

func (a *App) ListConnections() ([]model.Connection, error) { return a.conns.List(a.ctx) }
func (a *App) AddConnection(c model.Connection, password string) error {
	return a.conns.Add(a.ctx, c, password)
}
func (a *App) UpdateConnection(c model.Connection, password string) error {
	return a.conns.Update(a.ctx, c, password)
}
func (a *App) SetActiveConnection(c model.Connection) error { return a.conns.SetActive(a.ctx, c) }
func (a *App) ListDatabase() ([]model.Database, error)      { return a.schema.Databases(a.ctx) }
func (a *App) ListTableForDatabase(db string) ([]string, error) {
	return a.schema.TablesFor(a.ctx, db)
}
func (a *App) ListTables(id string) ([]string, error) { return a.schema.Tables(a.ctx, id) }
func (a *App) GetTableInfo(id string) ([]schema.TableInfo, error) {
	return a.schema.TableInfo(a.ctx, id)
}
func (a *App) Query(id, sql string) (*query.QueryResult, error) { return a.query.Query(a.ctx, id, sql) }
