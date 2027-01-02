package jobs

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"pureSQL/internal/apperr"

	"github.com/google/uuid"
)

// Start is StartAs with a new ID, which it returns.
func (r *Registry) Start(parent context.Context, fn Func) string {
	id := uuid.NewString()
	// A new UUID is valid and not in use.
	_ = r.StartAs(parent, id, fn)
	return id
}

type event_ struct {
	name string
	data any
}

// recorder collects events and lets a test wait for one.
type recorder struct {
	mu     sync.Mutex
	events []event_
	cond   *sync.Cond
}

func newRecorder() *recorder {
	r := &recorder{}
	r.cond = sync.NewCond(&r.mu)
	return r
}

func (r *recorder) emit(_ context.Context, name string, data any) {
	r.mu.Lock()
	defer r.mu.Unlock()

	r.events = append(r.events, event_{name, data})
	r.cond.Broadcast()
}

func (r *recorder) named(name string) []event_ {
	r.mu.Lock()
	defer r.mu.Unlock()

	var out []event_
	for _, e := range r.events {
		if e.name == name {
			out = append(out, e)
		}
	}
	return out
}

// wait blocks until an event with the name arrives, or fails the test.
func (r *recorder) wait(t *testing.T, name string) event_ {
	t.Helper()

	done := make(chan event_, 1)
	go func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		for {
			for _, e := range r.events {
				if e.name == name {
					done <- e
					return
				}
			}
			r.cond.Wait()
		}
	}()

	select {
	case e := <-done:
		return e
	case <-time.After(5 * time.Second):
		t.Fatalf("no event %s", name)
		return event_{}
	}
}

func TestDoneFiresOnce(t *testing.T) {
	rec := newRecorder()
	reg := New(rec.emit)

	id := reg.Start(context.Background(), func(ctx context.Context, report func(any)) error {
		report(1)
		report(2)
		return nil
	})
	rec.wait(t, "job:"+id+":done")

	if got := reg.Len(); got != 0 {
		t.Errorf("Len = %d after done, want 0", got)
	}
	if n := len(rec.named("job:" + id + ":done")); n != 1 {
		t.Errorf("done fired %d times", n)
	}
	if n := len(rec.named("job:" + id + ":error")); n != 0 {
		t.Errorf("error fired %d times", n)
	}
	progress := rec.named("job:" + id + ":progress")
	if len(progress) != 2 || progress[0].data != 1 || progress[1].data != 2 {
		t.Errorf("progress = %v", progress)
	}
	// done is the last event.
	rec.mu.Lock()
	last := rec.events[len(rec.events)-1].name
	rec.mu.Unlock()
	if last != "job:"+id+":done" {
		t.Errorf("last event = %s", last)
	}
}

func TestStartReturnsBeforeTheJobEnds(t *testing.T) {
	rec := newRecorder()
	reg := New(rec.emit)
	release := make(chan struct{})

	id := reg.Start(context.Background(), func(ctx context.Context, _ func(any)) error {
		<-release
		return nil
	})
	if id == "" {
		t.Fatal("empty id")
	}
	if got := reg.Len(); got != 1 {
		t.Errorf("Len = %d while running, want 1", got)
	}
	close(release)
	rec.wait(t, "job:"+id+":done")
}

func TestErrorCarriesAnAppError(t *testing.T) {
	rec := newRecorder()
	reg := New(rec.emit)

	id := reg.Start(context.Background(), func(context.Context, func(any)) error {
		return fmt.Errorf("wrapped: %w", apperr.New(apperr.CodeValidation, "bad input"))
	})
	e := rec.wait(t, "job:"+id+":error")

	ae, ok := e.data.(*apperr.Error)
	if !ok || ae.Code != apperr.CodeValidation {
		t.Fatalf("data = %#v", e.data)
	}
	if n := len(rec.named("job:" + id + ":done")); n != 0 {
		t.Errorf("done fired after an error")
	}
}

func TestPlainErrorGetsAClassifiedCode(t *testing.T) {
	rec := newRecorder()
	reg := New(rec.emit)

	id := reg.Start(context.Background(), func(context.Context, func(any)) error {
		return errors.New("boom")
	})
	ae := rec.wait(t, "job:"+id+":error").data.(*apperr.Error)
	if ae.Code != apperr.CodeInternal || ae.Message != "boom" {
		t.Errorf("error = %+v", ae)
	}
}

