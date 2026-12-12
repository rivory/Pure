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

  it("keeps a password request for the selected connection, and ends it when another is selected", () => {
    const store = useConnectionStore.getState()
    store.select("a")
    store.requestPassword("a")
    expect(useConnectionStore.getState()).toMatchObject({
      passwordKey: "a",
      passwordOpen: true,
    })

    store.setPasswordOpen(false)
    store.select("a") // the same one: still waiting for its password
    expect(useConnectionStore.getState().passwordKey).toBe("a")

    store.select("b")
    expect(useConnectionStore.getState()).toMatchObject({
      passwordKey: null,
      passwordOpen: false,
    })
  })

  it("markActivated ends the password request of that connection only", () => {
    const store = useConnectionStore.getState()
    store.requestPassword("a")

    store.markActivated("b")
    expect(useConnectionStore.getState().passwordKey).toBe("a")

    store.markActivated("a")
    expect(useConnectionStore.getState()).toMatchObject({
      passwordKey: null,
      passwordOpen: false,
      activatedKey: "a",
    })
  })

  it("clear forgets the selection and any password request", () => {
    const store = useConnectionStore.getState()
    store.select("a")
    store.markActivated("a")
    store.requestPassword("a")

    store.clear()

    expect(useConnectionStore.getState()).toMatchObject({
      activeKey: null,
      activatedKey: null,
      passwordKey: null,
      passwordOpen: false,
    })
  })
})
