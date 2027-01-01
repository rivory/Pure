package app

import (
	"context"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/jobs"
	"pureSQL/internal/query"
	"pureSQL/internal/store"
)

type fakeHistory struct{ entries []store.HistoryEntry }

func (f *fakeHistory) AddHistory(_ context.Context, e store.HistoryEntry) error {
	f.entries = append(f.entries, e)
	return nil
}

func (f *fakeHistory) SearchHistory(context.Context, string, string, int) ([]store.HistoryEntry, error) {
	return f.entries, nil
}

func TestAppliedChangesAreOneHistoryEntry(t *testing.T) {
	kept := &fakeHistory{}
	api := &HistoryAPI{base: base, store: func() (historyStore, error) { return kept, nil }}
	const sql = "UPDATE t\nSET password = 'hunter2'\nWHERE id = 1;"

	api.recordChanges("c", "d", sql, time.Now(), &query.ApplyResult{Applied: true, Updated: 2, Deleted: 1, Inserted: 4}, nil)
	api.recordChanges("c", "d", sql, time.Now(), &query.ApplyResult{Failed: &query.ApplyFailed{Message: "no"}}, nil)
	api.recordChanges("c", "d", sql, time.Now(), nil, apperr.New(apperr.CodeConnRefused, "lost"))
	for _, code := range []string{apperr.CodeConfirmProduction, apperr.CodeValidation, apperr.CodeBusy, apperr.CodeNotFound} {
		api.recordChanges("c", "d", sql, time.Now(), nil, apperr.New(code, "not started"))
	}

	if len(kept.entries) != 3 {
		t.Fatalf("%d entries, want 3", len(kept.entries))
	}
	if e := kept.entries[0]; e.Rows != 7 || e.Error != "" || e.SQL != "UPDATE t\nSET password = '***'\nWHERE id = 1;" {
		t.Errorf("applied = %+v", e)
	}
	if kept.entries[1].Error != "no" || kept.entries[2].Error != "lost" {
		t.Errorf("failures = %+v", kept.entries[1:])
	}
}

func TestChangesNeedAnOpenSession(t *testing.T) {
	registry := jobs.New(nil)
	q := &QueryAPI{base: base, svc: func() queryService { return fakeQuery{} }, runs: registry}

	if _, err := q.Preview("s", query.ChangeSet{}); codeOf(t, err) != apperr.CodeNotFound {
		t.Errorf("Preview = %v", err)
	}
	if _, err := q.CellText("s", "r", 0, 0); codeOf(t, err) != apperr.CodeNotFound {
		t.Errorf("CellText = %v", err)
	}
	if _, err := q.RowValues("s", "r", 0); codeOf(t, err) != apperr.CodeNotFound {
		t.Errorf("RowValues = %v", err)
	}
	if _, err := q.Apply("s", "not-a-uuid", query.ChangeSet{}, false); codeOf(t, err) != apperr.CodeValidation {
		t.Errorf("Apply with a bad run id = %v", err)
	}
	if _, err := q.Apply("s", "6f1c1c28-4a52-4f0b-9d2e-2d9f5a3b7c11", query.ChangeSet{}, false); codeOf(t, err) != apperr.CodeNotFound {
		t.Errorf("Apply = %v", err)
	}
	if registry.Len() != 0 {
		t.Error("a refused apply stayed registered")
	}
}
