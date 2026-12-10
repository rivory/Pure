import { EventsOn } from "../../wailsjs/runtime/runtime"
import { AppError, toAppError } from "./errors"

// subscribe listens to a Go event and returns the function that stops it.
// The returned function removes only this listener, unlike EventsOff, which
// removes every listener of the event name.
export function subscribe<T>(event: string, cb: (data: T) => void): () => void {
  return EventsOn(event, (data: T) => cb(data))
}

export type JobHandlers<P = unknown, D = unknown> = {
  onProgress?: (data: P) => void
  onDone?: (data: D) => void
  onError?: (e: AppError) => void
}

// jobEvents listens to job:<id>:progress, job:<id>:done and job:<id>:error.
// The error event carries the Go apperr.Error as its data. It returns one
// function that stops all three.
export function jobEvents<P = unknown, D = unknown>(
  id: string,
  handlers: JobHandlers<P, D>,
): () => void {
  const { onProgress, onDone, onError } = handlers
  const stops = [
    subscribe<P>(`job:${id}:progress`, (data) => onProgress?.(data)),
    subscribe<D>(`job:${id}:done`, (data) => onDone?.(data)),
    subscribe<unknown>(`job:${id}:error`, (data) =>
      onError?.(toAppError(data)),
    ),
  ]

  return () => {
    for (const stop of stops) stop()
  }
}
