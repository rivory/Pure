import { beforeEach, describe, expect, it, vi } from "vitest"
import { EventsOn } from "../../wailsjs/runtime/runtime"
import { AppError } from "./errors"
import { jobEvents, subscribe } from "./events"

vi.mock("../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn(),
  EventsOff: vi.fn(),
}))

type Listener = (...data: unknown[]) => void

// A stand-in for the Wails event bus: EventsOn registers a listener and
// returns the function that removes that one listener.
let listeners: Map<string, Set<Listener>>

function emit(event: string, data: unknown) {
  for (const l of listeners.get(event) ?? []) l(data)
}

beforeEach(() => {
  listeners = new Map()
  vi.mocked(EventsOn).mockReset()
  vi.mocked(EventsOn).mockImplementation((event, cb) => {
    const set = listeners.get(event) ?? new Set<Listener>()
    set.add(cb)
    listeners.set(event, set)
    return () => {
      set.delete(cb)
    }
  })
})

describe("subscribe", () => {
  it("passes events to the callback", () => {
    const cb = vi.fn()
    subscribe<{ n: number }>("tick", cb)

    emit("tick", { n: 1 })

    expect(EventsOn).toHaveBeenCalledWith("tick", expect.any(Function))
    expect(cb).toHaveBeenCalledWith({ n: 1 })
  })

  it("returns a function that stops the listener", () => {
    const cb = vi.fn()
    const stop = subscribe("tick", cb)

    stop()
    emit("tick", 1)

    expect(cb).not.toHaveBeenCalled()
  })

  it("stops only its own listener", () => {
    const a = vi.fn()
    const b = vi.fn()
    const stopA = subscribe("tick", a)
    subscribe("tick", b)

    stopA()
    emit("tick", 1)

    expect(a).not.toHaveBeenCalled()
    expect(b).toHaveBeenCalledWith(1)
  })
})

describe("jobEvents", () => {
  it("routes progress, done and error to their handlers", () => {
    const onProgress = vi.fn()
    const onDone = vi.fn()
    const onError = vi.fn()
    jobEvents("j1", { onProgress, onDone, onError })

    emit("job:j1:progress", { rows: 10 })
    emit("job:j1:done", { rows: 20 })
    emit("job:j1:error", {
      code: "CANCELLED",
      message: "stopped",
      retryable: false,
    })

    expect(onProgress).toHaveBeenCalledExactlyOnceWith({ rows: 10 })
    expect(onDone).toHaveBeenCalledExactlyOnceWith({ rows: 20 })
    expect(onError).toHaveBeenCalledTimes(1)
    const e = onError.mock.calls[0][0]
    expect(e).toBeInstanceOf(AppError)
    expect(e).toMatchObject({ code: "CANCELLED", message: "stopped" })
  })

  it("converts an error payload that is a JSON string", () => {
    const onError = vi.fn()
    jobEvents("j2", { onError })

    emit(
      "job:j2:error",
      JSON.stringify({ code: "TLS", message: "bad cert", retryable: true }),
    )

    expect(onError.mock.calls[0][0]).toMatchObject({
      code: "TLS",
      retryable: true,
    })
  })

  it("converts a malformed error payload to INTERNAL", () => {
    const onError = vi.fn()
    jobEvents("j3", { onError })

    emit("job:j3:error", { code: "NOPE", message: 5 })
    emit("job:j3:error", undefined)

    expect(onError).toHaveBeenCalledTimes(2)
    for (const [e] of onError.mock.calls) {
      expect(e).toBeInstanceOf(AppError)
      expect(e.code).toBe("INTERNAL")
    }
  })

  it("ignores events of other jobs and missing handlers", () => {
    const onDone = vi.fn()
    jobEvents("a", { onDone })

    expect(() => {
      emit("job:a:progress", 1)
      emit("job:a:error", "x")
    }).not.toThrow()
    emit("job:b:done", 1)

    expect(onDone).not.toHaveBeenCalled()
  })

  it("returns one function that stops all three listeners", () => {
    const onProgress = vi.fn()
    const onDone = vi.fn()
    const onError = vi.fn()
    const stop = jobEvents("j4", { onProgress, onDone, onError })

    stop()
    emit("job:j4:progress", 1)
    emit("job:j4:done", 1)
    emit("job:j4:error", "x")

    expect(onProgress).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })
})
