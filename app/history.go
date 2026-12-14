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
	// historyLimit is how many runs a search returns.
	historyLimit = 50
	// maxHistorySQL: a longer script is not kept. Cutting it could turn it into
	// another statement, a DELETE without its WHERE for one.
	maxHistorySQL = 100 << 10
)

// historyStore is the part of the local storage the history is kept in.
type historyStore interface {
	AddHistory(ctx context.Context, e store.HistoryEntry) error
	SearchHistory(ctx context.Context, connectionID, needle string, limit int) ([]store.HistoryEntry, error)
}

// HistoryAPI finds what was run before.
type HistoryAPI struct {
	base  func() context.Context
	store func() (historyStore, error)
}

// Search lists the runs of a saved connection whose SQL holds needle, the
// newest first.
func (a *HistoryAPI) Search(connUUID, needle string) ([]store.HistoryEntry, error) {
	st, err := a.store()
	if err != nil {
		return nil, fail("Search", err)
	}
	ctx, cancel := withTimeout(a.base(), historyTimeout)
	defer cancel()

	entries, err := st.SearchHistory(ctx, connUUID, needle, historyLimit)
	if err != nil {
		return nil, fail("Search", err)
	}
	return entries, nil
}

// record keeps a run of a script. A run that was refused before it started, and
// one that only begins or ends a transaction, is left out. A failure to keep it
// is logged: the run itself went as it went.
func (a *HistoryAPI) record(connUUID, database, sql string, started time.Time, res *query.Result, runErr error) {
	if len(sql) > maxHistorySQL || query.OnlyTransactionControl(sql) {
		return
	}
	entry := store.HistoryEntry{
		ConnectionID: connUUID,
		Database:     database,
		SQL:          query.MaskSecrets(sql),
		StartedAt:    started.UnixMilli(),
		DurationMs:   time.Since(started).Milliseconds(),
	}
	if runErr != nil {
		var e *apperr.Error
		if errors.As(runErr, &e) {
			switch e.Code {
			case apperr.CodeValidation, apperr.CodeBusy, apperr.CodeNotFound,
				apperr.CodeConfirmRequired, apperr.CodeConfirmProduction:
				return
			}
		}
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
	entry.Error = query.MaskSecrets(entry.Error)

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
