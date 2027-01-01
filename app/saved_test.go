package app

import (
	"context"
	"errors"
	"strings"
	"testing"

	"pureSQL/internal/apperr"
	"pureSQL/internal/store"
)

// fakeSaved answers every call with err.
type fakeSaved struct {
	savedStore
	err     error
	renamed string
}

func (f *fakeSaved) RenameSaved(_ context.Context, _ int64, name string) error {
	f.renamed = name
	return f.err
}

func (f *fakeSaved) RestoreSaved(_ context.Context, d store.DeletedQuery) (store.SavedQuery, error) {
	return d.Query, f.err
}

func TestSavedSaysWhy(t *testing.T) {
	st := &fakeSaved{}
	a := &SavedAPI{base: context.Background, store: func() (savedStore, error) { return st, nil }}
	rename := func() error { return a.Rename(1, "  Late orders ") }
	restore := func() error { _, err := a.Restore(store.DeletedQuery{}); return err }

	if err := rename(); err != nil || st.renamed != "Late orders" {
		t.Errorf("rename: %q, %v", st.renamed, err)
	}
	if err := a.Rename(1, "  "); err == nil || !strings.Contains(err.Error(), "needs a name") {
		t.Errorf("no name: %v", err)
	}

	for _, tc := range []struct {
		call       func() error
		err        error
		code, text string
	}{
		{rename, store.ErrNameTaken, apperr.CodeValidation, "already called that"},
		{rename, store.ErrNoSavedQuery, apperr.CodeNotFound, "not there any more"},
		{restore, store.ErrNameTaken, apperr.CodeValidation, "has that name now"},
		{restore, store.ErrNoConnection, apperr.CodeNotFound, "connection was deleted"},
		{restore, errors.New("disk"), apperr.CodeInternal, "disk"},
	} {
		st.err = tc.err
		var got *apperr.Error
		if err := tc.call(); !errors.As(err, &got) || got.Code != tc.code || !strings.Contains(got.Message, tc.text) {
			t.Errorf("%v: %v", tc.err, err)
		}
	}
}
