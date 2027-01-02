package main

import (
	"embed"
	"log/slog"
	"runtime"

	"pureSQL/app"
	"pureSQL/internal/apperr"
	"pureSQL/internal/config"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	// If the application directory cannot be found, the window still opens
	// and every call reports why.
	paths, err := config.Default()
	var a *app.App
	if err == nil {
		a, err = app.New(paths)
	}
	if err != nil {
		slog.Error("start", "err", err)
		a = app.NewUnavailable(err)
	}

	// Elsewhere a menu bar would take room in the window, which has the palette.
	var menuBar *menu.Menu
	if runtime.GOOS == "darwin" {
		menuBar = a.Menu()
	}

	// Create application with options
	err = wails.Run(&options.App{
		Title:     "pureSQL",
		Width:     1024,
		Height:    768,
		MinWidth:  960,
		MinHeight: 640,
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		BackgroundColour: &options.RGBA{R: 27, G: 38, B: 54, A: 1},
		Menu:             menuBar,
		OnStartup:        a.Startup,
		OnShutdown:       a.Shutdown,
		Bind: []interface{}{
			a.Connections,
			a.Schema,
			a.Query,
			a.History,
			a.Saved,
			a.Tabs,
			a.Window,
			a.Settings,
			a.Import,
			a.Dump,
			a.Actions,
		},
		Mac: &mac.Options{
			TitleBar: mac.TitleBarHidden(),
		},
		// Bound methods return *apperr.Error, and the frontend receives its
		// JSON encoding as the message (see apperr.Format).
		ErrorFormatter: apperr.Format,
	})

	if err != nil {
		slog.Error("run", "err", err)
	}
}
