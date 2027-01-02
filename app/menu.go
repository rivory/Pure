package app

import (
	"context"
	"runtime/debug"

	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/menu/keys"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// menuEvent tells the frontend which command was picked in the menu bar. Its
// data is the id of the command (see frontend/src/app/use-app-menu.ts).
const menuEvent = "menu:command"

const (
	websiteURL = "https://rivory.github.io/Pure"
	issuesURL  = "https://github.com/rivory/Pure/issues/new"
)

// Menu is the menu bar of macOS. Its items run the commands of the frontend,
// which also handles their keys: the web view gets a key first, and the menu
// only when the page did not take it. So nothing runs twice.
func (a *App) Menu() *menu.Menu {
	return buildMenu(menuActions{
		command: func(id string) { a.emit(context.Background(), menuEvent, id) },
		about:   a.showAbout,
		hide:    a.withRuntime(runtime.Hide),
		quit:    a.withRuntime(runtime.Quit),
		open: func(url string) {
			a.withRuntime(func(ctx context.Context) { runtime.BrowserOpenURL(ctx, url) })()
		},
	})
}

type menuActions struct {
	command           func(id string)
	about, hide, quit func()
	open              func(url string)
}

func buildMenu(do menuActions) *menu.Menu {
	m := menu.NewMenu()
	call := func(f func()) menu.Callback { return func(*menu.CallbackData) { f() } }
	cmd, shiftCmd := keys.CmdOrCtrl, func(key string) *keys.Accelerator {
		return keys.Combo(key, keys.CmdOrCtrlKey, keys.ShiftKey)
	}
	add := func(to *menu.Menu, label, id string, key *keys.Accelerator) {
		to.AddText(label, key, call(func() { do.command(id) }))
	}

	// Written out, and not menu.AppMenu(): nothing can be added to that one, and
	// Settings belongs here.
	own := m.AddSubmenu(appName)
	own.AddText("About "+appName, nil, call(do.about))
	own.AddSeparator()
	add(own, "Settings…", "view.settings", cmd(","))
	own.AddSeparator()
	own.AddText("Hide "+appName, cmd("h"), call(do.hide))
	own.AddSeparator()
	own.AddText("Quit "+appName, cmd("q"), call(do.quit))

	file := m.AddSubmenu("File")
	add(file, "New Query Tab", "tabs.new", cmd("n"))
	add(file, "Reopen Closed Tab", "tabs.reopen", shiftCmd("t"))
	file.AddSeparator()
	add(file, "Save Query", "tabs.save", cmd("s"))
	add(file, "Save Query As…", "tabs.saveAs", shiftCmd("s"))
	file.AddSeparator()
	add(file, "Export Results…", "sql.export", cmd("e"))
	add(file, "Import CSV…", "table.importCsv", nil)
	file.AddSeparator()
	add(file, "Close Tab", "tabs.close", cmd("w"))

	m.Append(menu.EditMenu())

	query := m.AddSubmenu("Query")
	add(query, "Run", "sql.run", cmd("enter"))
	add(query, "Run All", "sql.runAll", shiftCmd("enter"))
	add(query, "Cancel", "sql.cancel", cmd("."))
	query.AddSeparator()
	add(query, "Explain", "sql.explain", nil)
	// Without its key: Shift+Option+F types a letter outside the editor.
	add(query, "Format", "sql.format", nil)

	connection := m.AddSubmenu("Connection")
	add(connection, "New Connection…", "connections.new", nil)
	add(connection, "Connections…", "connections.switch", nil)
	connection.AddSeparator()
	add(connection, "Relations Map", "view.relations", nil)
	connection.AddSeparator()
	add(connection, "Dump Database…", "database.dump", nil)

	view := m.AddSubmenu("View")
	add(view, "Search…", "palette.search", cmd("p"))
	add(view, "Commands…", "palette.commands", shiftCmd("p"))
	view.AddSeparator()
	add(view, "Show or Hide Sidebar", "view.sidebar", cmd("b"))
	add(view, "Toggle Theme", "view.theme", nil)

	m.Append(menu.WindowMenu())

	help := m.AddSubmenu("Help")
	add(help, "Keyboard Shortcuts", "help.shortcuts", nil)
	help.AddSeparator()
	help.AddText(appName+" Website", nil, call(func() { do.open(websiteURL) }))
	help.AddText("Report a Problem…", nil, call(func() { do.open(issuesURL) }))

	return m
}

// withRuntime gives f the context of Wails. Before Startup there is none, and
// nothing to act on.
func (a *App) withRuntime(f func(context.Context)) func() {
	return func() {
		a.mu.RLock()
		ctx := a.ctx
		a.mu.RUnlock()

		if ctx != nil {
			f(ctx)
		}
	}
}

func (a *App) showAbout() {
	a.withRuntime(func(ctx context.Context) {
		_, _ = runtime.MessageDialog(ctx, runtime.MessageDialogOptions{
			Type:    runtime.InfoDialog,
			Title:   appName,
			Message: "A PostgreSQL client.\n" + buildVersion(),
		})
	})()
}

// buildVersion is the release, or the commit of a build that has none.
func buildVersion() string {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return "Development build"
	}
	for _, s := range info.Settings {
		if s.Key == "vcs.revision" && len(s.Value) >= 7 {
			return "Build " + s.Value[:7]
		}
	}

	return "Development build"
}
