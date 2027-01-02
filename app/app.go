// Package app is the layer Wails binds to the frontend. Each API is a thin
// adapter over a service in internal/: it takes the arguments the frontend
// sends, gives the service a context, and returns errors as *apperr.Error. The
// APIs hold no logic of their own, so they can be tested without Wails.
package app

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"sync"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/config"
	"pureSQL/internal/conn"
	"pureSQL/internal/csvimport"
	"pureSQL/internal/dump"
	"pureSQL/internal/jobs"
	"pureSQL/internal/logx"
	"pureSQL/internal/query"
	"pureSQL/internal/schema"
	"pureSQL/internal/secrets"
	"pureSQL/internal/sshtunnel"
	"pureSQL/internal/store"
	"pureSQL/internal/tableaction"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// appName is the service name for the keychain entries.
const appName = "pureSQL"

// errNotStarted is what every call reports before Startup has run.
var errNotStarted = errors.New("the application has not started")

// App owns the services and the APIs bound to the frontend. Its own methods are
// not bound: main passes the APIs to Wails, and Startup and Shutdown to its
// lifecycle hooks.
type App struct {
	// The APIs to bind.
	Connections *ConnectionsAPI
	Schema      *SchemaAPI
	Query       *QueryAPI
	History     *HistoryAPI
	Saved       *SavedAPI
	Tabs        *TabsAPI
	Window      *WindowAPI
	Settings    *SettingsAPI
	Import      *ImportAPI
	Dump        *DumpAPI
	Actions     *TableActionsAPI

	paths config.Paths
	jobs  *jobs.Registry
	// detectSecrets opens the secrets store. A field so tests do not touch the
	// operating system keychain.
	detectSecrets func() secrets.Store

	mu       sync.RWMutex // guards the fields below
	ctx      context.Context
	services services
	store    *store.Store
	logs     io.Closer
	// startErr is why the services are unavailable, when they are.
	startErr error
}

// services are the internal services the APIs use.
type services struct {
	conns  *conn.Service
	schema *schema.Service
	query  *query.Engine
	csv    *csvimport.Service
	dump   *dump.Service
	action *tableaction.Service
}

func newServices(c *conn.Service) services {
	return services{conns: c, schema: schema.New(c), query: query.NewEngine(c, query.DefaultBudget), csv: csvimport.New(c), dump: dump.New(c), action: tableaction.New(c)}
}

// New returns an app that keeps its files in paths. Nothing is opened until
// Startup. Until then, and if opening fails, every call reports why.
func New(paths config.Paths) (*App, error) {
	if paths.Dir == "" {
		return nil, errors.New("no directory for the application files")
	}

	return newApp(paths), nil
}

// NewUnavailable returns an app whose calls all fail with cause, for when the
// application directory cannot even be located. The window still opens, and
// tells the user what is wrong.
func NewUnavailable(cause error) *App {
	a := newApp(config.Paths{})
	a.startErr = cause
	a.services = newServices(conn.Unavailable(cause))

	return a
}

func newApp(paths config.Paths) *App {
	a := &App{
		paths:         paths,
		detectSecrets: func() secrets.Store { return secrets.Detect(appName) },
		services:      newServices(conn.Unavailable(errNotStarted)),
	}
	a.jobs = jobs.New(a.emit)

	a.Connections = &ConnectionsAPI{base: a.baseContext, svc: func() connectionService { return a.current().conns }, files: wailsFiles{}}
	a.Schema = &SchemaAPI{base: a.baseContext, svc: func() schemaService { return a.current().schema }}
	a.History = &HistoryAPI{base: a.baseContext, store: a.historyStore}
	a.Query = &QueryAPI{base: a.baseContext, svc: func() queryService { return a.current().query }, runs: a.jobs, files: wailsFiles{}, history: a.History}
	a.Saved = &SavedAPI{base: a.baseContext, store: a.savedStore}
	a.Tabs = &TabsAPI{base: a.baseContext, store: a.tabStore}
	a.Window = &WindowAPI{base: a.baseContext, rt: wailsWindow{}}
	a.Settings = &SettingsAPI{}
	a.Import = &ImportAPI{base: a.baseContext, svc: func() importService { return a.current().csv }, runs: a.jobs, files: wailsFiles{}}
	a.Dump = &DumpAPI{base: a.baseContext, svc: func() dumpService { return dumps{a.current().dump} }, settings: a.settingStore, runs: a.jobs, files: wailsFiles{}, now: time.Now}
	a.Actions = &TableActionsAPI{base: a.baseContext, svc: func() actionService { return a.current().action }, runs: a.jobs, history: a.History}

	return a
}

func (a *App) current() services {
	a.mu.RLock()
	defer a.mu.RUnlock()

	return a.services
}

// tabStore is the local storage, or why there is none.
func (a *App) tabStore() (tabStore, error) {
	a.mu.RLock()
	defer a.mu.RUnlock()

	switch {
	case a.store != nil:
		return a.store, nil
	case a.startErr != nil:
		return nil, a.startErr
	}

	return nil, errNotStarted
}

// savedStore is the local storage, or why there is none.
func (a *App) savedStore() (savedStore, error) {
	a.mu.RLock()
	defer a.mu.RUnlock()

	switch {
	case a.store != nil:
		return a.store, nil
	case a.startErr != nil:
		return nil, a.startErr
	}

	return nil, errNotStarted
}

