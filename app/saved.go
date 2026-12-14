package app

import (
	"context"
	"errors"
	"strings"

	"pureSQL/internal/apperr"
	"pureSQL/internal/store"
)

// savedStore is the part of the local storage saved queries are kept in.
type savedStore interface {
	SaveQuery(ctx context.Context, q store.SavedQuery) (store.SavedQuery, error)
	SearchSaved(ctx context.Context, connectionID, needle string, limit int) ([]store.SavedQuery, error)
	DeleteSaved(ctx context.Context, id int64) error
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

	out, err := st.SearchSaved(ctx, connUUID, needle, historyLimit)
	if err != nil {
		return nil, fail("Search", err)
	}
	return out, nil
}

// Delete removes a saved query.
func (a *SavedAPI) Delete(id int64) error {
	st, err := a.store()
	if err != nil {
		return fail("Delete", err)
	}
	ctx, cancel := withTimeout(a.base(), historyTimeout)
	defer cancel()

	if err := st.DeleteSaved(ctx, id); err != nil {
		return fail("Delete", err)
	}
	return nil
}
