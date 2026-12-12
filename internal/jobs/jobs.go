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

	mu   sync.Mutex // guards jobs
	jobs map[string]context.CancelFunc
}

// New returns a registry that sends its events with emit.
func New(emit EmitFunc) *Registry {
	return &Registry{emit: emit, jobs: make(map[string]context.CancelFunc)}
}

// Start runs fn in its own goroutine and returns the job ID. The job stops
// when parent is cancelled, or on Cancel.
func (r *Registry) Start(parent context.Context, fn Func) string {
	id := uuid.NewString()
	ctx, cancel := context.WithCancel(parent)

	r.mu.Lock()
	r.jobs[id] = cancel
	r.mu.Unlock()

	go r.run(parent, ctx, id, cancel, fn)

	return id
}

// Track registers a run that the caller does the work of itself (it is not a
// background job: no goroutine, no events). The caller chooses id, so the
// frontend knows it before the call starts and can cancel it. It returns a
// context that Cancel(id) cancels, and a release function to call when the work
// is over. An id that is not a UUID, or that is in use, is a VALIDATION error.
func (r *Registry) Track(parent context.Context, id string) (context.Context, func(), error) {
	if _, err := uuid.Parse(id); err != nil {
		return nil, nil, apperr.New(apperr.CodeValidation, "the run id must be a UUID")
	}
	ctx, cancel := context.WithCancel(parent)

	r.mu.Lock()
	if _, used := r.jobs[id]; used {
		r.mu.Unlock()
		cancel()
		return nil, nil, apperr.New(apperr.CodeValidation, "the run id is already in use")
	}
	r.jobs[id] = cancel
	r.mu.Unlock()

	release := func() {
		r.mu.Lock()
		delete(r.jobs, id)
		r.mu.Unlock()
		cancel()
	}
	return ctx, release, nil
}

func (r *Registry) run(parent, ctx context.Context, id string, cancel context.CancelFunc, fn Func) {
	report := func(data any) {
		r.emit(parent, event(id, "progress"), data)
	}

	err := call(ctx, report, fn)

	// Forget the job before the last event, so that whoever sees the event
	// also sees the registry without the job.
	r.mu.Lock()
	delete(r.jobs, id)
	r.mu.Unlock()
	cancel()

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
// NOT_FOUND error.
func (r *Registry) Cancel(id string) error {
	r.mu.Lock()
	cancel, ok := r.jobs[id]
	r.mu.Unlock()

	if !ok {
		return apperr.New(apperr.CodeNotFound, "job not found: "+id)
	}
	cancel()

	return nil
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
