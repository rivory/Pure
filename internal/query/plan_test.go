package query

import "testing"

func parse(t *testing.T, json string) *Plan {
	t.Helper()
	p, err := parsePlan([]byte(json))
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func slowest(p *Plan) string {
	for _, n := range p.Nodes {
		if n.Slowest {
			return n.Title
		}
	}
	return ""
}

// PostgreSQL 17: three processes under the Gather Merge, times of one of them.
const parallelPlan = `[{"Plan": {"Node Type": "Aggregate", "Strategy": "Sorted", "Partial Mode": "Finalize",
 "Total Cost": 15217.78, "Plan Rows": 100, "Actual Total Time": 2402.160, "Actual Rows": 100, "Actual Loops": 1,
 "Plans": [{"Node Type": "Gather Merge", "Parent Relationship": "Outer", "Total Cost": 15215.78, "Plan Rows": 200,
  "Actual Total Time": 2395.941, "Actual Rows": 300, "Actual Loops": 1, "Workers Planned": 2, "Workers Launched": 2,
  "Plans": [{"Node Type": "Sort", "Parent Relationship": "Outer", "Total Cost": 14185.42, "Plan Rows": 1250,
   "Actual Total Time": 1358.573, "Actual Rows": 28571, "Actual Loops": 3, "Sort Key": ["grp", "id DESC"],
   "Sort Method": "quicksort", "Workers": [{"Worker Number": 0, "Sort Method": "quicksort"}],
   "Plans": [{"Node Type": "Seq Scan", "Parent Relationship": "Outer", "Parallel Aware": true, "Relation Name": "big",
    "Alias": "big", "Total Cost": 14118.00, "Plan Rows": 1250, "Actual Total Time": 545.944, "Actual Rows": 28571,
    "Actual Loops": 3, "Filter": "((id % 7) = 0)", "Rows Removed by Filter": 171429,
    "Plans": [{"Node Type": "Index Scan", "Parent Relationship": "SubPlan", "Relation Name": "a", "Alias": "b",
     "Index Name": "a_pkey", "Actual Total Time": 0.018, "Actual Rows": 1, "Actual Loops": 6000}]}]}]}]},
 "Planning Time": 0.294, "Triggers": [], "Execution Time": 2403.830}]`

func TestAParallelPlanCountsTheTimeOfOneProcess(t *testing.T) {
	p := parse(t, parallelPlan)

	want := []struct {
		title       string
		depth       int
		rows        float64
		total, self float64
	}{
		{"Finalize GroupAggregate", 0, 100, 2402.16, 6.219},
		{"Gather Merge", 1, 300, 2395.941, 1037.368},
		{"Sort", 2, 85713, 1358.573, 812.629},
		{"Parallel Seq Scan on big", 3, 85713, 545.944, 509.944},
		// 0.018 ms, 6000 times, shared by 3 processes.
		{"Index Scan using a_pkey on a b", 4, 6000, 36, 36},
	}
	if len(p.Nodes) != len(want) {
		t.Fatalf("nodes = %d, want %d", len(p.Nodes), len(want))
	}
	for i, w := range want {
		n := p.Nodes[i]
		if n.Title != w.title || n.Depth != w.depth || n.Parent != i-1 || n.Rows != w.rows || n.TotalMs != w.total || n.SelfMs != w.self {
			t.Errorf("node %d = %+v, want %+v", i, n, w)
		}
	}
	scan := p.Nodes[3]
	if scan.Removed != 514287 || scan.Filter != "((id % 7) = 0)" || scan.Relation != "big" {
		t.Errorf("scan = %+v", scan)
	}
	if s := p.Nodes[2]; s.SortKey != "grp, id DESC" || s.SortMethod != "quicksort" {
		t.Errorf("sort = %+v", s)
	}
	if p.PlanningMs != 0.294 || p.ExecutionMs != 2403.83 || slowest(p) != "Gather Merge" {
		t.Errorf("planning %v, execution %v, slowest %q", p.PlanningMs, p.ExecutionMs, slowest(p))
	}
}

func TestTheMainProcessMayNotTakePart(t *testing.T) {
	// parallel_leader_participation = off: two workers, two loops.
	p := parse(t, `[{"Plan": {"Node Type": "Gather", "Actual Total Time": 100, "Actual Rows": 2, "Actual Loops": 1, "Workers Launched": 2,
	 "Plans": [{"Node Type": "Seq Scan", "Parent Relationship": "Outer", "Actual Total Time": 90, "Actual Rows": 1, "Actual Loops": 2}]}}]`)
	if n := p.Nodes[1]; n.TotalMs != 90 || n.Rows != 2 {
		t.Errorf("scan = %+v, want 90 ms and 2 rows", n)
	}
	// A single copy runs in one worker only; a Gather under a join runs again.
	p = parse(t, `[{"Plan": {"Node Type": "Gather", "Single Copy": true, "Actual Total Time": 10, "Actual Rows": 1, "Actual Loops": 4, "Workers Launched": 1,
	 "Plans": [{"Node Type": "Result", "Parent Relationship": "Outer", "Actual Total Time": 5, "Actual Rows": 1, "Actual Loops": 4}]}}]`)
	if n := p.Nodes[1]; n.TotalMs != 20 {
		t.Errorf("result = %+v, want 20 ms", n)
	}
}

func TestAStepThatNeverRan(t *testing.T) {
	p := parse(t, `[{"Plan": {"Node Type": "Gather", "Actual Total Time": 0, "Actual Rows": 0, "Actual Loops": 0,
	 "Plans": [{"Node Type": "Seq Scan", "Parent Relationship": "Outer", "Relation Name": "t", "Alias": "t",
	 "Actual Total Time": 0.000, "Actual Rows": 0, "Actual Loops": 0}]}, "Execution Time": 0.1}]`)
	if n := p.Nodes[1]; n.Loops != 0 || n.TotalMs != 0 || n.Rows != 0 || slowest(p) != "" {
		t.Errorf("node = %+v, slowest %q", n, slowest(p))
	}
}

func TestRowsWithDecimals(t *testing.T) {
	// PostgreSQL 18.
	p := parse(t, `[{"Plan": {"Node Type": "Seq Scan", "Disabled": false, "Relation Name": "t", "Alias": "t",
	 "Actual Total Time": 1.5, "Actual Rows": 28571.33, "Actual Loops": 3, "Rows Removed by Filter": 0.67}}]`)
	if n := p.Nodes[0]; n.Rows != 85714 || n.Removed != 2 || n.TotalMs != 4.5 {
		t.Errorf("node = %+v", n)
	}
}

func TestAWithQueryIsTimedInTheScanOfIt(t *testing.T) {
	p := parse(t, `[{"Plan": {"Node Type": "Limit", "Actual Total Time": 103, "Actual Loops": 1, "Plans": [
	 {"Node Type": "Aggregate", "Strategy": "Hashed", "Partial Mode": "Simple", "Parent Relationship": "InitPlan", "Subplan Name": "CTE c",
	  "Actual Total Time": 100, "Actual Loops": 1},
	 {"Node Type": "Nested Loop", "Join Type": "Left", "Parent Relationship": "Outer", "Actual Total Time": 103, "Actual Loops": 1, "Plans": [
	  {"Node Type": "CTE Scan", "Parent Relationship": "Outer", "CTE Name": "c", "Alias": "a", "Actual Total Time": 101, "Actual Loops": 1},
	  {"Node Type": "CTE Scan", "Parent Relationship": "Inner", "CTE Name": "c", "Alias": "c", "Actual Total Time": 1, "Actual Loops": 1}]}]}}]`)
	want := map[string]float64{"Limit": 0, "CTE c: HashAggregate": 100, "Nested Loop Left Join": 1, "CTE Scan on c a": 1, "CTE Scan on c": 1}
	for _, n := range p.Nodes {
		if self, ok := want[n.Title]; !ok || n.SelfMs != self {
			t.Errorf("%s: self = %v, want %v", n.Title, n.SelfMs, self)
		}
	}
	if slowest(p) != "CTE c: HashAggregate" {
		t.Errorf("slowest = %q", slowest(p))
	}
}

func TestASubqueryThatRunsOnceIsTimedInItsUser(t *testing.T) {
	// The InitPlan hangs under the aggregate, and the Gather waited for it.
	p := parse(t, `[{"Plan": {"Node Type": "Aggregate", "Strategy": "Plain", "Actual Total Time": 8778, "Actual Loops": 1, "Plans": [
	 {"Node Type": "Result", "Parent Relationship": "InitPlan", "Subplan Name": "InitPlan 1", "Actual Total Time": 5842, "Actual Loops": 1},
	 {"Node Type": "Gather", "Parent Relationship": "Outer", "Actual Total Time": 8770, "Actual Loops": 1, "Plans": [
	  {"Node Type": "Seq Scan", "Parent Relationship": "Outer", "Actual Total Time": 2926, "Actual Loops": 3}]}]}}]`)
	for i, self := range []float64{8, 5842, 2, 2926} {
		if n := p.Nodes[i]; n.SelfMs != self {
			t.Errorf("%s: self = %v, want %v", n.Title, n.SelfMs, self)
		}
	}
}

func TestSeveralPlansAndEntriesThatAreNone(t *testing.T) {
	p := parse(t, `["Notify", {"Plan": {"Node Type": "ModifyTable", "Operation": "Insert", "Relation Name": "t", "Alias": "t",
	  "Plans": [{"Node Type": "Result", "Parent Relationship": "Outer"}]}, "Planning Time": 1, "Execution Time": 10,
	  "Triggers": [{"Trigger Name": "x", "Time": 2.5}, {"Trigger Name": "y", "Time": 1.5}]},
	 {"Plan": {"Node Type": "Result", "One-Time Filter": "false"}, "Planning Time": 2, "Execution Time": 20}]`)
	if len(p.Nodes) != 3 || p.Nodes[0].Title != "Insert on t" || p.Nodes[2].Parent != -1 || p.Nodes[2].Depth != 0 || p.Nodes[2].Filter != "false" {
		t.Errorf("nodes = %+v", p.Nodes)
	}
	if p.PlanningMs != 3 || p.ExecutionMs != 30 || p.TriggerMs != 4 {
		t.Errorf("times = %v, %v, %v", p.PlanningMs, p.ExecutionMs, p.TriggerMs)
	}

	if p := parse(t, "[\n]"); p.Nodes == nil || len(p.Nodes) != 0 {
		t.Errorf("no plan = %#v, want an empty list", p.Nodes)
	}
	if _, err := parsePlan([]byte("Seq Scan on t")); err == nil {
		t.Error("text was read as a plan")
	}
}

func TestTitles(t *testing.T) {
	for want, n := range map[string]rawNode{
		"Hash Right Anti Join":                  {Type: "Hash Join", JoinType: "Right Anti"},
		"Merge Join":                            {Type: "Merge Join", JoinType: "Inner"},
		"Index Only Scan Backward using i on t": {Type: "Index Only Scan", Direction: "Backward", Index: "i", Relation: "t", Alias: "t"},
		"Bitmap Index Scan on i":                {Type: "Bitmap Index Scan", Index: "i"},
		"HashSetOp Except":                      {Type: "SetOp", Strategy: "Hashed", Command: "Except"},
		"Foreign Delete on t":                   {Type: "Foreign Scan", Operation: "Delete", Relation: "t", Alias: "t"},
		"Function Scan on generate_series g":    {Type: "Function Scan", Function: "generate_series", Alias: "g"},
		"SubPlan 1: Aggregate":                  {Type: "Aggregate", Strategy: "Plain", Subplan: "SubPlan 1"},
	} {
		if got := n.title(); got != want {
			t.Errorf("title = %q, want %q", got, want)
		}
	}
}

func FuzzPlan(f *testing.F) {
	f.Add(parallelPlan)
	f.Add(`[{"Plan": {"Node Type": "x", "Plans": [null, {"Parent Relationship": "InitPlan"}]}}]`)
	f.Fuzz(func(t *testing.T, s string) {
		_, _ = parsePlan([]byte(s))
	})
}
