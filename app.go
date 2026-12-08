package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"pureSQL/backend"
	"pureSQL/internal/config"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// appName is the service name for the keychain entries.
const appName = "pureSQL"

// App struct
type App struct {
	ctx   context.Context
	store *store.Store
	*backend.ConnectionService
}

// NewApp creates a new App application struct
func NewApp() *App {
	return &App{
		ctx:               nil,
		ConnectionService: backend.NewUnavailable(errors.New("the application has not started")),
	}
}

// startup is called when the app starts. The context is saved
// so we can call the runtime methods
func (a *App) startup(ctx context.Context) {
	a.ctx = ctx

	svc, st, err := openConnectionService()
	if err != nil {
		// The window still opens, and every connection call reports the cause.
		log.Printf("startup: %v", err)
		a.ConnectionService = backend.NewUnavailable(err)
		return
	}

	backend.Start(svc, ctx)
	a.store = st
	a.ConnectionService = svc
}

// openConnectionService opens the local storage and builds the service on it.
func openConnectionService() (*backend.ConnectionService, *store.Store, error) {
	paths, err := config.Default()
	if err != nil {
		return nil, nil, err
	}
	st, err := store.Open(paths.DB)
	if err != nil {
		return nil, nil, fmt.Errorf("open %s: %w", paths.DB, err)
	}

	return backend.NewConnectionService(st, secrets.Detect(appName)), st, nil
}

func (a *App) shutdown(ctx context.Context) {
	backend.Close(a.ConnectionService)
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
