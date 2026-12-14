import { beforeEach, describe, expect, it, vi } from "vitest"

import { requestCloseTab } from "./close-tab"
import { useSessionStore } from "./session-store"
import { useTabsStore } from "./tabs-store"

vi.mock("./run-controller", () => ({ closeTabSession: vi.fn() }))

const state = () => useTabsStore.getState()

beforeEach(() => {
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useSessionStore.setState({ runs: {} })
})

describe("requestCloseTab", () => {
  it("closes a tab with no transaction", () => {
    state().addTab()

    requestCloseTab("2")

    expect(state().tabs.map((t) => t.id)).toEqual(["1"])
  })

  it("asks first when a transaction is open", () => {
    state().addTab()
    useSessionStore.getState().patch("2", { txStatus: "in_transaction" })

    requestCloseTab("2")

    expect(state().tabs).toHaveLength(2)
    expect(state().closingTabId).toBe("2")
  })

  it("leaves the last tab", () => {
    requestCloseTab("1")

    expect(state().tabs).toHaveLength(1)
  })
})
