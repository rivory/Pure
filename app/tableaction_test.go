package app

import (
	"context"
	"testing"

	"pureSQL/internal/apperr"
	"pureSQL/internal/jobs"
	"pureSQL/internal/schema"
	"pureSQL/internal/tableaction"
)

type fakeActions struct {
	res *tableaction.Result
	err error
}

func (f *fakeActions) Run(context.Context, tableaction.Spec) (*tableaction.Result, error) {
	return f.res, f.err
}

func TestTableActionsAreInTheHistory(t *testing.T) {
	const runID = "6f1c1c28-4a52-4f0b-9d2e-2d9f5a3b7c11"
	kept := &fakeHistory{}
	svc := &fakeActions{}
	registry := jobs.New(nil)
	api := &TableActionsAPI{base: base, svc: func() actionService { return svc }, runs: registry,
		history: &HistoryAPI{base: base, store: func() (historyStore, error) { return kept, nil }}}
	spec := tableaction.Spec{ConnectionUUID: "c", Action: tableaction.Drop, Kind: schema.KindTable, Schema: "public", Name: "t"}

	sql, err := api.SQL(spec)
	if err != nil || sql != `DROP TABLE "public"."t";` {
		t.Errorf("SQL = %q, %v", sql, err)
	}
	sent := func() *tableaction.Result { return &tableaction.Result{SQL: sql, Database: "shop"} }

	svc.res = sent()
	svc.res.Done = true
	if res, err := api.Run(runID, spec); err != nil || !res.Done {
		t.Errorf("Run = %+v, %v", res, err)
	}
	svc.res = sent()
	svc.res.Dependents, svc.res.Message = []string{"view v depends on table t"}, "others depend on it."
	if _, err := api.Run(runID, spec); err != nil {
		t.Errorf("Run = %v", err)
	}
	svc.res, svc.err = sent(), apperr.New(apperr.CodeBusy, "locked")
	if _, err := api.Run(runID, spec); codeOf(t, err) != apperr.CodeBusy {
		t.Errorf("Run = %v", err)
	}
	// Refused before anything was sent.
	svc.res, svc.err = nil, apperr.New(apperr.CodeConfirmProduction, "production")
	if _, err := api.Run(runID, spec); codeOf(t, err) != apperr.CodeConfirmProduction {
		t.Errorf("Run = %v", err)
	}

	var errs []string
	for _, e := range kept.entries {
		if e.SQL != sql || e.ConnectionID != "c" || e.Database != "shop" {
			t.Errorf("entry = %+v", e)
		}
		errs = append(errs, e.Error)
	}
	if len(errs) != 3 || errs[0] != "" || errs[1] != "others depend on it." || errs[2] != "locked" {
		t.Errorf("errors = %q", errs)
	}
	if registry.Len() != 0 {
		t.Error("an action stayed registered")
	}
	if _, err := api.Run("not-a-uuid", spec); codeOf(t, err) != apperr.CodeValidation {
		t.Errorf("Run with a bad id = %v", err)
	}
}
