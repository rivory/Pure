package app

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/query"
	"pureSQL/internal/store"
)

const (
	historyTimeout = 5 * time.Second
	// historyLimit is how many runs a search returns at once.
	historyLimit = 50
	// maxHistorySQL: a longer script is not kept. Cutting it could turn it into
	// another statement, a DELETE without its WHERE for one.
	maxHistorySQL = 100 << 10
)

// historyStore is the part of the local storage the history is kept in.
type historyStore interface {
	AddHistory(ctx context.Context, e store.HistoryEntry) error
	SearchHistory(ctx context.Context, connectionID, needle string, before int64, limit int) ([]store.HistoryEntry, error)
}

// HistoryAPI finds what was run before.
type HistoryAPI struct {
	base  func() context.Context
	store func() (historyStore, error)
}

// Search lists the runs of a saved connection whose SQL holds needle, the
// newest first, historyLimit at a time: `before` is the ID of the last one the
// caller has, or 0.
func (a *HistoryAPI) Search(connUUID, needle string, before int64) ([]store.HistoryEntry, error) {
	st, err := a.store()
	if err != nil {
		return nil, fail("Search", err)
	}
	ctx, cancel := withTimeout(a.base(), historyTimeout)
	defer cancel()

	entries, err := st.SearchHistory(ctx, connUUID, needle, before, historyLimit)
	if err != nil {
		return nil, fail("Search", err)
	}
	return entries, nil
}

// record keeps a run of a script. A run that was refused before it started, and
// one that only begins or ends a transaction, is left out. A failure to keep it
// is logged: the run itself went as it went.
func (a *HistoryAPI) record(connUUID, database, sql string, started time.Time, res *query.Result, runErr error) {
	if query.OnlyTransactionControl(sql) || neverStarted(runErr) {
		return
	}
	entry := store.HistoryEntry{ConnectionID: connUUID, Database: database, SQL: sql}
	if runErr != nil {
		entry.Error = apperr.From(runErr).Message
	} else {
		for _, st := range res.Statements {
			if st.Set != nil {
				entry.Rows = int64(st.Set.RowCount)
			} else {
				entry.Rows = st.RowsAffected
			}
			if st.Error != nil && entry.Error == "" {
				entry.Error = st.Error.Message
			}
		}
	}
	a.save(entry, started)
}

// recordChanges keeps the changes applied to rows on screen as one run. sql is
// what they amount to.
func (a *HistoryAPI) recordChanges(connUUID, database, sql string, started time.Time, res *query.ApplyResult, applyErr error) {
	if neverStarted(applyErr) {
		return
	}
	entry := store.HistoryEntry{ConnectionID: connUUID, Database: database, SQL: sql}
	switch {
	case applyErr != nil:
		entry.Error = apperr.From(applyErr).Message
	case res.Failed != nil:
		entry.Error = res.Failed.Message
	default:
		entry.Rows = int64(res.Updated + res.Deleted + res.Inserted)
	}
	a.save(entry, started)
}

// neverStarted says that a run was refused before anything was sent.
func neverStarted(err error) bool {
	var e *apperr.Error
	if !errors.As(err, &e) {
		return false
	}
	switch e.Code {
	case apperr.CodeValidation, apperr.CodeBusy, apperr.CodeNotFound,
		apperr.CodeConfirmRequired, apperr.CodeConfirmProduction:
		return true
	}
	return false
}

func (a *HistoryAPI) save(entry store.HistoryEntry, started time.Time) {
	if len(entry.SQL) > maxHistorySQL {
		return
	}
	entry.SQL = query.MaskSecrets(entry.SQL)
	entry.Error = query.MaskSecrets(entry.Error)
	entry.StartedAt = started.UnixMilli()
	entry.DurationMs = time.Since(started).Milliseconds()

	st, err := a.store()
	if err == nil {
		// Not the run's context: a cancelled run is kept too.
		ctx, cancel := withTimeout(a.base(), historyTimeout)
		defer cancel()
		err = st.AddHistory(ctx, entry)
	}
	if err != nil {
		slog.Warn("could not record history", "err", err)
	}
}
