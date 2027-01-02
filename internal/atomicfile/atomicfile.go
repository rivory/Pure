// Package atomicfile writes a file that is either complete or not there. The
// exports and the dumps use it.
package atomicfile

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"pureSQL/internal/apperr"

	"github.com/google/uuid"
)

// Replace gives write a new file next to path, and moves it to path once it is
// complete. If anything fails it is deleted, and a file already at path stays as
// it was. The file gets the permissions private, or those of the file it
// replaces (the usual ones for a new file) when private is 0.
func Replace(path string, private fs.FileMode, write func(*os.File) error) (err error) {
	// Through a link, so that what it points to is replaced and not the link.
	if target, err := filepath.EvalSymlinks(path); err == nil {
		path = target
	}
	existing, statErr := os.Stat(path)
	if statErr == nil && !existing.Mode().IsRegular() {
		return apperr.New(apperr.CodeValidation, "That is not a file that can be replaced.")
	}

	mode := fs.FileMode(0o666)
	switch {
	case private != 0:
		mode = private
	case statErr == nil:
		mode = existing.Mode().Perm()
	}
	partial := partialName(path)
	f, err := os.OpenFile(partial, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return Error(err)
	}
	defer func() {
		if err != nil {
			_ = f.Close()
			_ = os.Remove(partial)
		}
	}()
	if statErr == nil || private != 0 {
		// What the umask took away. Not every disk has permissions.
		_ = f.Chmod(mode)
	}

	if err := write(f); err != nil {
		return err
	}
	if err := f.Sync(); err != nil {
		return Error(err)
	}
	if err := f.Close(); err != nil {
		return Error(err)
	}
	return Error(os.Rename(partial, path))
}

// partialName is a hidden name in the same folder, so that the move at the end
// stays on one disk.
func partialName(path string) string {
	name := filepath.Base(path)
	// A file name has 255 bytes at most, and the rest of this one takes 46.
	if len(name) > 200 {
		name = strings.ToValidUTF8(name[:200], "")
	}
	return filepath.Join(filepath.Dir(path), "."+name+"."+uuid.NewString()+".partial")
}

// Error says why a file failed, without the name of the partial file, which
// means nothing to the user. It returns nil for a nil err.
func Error(err error) error {
	if err == nil {
		return nil
	}
	reason := err
	var path *fs.PathError
	var link *os.LinkError
	switch {
	case errors.As(err, &path):
		reason = path.Err
	case errors.As(err, &link):
		reason = link.Err
	}
	return apperr.New(apperr.CodeInternal, "The file could not be written: "+reason.Error()+".")
}
