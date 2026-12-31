package query

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
)

// Plan is what EXPLAIN says about one statement.
type Plan struct {
	// Nodes are the steps, each one before the steps it reads from. There are
	// none for a statement that failed, or that a rule turned into nothing.
	Nodes []PlanNode `json:"nodes"`
	// Analyzed: the statement ran, so the steps have their real rows and times.
	Analyzed    bool    `json:"analyzed"`
	PlanningMs  float64 `json:"planningMs"`
	ExecutionMs float64 `json:"executionMs"`
	// TriggerMs is the part of ExecutionMs spent in triggers, those of foreign
	// keys too.
	TriggerMs float64 `json:"triggerMs"`
	// JSON is the plan as the server sent it.
	JSON  string          `json:"json"`
	Error *StatementError `json:"error,omitempty"`
}

// PlanNode is a step of a plan. Rows, Removed, Loops and the times are 0 when
// the statement did not run.
type PlanNode struct {
	Depth int `json:"depth"`
	// Parent is the index of the step that reads this one, -1 for a root.
	Parent int `json:"parent"`
	// Title is the step as psql writes it: "Seq Scan on orders".
	Title      string  `json:"title"`
	Relation   string  `json:"relation,omitempty"`
	Filter     string  `json:"filter,omitempty"`
	SortKey    string  `json:"sortKey,omitempty"`
	SortMethod string  `json:"sortMethod,omitempty"`
	Cost       float64 `json:"cost"`
	PlanRows   float64 `json:"planRows"`
	// Rows came out of the step and Removed were dropped by its filter, over
	// all its loops.
	Rows    float64 `json:"rows"`
	Removed float64 `json:"removed"`
	// Loops is how many times the step ran; 0 is never.
	Loops float64 `json:"loops"`
	// TotalMs is the time of the step with those under it, SelfMs without.
	TotalMs float64 `json:"totalMs"`
	SelfMs  float64 `json:"selfMs"`
	// Slowest marks the step with the largest SelfMs.
	Slowest bool `json:"slowest"`
}

// rawPlan is an entry of the array EXPLAIN (FORMAT JSON) returns.
type rawPlan struct {
	Plan      *rawNode `json:"Plan"`
	Planning  float64  `json:"Planning Time"`
	Execution float64  `json:"Execution Time"`
	Triggers  []struct {
		Time float64 `json:"Time"`
	} `json:"Triggers"`
}

// rawNode is a step as the server describes it. Actual Rows and Actual Total
// Time are averages of one loop; PostgreSQL 18 gives the rows with decimals.
type rawNode struct {
	Type         string     `json:"Node Type"`
	Relationship string     `json:"Parent Relationship"`
	Subplan      string     `json:"Subplan Name"`
	Strategy     string     `json:"Strategy"`
	PartialMode  string     `json:"Partial Mode"`
	Operation    string     `json:"Operation"`
	Command      string     `json:"Command"`
	Parallel     bool       `json:"Parallel Aware"`
	JoinType     string     `json:"Join Type"`
	Direction    string     `json:"Scan Direction"`
	Provider     string     `json:"Custom Plan Provider"`
	Index        string     `json:"Index Name"`
	Relation     string     `json:"Relation Name"`
	CTE          string     `json:"CTE Name"`
	Function     string     `json:"Function Name"`
	Alias        string     `json:"Alias"`
	Filter       string     `json:"Filter"`
	JoinFilter   string     `json:"Join Filter"`
	OneTime      string     `json:"One-Time Filter"`
	SortKey      []string   `json:"Sort Key"`
	SortMethod   string     `json:"Sort Method"`
	Cost         float64    `json:"Total Cost"`
	PlanRows     float64    `json:"Plan Rows"`
	Rows         float64    `json:"Actual Rows"`
	Loops        float64    `json:"Actual Loops"`
	Time         float64    `json:"Actual Total Time"`
	Removed      float64    `json:"Rows Removed by Filter"`
	JoinRemoved  float64    `json:"Rows Removed by Join Filter"`
	Plans        []*rawNode `json:"Plans"`
}

// parsePlan reads the output of EXPLAIN (FORMAT JSON). A rule can make several
// plans of one statement, which become several roots, and entries that are not a
// plan ("Notify"), which are left out.
func parsePlan(data []byte) (*Plan, error) {
	var entries []json.RawMessage
	if err := json.Unmarshal(data, &entries); err != nil {
		return nil, fmt.Errorf("read the plan: %w", err)
	}
	p := &Plan{Nodes: []PlanNode{}, JSON: string(data)}
	w := planWalk{plan: p}
	for _, entry := range entries {
		if len(entry) == 0 || entry[0] != '{' {
			continue
		}
		var raw rawPlan
		if err := json.Unmarshal(entry, &raw); err != nil {
			return nil, fmt.Errorf("read the plan: %w", err)
		}
		p.PlanningMs += raw.Planning
		p.ExecutionMs += raw.Execution
		for _, t := range raw.Triggers {
			p.TriggerMs += t.Time
		}
		if raw.Plan != nil {
			w.add(raw.Plan, -1, 0, 1)
		}
	}
	w.setSelf()
	return p, nil
}

// planWalk flattens the trees into plan.Nodes; raw holds the node of each.
type planWalk struct {
	plan *Plan
	raw  []*rawNode
}

