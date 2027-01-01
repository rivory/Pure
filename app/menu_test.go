package app

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v2/pkg/menu"
)

// clickAll runs every item of the menu and returns the labels seen, with the
// key of each item that has one.
func clickAll(t *testing.T, m *menu.Menu) (labels []string, keys map[string]string) {
	t.Helper()
	keys = map[string]string{}
	for _, item := range m.Items {
		if item.SubMenu != nil {
			l, k := clickAll(t, item.SubMenu)
			labels = append(labels, l...)
			for key, label := range k {
				if other, ok := keys[key]; ok {
					t.Errorf("%q and %q have the same key", label, other)
				}
				keys[key] = label
			}
			continue
		}
		if item.Click == nil {
			continue // a separator, or a menu that macOS fills
		}
		labels = append(labels, item.Label)
		if a := item.Accelerator; a != nil {
			key := a.Key
			for _, mod := range a.Modifiers {
				key += "+" + string(mod)
			}
			keys[key] = item.Label
		}
		item.Click(&menu.CallbackData{MenuItem: item})
	}

	return labels, keys
}

func TestMenu(t *testing.T) {
	var commands, urls []string
	var about, hide, quit int
	m := buildMenu(menuActions{
		command: func(id string) { commands = append(commands, id) },
		about:   func() { about++ },
		hide:    func() { hide++ },
		quit:    func() { quit++ },
		open:    func(url string) { urls = append(urls, url) },
	})

	labels, _ := clickAll(t, m)
	if about != 1 || hide != 1 || quit != 1 || len(urls) != 2 {
		t.Errorf("about %d, hide %d, quit %d, %d addresses; want 1, 1, 1, 2", about, hide, quit, len(urls))
	}
	if len(labels) != len(commands)+5 {
		t.Errorf("%d items for %d commands", len(labels), len(commands))
	}

	// An item whose command does not exist would do nothing, silently.
	var source strings.Builder
	err := filepath.WalkDir("../frontend/src", func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.Contains(path, ".test.") {
			return err
		}
		b, err := os.ReadFile(path)
		source.Write(b)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range commands {
		if !regexp.MustCompile(`id(:| ===) "` + regexp.QuoteMeta(id) + `"`).MatchString(source.String()) {
			t.Errorf("the frontend has no command %q", id)
		}
	}
}

// Before Startup, and in a test, there is no window to act on.
func TestMenuWithoutWindow(t *testing.T) {
	a := NewUnavailable(os.ErrNotExist)
	clickAll(t, a.Menu())
}
