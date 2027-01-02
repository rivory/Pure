package app

import (
	"context"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/store"
	"pureSQL/internal/tableaction"
)

// actionService is what TableActionsAPI needs of internal/tableaction.
type actionService interface {
	Run(ctx context.Context, spec tableaction.Spec) (*tableaction.Result, error)
}

// TableActionsAPI renames, empties, drops and refreshes a table or view.
type TableActionsAPI struct {
	base func() context.Context
	svc  func() actionService
	runs runTracker
	// history keeps what was run; nil keeps nothing.
	history *HistoryAPI
}

// SQL returns the statement Run would send, for the user to read before. An
// action that cannot be done, or a new name that cannot be given, is a
// VALIDATION error.
func (a *TableActionsAPI) SQL(spec tableaction.Spec) (string, error) {
	sql, err := spec.SQL()
	if err != nil {
		// Not logged: it is asked for each letter of a new name.
		return "", apperr.From(err)
	}

	return sql, nil
}

// Run does an action, or nothing of it. runID is as in QueryAPI.Run. When other
// objects depend on the table, the result says which, and nothing was changed. An
// error means the same, unless its message says otherwise. A production connection
// answers CONFIRM_PRODUCTION until spec.Confirmed is set.
func (a *TableActionsAPI) Run(runID string, spec tableaction.Spec) (*tableaction.Result, error) {
	ctx, release, err := a.runs.Track(a.base(), runID)
	if err != nil {
		return nil, fail("TableActions.Run", err)
	}
	defer release()

	started := time.Now()
	res, err := a.svc().Run(ctx, spec)
	if a.history != nil && res != nil {
		entry := store.HistoryEntry{ConnectionID: spec.ConnectionUUID, Database: res.Database, SQL: res.SQL, Error: res.Message}
		if err != nil {
			entry.Error = apperr.From(err).Message
		}
		a.history.save(entry, started)
	}
	if err != nil {
		return nil, fail("TableActions.Run", err)
	}

	return res, nil
}

// Cancel stops the action with the given ID. One that ended already is a
// NOT_FOUND error, which the caller can ignore.
func (a *TableActionsAPI) Cancel(runID string) error {
	return fail("TableActions.Cancel", a.runs.Cancel(runID))
}
