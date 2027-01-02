package app

import (
	"context"
	"log/slog"
	"sync"

	"pureSQL/internal/apperr"
	"pureSQL/internal/csvimport"
	"pureSQL/internal/jobs"

	"github.com/google/uuid"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// importService is what ImportAPI needs of internal/csvimport.
type importService interface {
	Table(ctx context.Context, target csvimport.Target) (csvimport.Table, error)
	Import(ctx context.Context, spec csvimport.Spec, file csvimport.File, report func(csvimport.Progress)) error
}

// csvChooser asks the user for a CSV file.
type csvChooser interface {
	// ChooseCSV returns the path of the file, or "" if the user cancelled.
	ChooseCSV(ctx context.Context) (string, error)
}

func (wailsFiles) ChooseCSV(ctx context.Context) (string, error) {
	// No filter on the name: macOS greys out a file whose type it does not know,
	// which can happen to a .csv too. Another kind of file is refused when it is read.
	return runtime.OpenFileDialog(ctx, runtime.OpenDialogOptions{Title: "Import CSV"})
}

// ImportFile is a file the user chose, without its path. An empty Token means
// that none was chosen.
type ImportFile struct {
	Token string `json:"token"`
	Name  string `json:"name"`
	Size  int64  `json:"size"`
	// Options is how the file seems to be written.
	Options csvimport.Options `json:"options"`
}

// ImportAPI copies a CSV file into a table.
type ImportAPI struct {
	base  func() context.Context
	svc   func() importService
	runs  runTracker
	files csvChooser

	mu sync.Mutex // guards the fields below
	// The file chosen last. The frontend only knows its token, so it cannot make
	// the application read another one.
	token string
	file  csvimport.File
}

// ChooseFile opens a file dialog and returns the file chosen, with a guess of
// how it is to be read. The token of the file before it is forgotten.
func (a *ImportAPI) ChooseFile() (ImportFile, error) {
	path, err := a.files.ChooseCSV(a.base())
	if err != nil {
		return ImportFile{}, fail("ChooseFile", err)
	}
	if path == "" {
		return ImportFile{}, nil
	}
	file, options, err := csvimport.Choose(path)
	if err != nil {
		return ImportFile{}, fail("ChooseFile", err)
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	a.token, a.file = uuid.NewString(), file

	return ImportFile{Token: a.token, Name: file.Name, Size: file.Size, Options: options}, nil
}

func (a *ImportAPI) chosen(token string) (csvimport.File, error) {
	a.mu.Lock()
	defer a.mu.Unlock()

	if token == "" || token != a.token {
		return csvimport.File{}, apperr.New(apperr.CodeNotFound, "Choose the file again.")
	}

	return a.file, nil
}

// Preview returns the first rows of a file as these options read them.
func (a *ImportAPI) Preview(token string, options csvimport.Options) (csvimport.Preview, error) {
	file, err := a.chosen(token)
	if err != nil {
		return csvimport.Preview{}, fail("Preview", err)
	}
	preview, err := csvimport.ReadPreview(file, options)
	if err != nil {
		return csvimport.Preview{}, fail("Preview", err)
	}

	return preview, nil
}

// Table returns the columns of a table that can be imported into, or why it
// cannot be.
func (a *ImportAPI) Table(target csvimport.Target) (csvimport.Table, error) {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	table, err := a.svc().Table(ctx, target)
	if err != nil {
		return csvimport.Table{}, fail("Table", err)
	}

	return table, nil
}

// Start copies a file into a table in the background. jobID and its events are
// as in ExportResult, with a csvimport.Progress. Nothing is written when it ends
// with an error, but for a connection lost at the very end, whose message says
// so. A production connection ends it with CONFIRM_PRODUCTION until
// spec.Confirmed is set.
func (a *ImportAPI) Start(jobID string, token string, spec csvimport.Spec) error {
	file, err := a.chosen(token)
	if err != nil {
		return fail("Start", err)
	}

	svc := a.svc()
	return fail("Start", a.runs.StartAs(a.base(), jobID, importJob(svc, spec, file)))
}

func importJob(svc importService, spec csvimport.Spec, file csvimport.File) jobs.Func {
	return func(ctx context.Context, report func(any)) error {
		e := apperr.From(svc.Import(ctx, spec, file, func(p csvimport.Progress) { report(p) }))
		if e == nil {
			return nil
		}
		// Not its message, which can quote a value of the file.
		slog.Warn("import failed", "code", e.Code)

		return e
	}
}

// Cancel stops the import with the given ID. One that ended already is a
// NOT_FOUND error, which the caller can ignore.
func (a *ImportAPI) Cancel(jobID string) error {
	return fail("Cancel", a.runs.Cancel(jobID))
}
