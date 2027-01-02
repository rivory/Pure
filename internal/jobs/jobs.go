// Package jobs runs long work in the background, so that a bound method can
// return a job ID at once. The work reports progress and ends with one event,
// and the frontend can cancel it by ID.
//
// Events are named "job:<id>:progress", "job:<id>:done" and "job:<id>:error".
// Done carries no data. Error carries an *apperr.Error. A job emits exactly
// one of done and error, last.
package jobs

import (
	"context"
	"fmt"
	"sync"
	"time"

	"pureSQL/internal/apperr"

	"github.com/google/uuid"
)

// EmitFunc sends an event to the frontend. The context is the one the job was
// started with, which carries what the Wails runtime needs.
type EmitFunc func(ctx context.Context, name string, data any)

// Func is the work of a job. It must stop when ctx is cancelled and then
// return ctx.Err() (or an error that wraps it), which becomes the CANCELLED
// error event. report sends a progress event.
type Func func(ctx context.Context, report func(any)) error

// Registry holds the jobs that are running. It is safe for concurrent use.
type Registry struct {
	emit EmitFunc

	mu      sync.Mutex // guards the fields below
	jobs    map[string]*job
	stopped bool
	// early holds the IDs cancelled while nothing ran under them: the calls of
	// the frontend are served at the same time, so the Cancel of a run can get
	// here before the run itself. Most are of runs that had just ended, and
	// stay: one ID for each late press of Cancel.
	early map[string]bool
}

// job is a run in progress. done is closed when its work is over.
type job struct {
	cancel context.CancelFunc
	done   chan struct{}
}

// New returns a registry that sends its events with emit.
func New(emit EmitFunc) *Registry {
	return &Registry{emit: emit, jobs: make(map[string]*job), early: make(map[string]bool)}
}

// StartAs runs fn in its own goroutine. The job stops when parent is cancelled,
// or on Cancel. The caller chooses the id, so that it can listen to the events
// before the job begins. An id that is not a UUID, or that is in use, is a
// VALIDATION error.
func (r *Registry) StartAs(parent context.Context, id string, fn Func) error {
	ctx, release, err := r.add(parent, id)
	if err != nil {
		return err
	}
	go r.run(parent, ctx, id, release, fn)

	return nil
}

// Track registers a run that the caller does the work of itself (it is not a
// background job: no goroutine, no events). The caller chooses id, so the
// frontend knows it before the call starts and can cancel it. It returns a
// context that Cancel(id) cancels (or has cancelled already, if it came first),
// and a release function to call when the work is over. An id that is not a UUID,
// or that is in use, is a VALIDATION error.
func (r *Registry) Track(parent context.Context, id string) (context.Context, func(), error) {
	return r.add(parent, id)
}

func (r *Registry) add(parent context.Context, id string) (context.Context, func(), error) {
	if _, err := uuid.Parse(id); err != nil {
		return nil, nil, apperr.New(apperr.CodeValidation, "the run id must be a UUID")
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if _, used := r.jobs[id]; used {
		return nil, nil, apperr.New(apperr.CodeValidation, "the run id is already in use")
	}
	ctx, cancel := context.WithCancel(parent)
	if r.stopped || r.early[id] {
		cancel()
	}
	delete(r.early, id)
	j := &job{cancel: cancel, done: make(chan struct{})}
	r.jobs[id] = j

	var once sync.Once
	release := func() {
		once.Do(func() {
			r.mu.Lock()
			delete(r.jobs, id)
			r.mu.Unlock()
			cancel()
			close(j.done)
		})
	}
	return ctx, release, nil
}

func (r *Registry) run(parent, ctx context.Context, id string, release func(), fn Func) {
	report := func(data any) {
		r.emit(parent, event(id, "progress"), data)
	}

	err := call(ctx, report, fn)

	// Forget the job before the last event, so that whoever sees the event
	// also sees the registry without the job.
	release()

	if err != nil {
		r.emit(parent, event(id, "error"), apperr.From(err))
		return
	}
	r.emit(parent, event(id, "done"), nil)
}

// call runs fn and turns a panic into an error, so that one broken job does
// not take the application down.
func call(ctx context.Context, report func(any), fn Func) (err error) {
	defer func() {
		if p := recover(); p != nil {
			err = apperr.New(apperr.CodeInternal, fmt.Sprintf("job panicked: %v", p))
		}
	}()

	return fn(ctx, report)
}

// Cancel asks the job to stop. It does not wait: the job ends with an error
// event once it has stopped. An unknown ID, or a job that already ended, is a
// NOT_FOUND error; a job that begins under this ID later is cancelled from the
// start.
func (r *Registry) Cancel(id string) error {
	r.mu.Lock()
	j, ok := r.jobs[id]
	if !ok && uuid.Validate(id) == nil {
		r.early[id] = true
	}
	r.mu.Unlock()

	if !ok {
		return apperr.New(apperr.CodeNotFound, "job not found: "+id)
	}
	j.cancel()

	return nil
}

// Stop cancels every job and waits until their work is over, for timeout at
// most. It reports whether all of them ended. A job begun after Stop is
// cancelled from the start.
func (r *Registry) Stop(timeout time.Duration) bool {
	r.mu.Lock()
	r.stopped = true
	running := make([]*job, 0, len(r.jobs))
	for _, j := range r.jobs {
		j.cancel()
		running = append(running, j)
	}
	r.mu.Unlock()

	late := time.NewTimer(timeout)
	defer late.Stop()
	for _, j := range running {
		select {
		case <-j.done:
		case <-late.C:
			return false
		}
	}

	return true
}

// Len returns the number of jobs that are running.
func (r *Registry) Len() int {
	r.mu.Lock()
	defer r.mu.Unlock()

	return len(r.jobs)
}

func event(id, kind string) string {
	return "job:" + id + ":" + kind
}
