package app

import (
	"context"
	"os"
	"path/filepath"
	"time"

	"pureSQL/internal/dump"
	"pureSQL/internal/store"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// dumpService is what DumpAPI needs of internal/dump.
type dumpService interface {
	Tools(ctx context.Context, connUUID, database, chosen string) (*dump.Tools, error)
	Prepare(ctx context.Context, spec dump.Spec, chosen string) (dumpJob, error)
}

// dumpJob is a dump.Job.
type dumpJob interface {
	Database() string
	RestoreCommand(path string) string
	Run(ctx context.Context, path string, report func(dump.Progress)) error
}

// dumps makes dump.Service a dumpService.
type dumps struct{ *dump.Service }

func (d dumps) Prepare(ctx context.Context, spec dump.Spec, chosen string) (dumpJob, error) {
	return d.Service.Prepare(ctx, spec, chosen)
}

// settingStore is what DumpAPI needs of internal/store.
type settingStore interface {
	Setting(ctx context.Context, key string) (string, error)
	SetSetting(ctx context.Context, key, value string) error
}

// dumpFiles is the file dialogs of DumpAPI. Each returns "" if the user
// cancelled.
type dumpFiles interface {
	ChoosePgDump(ctx context.Context, folder string) (string, error)
	SaveDump(ctx context.Context, name string, format exportFormat) (string, error)
}

func (wailsFiles) ChoosePgDump(ctx context.Context, folder string) (string, error) {
	return runtime.OpenFileDialog(ctx, runtime.OpenDialogOptions{
		Title:            "Choose pg_dump",
		DefaultDirectory: folder,
		ShowHiddenFiles:  true,
		// Postgres.app has it inside.
		TreatPackagesAsDirectories: true,
	})
}

func (wailsFiles) SaveDump(ctx context.Context, name string, format exportFormat) (string, error) {
	return runtime.SaveFileDialog(ctx, runtime.SaveDialogOptions{
		Title:                "Dump database",
		DefaultFilename:      name,
		CanCreateDirectories: true,
		Filters:              []runtime.FileFilter{{DisplayName: format.label, Pattern: "*." + format.extension}},
	})
}

var dumpFormats = map[string]exportFormat{
	dump.FormatPlain:  {"SQL", "sql"},
	dump.FormatCustom: {"PostgreSQL archive", "dump"},
}

// dumpTimeout bounds what comes before the file dialog: reaching the server and
// looking for pg_dump, whose first run can be slow (see dump.Inspect).
const dumpTimeout = time.Minute

// DumpAPI writes a database to a file with the pg_dump of the computer.
// QueryAPI.Cancel stops a dump, like an export.
type DumpAPI struct {
	base     func() context.Context
	svc      func() dumpService
	settings func() (settingStore, error)
	runs     runTracker
	files    dumpFiles
	now      func() time.Time
}

// chosen is the path of the pg_dump the user picked, or "".
func (a *DumpAPI) chosen(ctx context.Context) (string, error) {
	st, err := a.settings()
	if err != nil {
		return "", err
	}
	return st.Setting(ctx, store.PgDumpPath)
}

// FindTools says which pg_dump can dump a database of a saved connection (its own
// when database is empty), or what is missing. It asks the server for its version.
func (a *DumpAPI) FindTools(connUUID string, database string) (*dump.Tools, error) {
	ctx, cancel := withTimeout(a.base(), dumpTimeout)
	defer cancel()

	chosen, err := a.chosen(ctx)
	if err != nil {
		return nil, fail("FindTools", err)
	}
	tools, err := a.svc().Tools(ctx, connUUID, database, chosen)
	if err != nil {
		return nil, fail("FindTools", err)
	}

	return tools, nil
}

// ChoosePgDump opens a file dialog for the pg_dump to use, and keeps the choice.
// It returns null if the user cancelled. Another program is a VALIDATION error.
func (a *DumpAPI) ChoosePgDump() (*dump.Tool, error) {
	st, err := a.settings()
	if err != nil {
		return nil, fail("ChoosePgDump", err)
	}
	folder := ""
	if before, err := st.Setting(a.base(), store.PgDumpPath); err == nil && before != "" {
		// The dialog refuses a folder that is gone.
		if info, err := os.Stat(filepath.Dir(before)); err == nil && info.IsDir() {
			folder = filepath.Dir(before)
		}
	}
	path, err := a.files.ChoosePgDump(a.base(), folder)
	if err != nil {
		return nil, fail("ChoosePgDump", err)
	}
	if path == "" {
		return nil, nil
	}
	tool, err := dump.Inspect(a.base(), path)
	if err != nil {
		return nil, fail("ChoosePgDump", err)
	}
	if err := st.SetSetting(a.base(), store.PgDumpPath, path); err != nil {
		return nil, fail("ChoosePgDump", err)
	}

	return &tool, nil
}

// DumpStarted is a dump that began.
type DumpStarted struct {
	// Path is the file, "" when the user closed the dialog and nothing began.
	Path string `json:"path"`
	// Restore is the command that reads the file back into a database called
	// new_database, "" when none is safe to give (see dump.Job.RestoreCommand).
	Restore string `json:"restore"`
}

// StartDump asks where to save, then writes the dump to that file in the
// background. jobID works as in QueryAPI.ExportResult, with a dump.Progress as
// the data of the progress events. What pg_dump said when it failed is the detail
// of the error.
func (a *DumpAPI) StartDump(jobID string, spec dump.Spec) (DumpStarted, error) {
	none := DumpStarted{}
	ctx, cancel := withTimeout(a.base(), dumpTimeout)
	defer cancel()

	chosen, err := a.chosen(ctx)
	if err != nil {
		return none, fail("StartDump", err)
	}
	// Before the dialog, so that nobody picks a file for a dump that cannot be.
	job, err := a.svc().Prepare(ctx, spec, chosen)
	if err != nil {
		return none, fail("StartDump", err)
	}
	format := dumpFormats[spec.Format]
	name := job.Database() + " " + a.now().Format("2006-01-02 15.04")
	path, err := a.files.SaveDump(a.base(), fileName(name, format.extension), format)
	if err != nil {
		return none, fail("StartDump", err)
	}
	if path == "" {
		return none, nil
	}

	err = a.runs.StartAs(a.base(), jobID, func(ctx context.Context, report func(any)) error {
		return fail("StartDump", job.Run(ctx, path, func(p dump.Progress) { report(p) }))
	})
	if err != nil {
		return none, fail("StartDump", err)
	}

	return DumpStarted{Path: path, Restore: job.RestoreCommand(path)}, nil
}