func TestCancelEndsTheJobWithCancelled(t *testing.T) {
	rec := newRecorder()
	reg := New(rec.emit)
	started := make(chan struct{})

	id := reg.Start(context.Background(), func(ctx context.Context, _ func(any)) error {
		close(started)
		<-ctx.Done()
		return ctx.Err()
	})
	<-started

	if err := reg.Cancel(id); err != nil {
		t.Fatal(err)
	}
	ae := rec.wait(t, "job:"+id+":error").data.(*apperr.Error)
	if ae.Code != apperr.CodeCancelled {
		t.Errorf("code = %s, want CANCELLED", ae.Code)
	}
	if got := reg.Len(); got != 0 {
		t.Errorf("Len = %d, want 0", got)
	}
	if n := len(rec.named("job:" + id + ":done")); n != 0 {
		t.Errorf("done fired after a cancel")
	}

	// The job is gone now.
	if err := reg.Cancel(id); apperr.From(err).Code != apperr.CodeNotFound {
		t.Errorf("second Cancel = %v, want NOT_FOUND", err)
	}
}

func TestCancelTwiceBeforeItEnds(t *testing.T) {
	rec := newRecorder()
	reg := New(rec.emit)
	started, release := make(chan struct{}), make(chan struct{})

	id := reg.Start(context.Background(), func(ctx context.Context, _ func(any)) error {
		close(started)
		<-ctx.Done()
		<-release
		return ctx.Err()
	})
	<-started

	if err := reg.Cancel(id); err != nil {
		t.Fatal(err)
	}
	if err := reg.Cancel(id); err != nil {
		t.Fatalf("second Cancel while ending: %v", err)
	}
	close(release)
	rec.wait(t, "job:"+id+":error")
}

func TestCancelUnknownID(t *testing.T) {
	reg := New(newRecorder().emit)

	err := reg.Cancel("no-such-job")
	var ae *apperr.Error
	if !errors.As(err, &ae) || ae.Code != apperr.CodeNotFound {
		t.Fatalf("Cancel = %#v, want a NOT_FOUND apperr", err)
	}
	if !strings.Contains(ae.Message, "no-such-job") {
		t.Errorf("message = %q", ae.Message)
	}
}

func TestPanicBecomesAnError(t *testing.T) {
	rec := newRecorder()
	reg := New(rec.emit)

	id := reg.Start(context.Background(), func(context.Context, func(any)) error {
		panic("oops")
	})
	ae := rec.wait(t, "job:"+id+":error").data.(*apperr.Error)
	if ae.Code != apperr.CodeInternal || !strings.Contains(ae.Message, "oops") {
		t.Errorf("error = %+v", ae)
	}
	if got := reg.Len(); got != 0 {
		t.Errorf("Len = %d, want 0", got)
	}
}

func TestManyConcurrentJobs(t *testing.T) {
	const n = 100
	rec := newRecorder()
	reg := New(rec.emit)

	ids := make([]string, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ids[i] = reg.Start(context.Background(), func(ctx context.Context, report func(any)) error {
				report(i)
				if i%10 == 0 {
					return fmt.Errorf("job %d failed", i)
				}
				return nil
			})
		}()
	}
	wg.Wait()

	seen := map[string]bool{}
	for i, id := range ids {
		if id == "" || seen[id] {
			t.Fatalf("job %d: id %q empty or repeated", i, id)
		}
		seen[id] = true

		if i%10 == 0 {
			rec.wait(t, "job:"+id+":error")
		} else {
			rec.wait(t, "job:"+id+":done")
		}
	}

	for i, id := range ids {
		want := map[string]int{"done": 1, "error": 0}
		if i%10 == 0 {
			want = map[string]int{"done": 0, "error": 1}
		}
		for kind, count := range want {
			if got := len(rec.named("job:" + id + ":" + kind)); got != count {
				t.Errorf("job %d: %s fired %d times, want %d", i, kind, got, count)
			}
		}
		if got := len(rec.named("job:" + id + ":progress")); got != 1 {
			t.Errorf("job %d: %d progress events, want 1", i, got)
		}
	}
	if got := reg.Len(); got != 0 {
		t.Errorf("Len = %d, want 0", got)
	}
}

func TestConcurrentCancelAndStart(t *testing.T) {
	const n = 50
	rec := newRecorder()
	reg := New(rec.emit)

	ids := make([]string, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ids[i] = reg.Start(context.Background(), func(ctx context.Context, _ func(any)) error {
				<-ctx.Done()
				return ctx.Err()
			})
			_ = reg.Cancel(ids[i])
			_ = reg.Len()
		}()
	}
	wg.Wait()

	for _, id := range ids {
		rec.wait(t, "job:"+id+":error")
	}
	if got := reg.Len(); got != 0 {
		t.Errorf("Len = %d, want 0", got)
	}
}

