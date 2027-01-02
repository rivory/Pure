package app

import (
	"context"
	"errors"
	"strings"

	"pureSQL/internal/apperr"
	"pureSQL/internal/store"
)

// savedLimit is how many saved queries are listed: all of them, in practice.
const savedLimit = 1000

// savedStore is the part of the local storage saved queries are kept in.
type savedStore interface {
	SaveQuery(ctx context.Context, q store.SavedQuery) (store.SavedQuery, error)
	SearchSaved(ctx context.Context, connectionID, needle string, limit int) ([]store.SavedQuery, error)
	RenameSaved(ctx context.Context, id int64, name string) error
	DeleteSaved(ctx context.Context, id int64) (store.DeletedQuery, error)
	RestoreSaved(ctx context.Context, d store.DeletedQuery) (store.SavedQuery, error)
}

// SavedAPI keeps queries under a name.
type SavedAPI struct {
	base  func() context.Context
	store func() (savedStore, error)
}

// Save adds a saved query (ID 0) or replaces the SQL of one.
func (a *SavedAPI) Save(q store.SavedQuery) (store.SavedQuery, error) {
	q.Name = strings.TrimSpace(q.Name)
	if q.Name == "" || q.ConnectionID == "" || strings.TrimSpace(q.SQL) == "" {
		return q, fail("Save", apperr.New(apperr.CodeValidation, "A saved query needs a name, a connection and some SQL."))
	}
	st, err := a.store()
	if err != nil {
		return q, fail("Save", err)
	}
	ctx, cancel := withTimeout(a.base(), historyTimeout)
	defer cancel()

	saved, err := st.SaveQuery(ctx, q)
	switch {
	case errors.Is(err, store.ErrNameTaken):
		err = apperr.New(apperr.CodeValidation, "A saved query is already called that.")
	case errors.Is(err, store.ErrNoSavedQuery):
		err = apperr.New(apperr.CodeNotFound, "That saved query is not there any more.")
	}
	if err != nil {
		return q, fail("Save", err)
	}
	return saved, nil
}

// Search lists the saved queries of a connection whose name or SQL holds needle.
func (a *SavedAPI) Search(connUUID, needle string) ([]store.SavedQuery, error) {
	st, err := a.store()
	if err != nil {
		return nil, fail("Search", err)
	}
	ctx, cancel := withTimeout(a.base(), historyTimeout)
	defer cancel()

	out, err := st.SearchSaved(ctx, connUUID, needle, savedLimit)
	if err != nil {
		return nil, fail("Search", err)
	}
	return out, nil
}

// Rename gives a saved query another name.
func (a *SavedAPI) Rename(id int64, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return fail("Rename", apperr.New(apperr.CodeValidation, "A saved query needs a name."))
	}
	st, err := a.store()
	if err != nil {
		return fail("Rename", err)
	}
	ctx, cancel := withTimeout(a.base(), historyTimeout)
	defer cancel()

	err = st.RenameSaved(ctx, id, name)
	switch {
	case errors.Is(err, store.ErrNameTaken):
		err = apperr.New(apperr.CodeValidation, "A saved query is already called that.")
	case errors.Is(err, store.ErrNoSavedQuery):
		err = apperr.New(apperr.CodeNotFound, "That saved query is not there any more.")
	}
	if err != nil {
		return fail("Rename", err)
	}
	return nil
}

// Delete removes a saved query. What it returns can be given to Restore.
func (a *SavedAPI) Delete(id int64) (store.DeletedQuery, error) {
	st, err := a.store()
	if err != nil {
		return store.DeletedQuery{}, fail("Delete", err)
	}
	ctx, cancel := withTimeout(a.base(), historyTimeout)
	defer cancel()

	deleted, err := st.DeleteSaved(ctx, id)
	if err != nil {
		return store.DeletedQuery{}, fail("Delete", err)
	}
	return deleted, nil
}

// Restore undoes a Delete. The query keeps its ID unless another has it by now.
func (a *SavedAPI) Restore(d store.DeletedQuery) (store.SavedQuery, error) {
	st, err := a.store()
	if err != nil {
		return d.Query, fail("Restore", err)
	}
	ctx, cancel := withTimeout(a.base(), historyTimeout)
	defer cancel()

	q, err := st.RestoreSaved(ctx, d)
	switch {
	case errors.Is(err, store.ErrNameTaken):
		err = apperr.New(apperr.CodeValidation, "Another saved query has that name now. Rename it, then try again.")
	case errors.Is(err, store.ErrNoConnection):
		err = apperr.New(apperr.CodeNotFound, "Its connection was deleted.")
	}
	if err != nil {
		return d.Query, fail("Restore", err)
	}
	return q, nil
}