// settingStore is the local storage, or why there is none.
func (a *App) settingStore() (settingStore, error) {
	a.mu.RLock()
	defer a.mu.RUnlock()

	switch {
	case a.store != nil:
		return a.store, nil
	case a.startErr != nil:
		return nil, a.startErr
	}

	return nil, errNotStarted
}

// historyStore is the local storage, or why there is none.
func (a *App) historyStore() (historyStore, error) {
	a.mu.RLock()
	defer a.mu.RUnlock()

	switch {
	case a.store != nil:
		return a.store, nil
	case a.startErr != nil:
		return nil, a.startErr
	}

	return nil, errNotStarted
}

// baseContext is the context calls derive theirs from: the application
// context, which Wails cancels on shutdown. Before Startup it is Background.
func (a *App) baseContext() context.Context {
	a.mu.RLock()
	defer a.mu.RUnlock()

	if a.ctx == nil {
		return context.Background()
	}

	return a.ctx
}

// emit sends a job event to the frontend. The Wails runtime only accepts the
// context it created, so the context the job was started with is not used.
func (a *App) emit(_ context.Context, name string, data any) {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()

	if ctx == nil {
		return // not running inside Wails
	}
	runtime.EventsEmit(ctx, name, data)
}

// Startup is called by Wails when the window is about to open. It opens the log
// and the local storage. If the storage cannot be opened the window still
// opens, and every call reports the cause.
func (a *App) Startup(ctx context.Context) {
	logger, closer := logx.New(os.Stderr), io.Closer(nil)
	if a.paths.Log != "" {
		l, c, err := logx.Open(a.paths.Log)
		if err != nil {
			// Not worth refusing to start: the terminal gets the log.
			logger.Warn("startup: log file unavailable", "err", err)
		} else {
			logger, closer = l, c
		}
	}
	slog.SetDefault(logger)

	a.mu.Lock()
	a.ctx = ctx
	a.logs = closer
	if a.startErr != nil { // see NewUnavailable
		a.mu.Unlock()
		logger.Error("startup", "err", a.startErr)
		return
	}
	a.mu.Unlock()

	svc, st, err := a.openServices(ctx)
	if err != nil {
		// The window still opens, and every connection call reports the cause.
		logger.Error("startup", "err", err)
		a.mu.Lock()
		a.startErr = err
		a.services = newServices(conn.Unavailable(err))
		a.mu.Unlock()
		return
	}

	a.mu.Lock()
	a.store = st
	a.services = newServices(svc)
	a.mu.Unlock()
}

// openServices opens the local storage and builds the connection service on it.
func (a *App) openServices(ctx context.Context) (*conn.Service, *store.Store, error) {
	st, err := store.Open(a.paths.DB)
	if err != nil {
		return nil, nil, fmt.Errorf("open %s: %w", a.paths.DB, err)
	}

	svc := conn.New(st, a.detectSecrets())
	svc.UseHostKeys(sshtunnel.NewHostKeys(a.paths.KnownHosts, a.paths.UserKnownHosts))
	svc.Start(ctx)

	return svc, st, nil
}

// Shutdown is called by Wails when the application closes.
func (a *App) Shutdown(_ context.Context) {
	a.mu.Lock()
	conns, engine, st, logs := a.services.conns, a.services.query, a.store, a.logs
	a.store, a.logs = nil, nil
	a.mu.Unlock()

	// The jobs first: an export deletes its partial file.
	if !a.jobs.Stop(stopTimeout) {
		slog.Warn("shutdown: a job did not stop in time")
	}
	// Then the sessions: closing one rolls back its open transaction.
	engine.Close()
	conns.Close()
	if st != nil {
		if err := st.Close(); err != nil {
			slog.Error("shutdown: close store", "err", err)
		}
	}
	if logs != nil {
		logs.Close()
	}
}

// Timeouts of the calls that go to the server or the disk, and not further.
const connectionsTimeout = 30 * time.Second

// stopTimeout is how long the application waits for its jobs when it closes. A
// cancelled query can take 5 seconds to answer, and its ROLLBACK as long.
const stopTimeout = 10 * time.Second

// tabsTimeout bounds a read or write of the saved tabs, in the local database.
const tabsTimeout = 10 * time.Second

// addConnectionTestTimeout is how long AddConnection tests a new connection before it gives
// up. The first-run screen tells the user that it stops after 10 seconds, so the
// two must agree.
const addConnectionTestTimeout = 10 * time.Second

// addSSHConnectionTestTimeout is the same for a connection through an SSH
// server. The first-run screen says 20 seconds then.
const addSSHConnectionTestTimeout = 20 * time.Second

// withTimeout derives the context of a call.
func withTimeout(base context.Context, d time.Duration) (context.Context, context.CancelFunc) {
	return context.WithTimeout(base, d)
}

// fail logs an error that a bound method is about to return and converts it to
// an *apperr.Error. It returns a nil error for a nil err.
func fail(method string, err error) error {
	e := apperr.From(err)
	if e == nil {
		return nil
	}
	slog.Warn("call failed", "method", method, "code", e.Code, "err", e.Message)

	return e
}