// add appends a step and those under it. processes is how many ran the step side
// by side: the server adds up their loops, and so their time, but the clock on
// the wall saw them at once.
func (w *planWalk) add(n *rawNode, parent, depth int, processes float64) {
	at := len(w.raw)
	w.raw = append(w.raw, n)
	w.plan.Nodes = append(w.plan.Nodes, PlanNode{
		Depth:      depth,
		Parent:     parent,
		Title:      n.title(),
		Relation:   n.Relation,
		Filter:     first(n.Filter, n.JoinFilter, n.OneTime),
		SortKey:    strings.Join(n.SortKey, ", "),
		SortMethod: n.SortMethod,
		Cost:       n.Cost,
		PlanRows:   n.PlanRows,
		Rows:       math.Round(n.Rows * n.Loops),
		Removed:    math.Round((n.Removed + n.JoinRemoved) * n.Loops),
		Loops:      n.Loops,
		TotalMs:    n.Time * n.Loops / processes,
	})
	for _, child := range n.Plans {
		if child == nil {
			continue
		}
		under := processes
		// The step under a Gather runs once in each process that took part, the
		// main one too unless it was busy or told not to. So its loops count
		// them, which Workers Launched does not.
		if strings.HasPrefix(n.Type, "Gather") && child.Relationship == "Outer" && n.Loops > 0 && child.Loops > 0 {
			under = processes * child.Loops / n.Loops
		}
		w.add(child, at, depth+1, under)
	}
}

// setSelf takes from each step the time of those under it, and marks the slowest.
func (w *planWalk) setSelf() {
	nodes := w.plan.Nodes
	for i := range nodes {
		nodes[i].SelfMs += nodes[i].TotalMs
		if p := nodes[i].Parent; p >= 0 && w.raw[i].Relationship != "InitPlan" {
			nodes[p].SelfMs -= nodes[i].TotalMs
		}
	}
	// An InitPlan (a WITH query, a subquery that runs once) hangs under a step,
	// but it runs inside the one that first needs its result.
	for i := range nodes {
		if w.raw[i].Relationship == "InitPlan" {
			if user := w.userOf(i); user >= 0 {
				nodes[user].SelfMs -= nodes[i].TotalMs
			}
		}
	}

	slowest := -1
	for i := range nodes {
		nodes[i].TotalMs = micros(nodes[i].TotalMs)
		nodes[i].SelfMs = micros(max(nodes[i].SelfMs, 0))
		if nodes[i].SelfMs > 0 && (slowest < 0 || nodes[i].SelfMs > nodes[slowest].SelfMs) {
			slowest = i
		}
	}
	if slowest >= 0 {
		nodes[slowest].Slowest = true
	}
}

// userOf finds the step whose time includes that of the InitPlan at i, or -1. A
// WITH query runs inside the scans of it, nearly always the longest one. For the
// others the plan does not say, so it is the first step long enough to hold it.
func (w *planWalk) userOf(i int) int {
	nodes := w.plan.Nodes
	if name, ok := strings.CutPrefix(w.raw[i].Subplan, "CTE "); ok {
		user := -1
		for j := range nodes {
			if w.raw[j].Type == "CTE Scan" && w.raw[j].CTE == name && (user < 0 || nodes[j].SelfMs > nodes[user].SelfMs) {
				user = j
			}
		}
		return user
	}
	parent := nodes[i].Parent
	for j := parent; j < len(nodes) && (j == parent || nodes[j].Depth > nodes[parent].Depth); j++ {
		if j != parent && w.raw[j].Relationship == "InitPlan" {
			for depth := nodes[j].Depth; j+1 < len(nodes) && nodes[j+1].Depth > depth; {
				j++
			}
			continue
		}
		if nodes[j].SelfMs >= nodes[i].TotalMs {
			return j
		}
	}
	return parent
}

func micros(ms float64) float64 { return math.Round(ms*1000) / 1000 }

func first(texts ...string) string {
	for _, t := range texts {
		if t != "" {
			return t
		}
	}
	return ""
}

// title names the step as the text format of EXPLAIN does.
func (n *rawNode) title() string {
	name := n.Type
	switch n.Type {
	case "Aggregate":
		name = map[string]string{"Sorted": "GroupAggregate", "Hashed": "HashAggregate", "Mixed": "MixedAggregate"}[n.Strategy]
		if name == "" {
			name = "Aggregate"
		}
		if n.PartialMode != "" && n.PartialMode != "Simple" {
			name = n.PartialMode + " " + name
		}
	case "SetOp":
		if n.Strategy == "Hashed" {
			name = "HashSetOp"
		}
		if n.Command != "" {
			name += " " + n.Command
		}
	case "ModifyTable", "Foreign Scan":
		if n.Operation != "" && n.Operation != "Select" {
			name = n.Operation
			if n.Type == "Foreign Scan" {
				name = "Foreign " + name
			}
		}
	case "Custom Scan":
		if n.Provider != "" {
			name = "Custom Scan (" + n.Provider + ")"
		}
	}
	if n.JoinType != "" && n.JoinType != "Inner" {
		if base, ok := strings.CutSuffix(name, " Join"); ok {
			name = base + " " + n.JoinType + " Join"
		} else {
			name += " " + n.JoinType + " Join"
		}
	}
	if n.Parallel {
		name = "Parallel " + name
	}
	if n.Direction == "Backward" {
		name += " Backward"
	}
	if n.Index != "" {
		if n.Type == "Bitmap Index Scan" {
			name += " on " + n.Index
		} else {
			name += " using " + n.Index
		}
	}
	if on := first(n.Relation, n.CTE, n.Function, n.Alias); on != "" {
		name += " on " + on
		if n.Alias != "" && n.Alias != on {
			name += " " + n.Alias
		}
	}
	if n.Subplan != "" {
		name = n.Subplan + ": " + name
	}
	return name
}
