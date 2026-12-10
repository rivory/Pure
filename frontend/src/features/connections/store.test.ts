import { beforeEach, describe, expect, it } from "vitest"

import { useConnectionStore } from "./store"

const initial = useConnectionStore.getState()

describe("connection store", () => {
  beforeEach(() => {
    useConnectionStore.setState(initial, true)
  })

  it("starts with nothing selected", () => {
    expect(useConnectionStore.getState().activeKey).toBeNull()
    expect(useConnectionStore.getState().activatedKey).toBeNull()
  })

  it("select sets the active key", () => {
    useConnectionStore.getState().select("a")
    expect(useConnectionStore.getState().activeKey).toBe("a")

    useConnectionStore.getState().select("b")
    expect(useConnectionStore.getState().activeKey).toBe("b")
  })

  it("markActivated records the key the backend confirmed", () => {
    useConnectionStore.getState().markActivated("a")
    expect(useConnectionStore.getState().activatedKey).toBe("a")
  })
})