func TestCancellingTheParentCancelsEveryJob(t *testing.T) {
	const n = 10
	rec := newRecorder()
	reg := New(rec.emit)
	parent, cancel := context.WithCancel(context.Background())
	defer cancel()

	started := make(chan struct{}, n)
	ids := make([]string, n)
	for i := range n {
		ids[i] = reg.Start(parent, func(ctx context.Context, _ func(any)) error {
			started <- struct{}{}
			<-ctx.Done()
			return ctx.Err()
		})
	}
	for range n {
		<-started
	}
	if got := reg.Len(); got != n {
		t.Fatalf("Len = %d, want %d", got, n)
	}

	cancel()
	for _, id := range ids {
		ae := rec.wait(t, "job:"+id+":error").data.(*apperr.Error)
		if ae.Code != apperr.CodeCancelled {
			t.Errorf("job %s: code = %s, want CANCELLED", id, ae.Code)
		}
	}
	if got := reg.Len(); got != 0 {
		t.Errorf("Len = %d, want 0", got)
	}
}

func TestTrackRefusesDuplicateAndNonUUID(t *testing.T) {
	r := New(nil)
	id := "6f1c1c28-4a52-4f0b-9d2e-2d9f5a3b7c11"

	if _, _, err := r.Track(context.Background(), "nope"); apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("non-UUID = %v, want VALIDATION", err)
	}
	_, release, err := r.Track(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := r.Track(context.Background(), id); apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("duplicate = %v, want VALIDATION", err)
	}
	release()
	if _, release, err := r.Track(context.Background(), id); err != nil {
		t.Errorf("after release = %v", err)
	} else {
		release()
	}
}

func TestTrackCancelAndRelease(t *testing.T) {
	r := New(nil)
	id := "6f1c1c28-4a52-4f0b-9d2e-2d9f5a3b7c12"
	ctx, release, err := r.Track(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}

	if err := r.Cancel(id); err != nil {
		t.Fatal(err)
	}
	if ctx.Err() == nil {
		t.Error("Cancel did not cancel the context")
	}
	release()
	if r.Len() != 0 {
		t.Error("the run stayed registered")
	}
	if apperr.From(r.Cancel(id)).Code != apperr.CodeNotFound {
		t.Error("Cancel after release is not NOT_FOUND")
	}
}

// The frontend sends Run and Cancel one after the other, and they are served at
// the same time.
func TestACancelThatComesFirstStopsTheRun(t *testing.T) {
	r := New(nil)
	id := "6f1c1c28-4a52-4f0b-9d2e-2d9f5a3b7c13"
	if apperr.From(r.Cancel(id)).Code != apperr.CodeNotFound {
		t.Error("Cancel of a run that has not begun is not NOT_FOUND")
	}

	ctx, release, err := r.Track(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	if ctx.Err() == nil {
		t.Error("the run began as if it had not been cancelled")
	}
	release()

	if len(r.early) != 0 {
		t.Errorf("early = %v, want the ID forgotten", r.early)
	}
}

func TestStartAsUsesTheIDOfTheCaller(t *testing.T) {
	rec := newRecorder()
	r := New(rec.emit)
	const id = "6f1c1f2e-7d1f-4c0a-9d9f-0a1b2c3d4e5f"
	hold := make(chan struct{})

	if err := r.StartAs(context.Background(), id, func(context.Context, func(any)) error {
		<-hold
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	ran := func(context.Context, func(any)) error { t.Error("ran"); return nil }
	for _, bad := range []string{id, "not-a-uuid"} {
		if err := r.StartAs(context.Background(), bad, ran); apperr.From(err).Code != apperr.CodeValidation {
			t.Errorf("StartAs(%q) = %v, want VALIDATION", bad, err)
		}
	}
	close(hold)
	rec.wait(t, "job:"+id+":done")
}

func TestStopCancelsTheJobsAndWaits(t *testing.T) {
	rec := newRecorder()
	r := New(rec.emit)
	var cleaned atomic.Bool
	started := make(chan struct{})
	r.Start(context.Background(), func(ctx context.Context, _ func(any)) error {
		close(started)
		<-ctx.Done()
		time.Sleep(50 * time.Millisecond)
		cleaned.Store(true)
		return ctx.Err()
	})
	<-started

	if !r.Stop(5*time.Second) || !cleaned.Load() {
		t.Error("Stop returned before the job had cleaned up")
	}

	late := r.Start(context.Background(), func(ctx context.Context, _ func(any)) error { return ctx.Err() })
	rec.wait(t, "job:"+late+":error")
}

func TestStopGivesUpAfterTheTimeout(t *testing.T) {
	r := New(newRecorder().emit)
	hold := make(chan struct{})
	defer close(hold)
	r.Start(context.Background(), func(context.Context, func(any)) error { <-hold; return nil })

	if r.Stop(20 * time.Millisecond) {
		t.Error("Stop said the job had ended")
	}
}
