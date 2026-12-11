import { StrictMode } from "react"
import { render } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  findByShortcut,
  listSections,
  useCommandRegistry,
  type Command,
} from "./registry"
import { useRegisterCommands } from "./use-register-commands"

const run = vi.fn()

function command(overrides: Partial<Command> & { id: string }): Command {
  return { group: "tabs", title: overrides.id, run, ...overrides }
}

const ids = () => Object.keys(useCommandRegistry.getState().commands)

beforeEach(() => {
  run.mockReset()
  useCommandRegistry.setState({ commands: {} })
})

describe("command registry", () => {
  it("register adds the commands and the returned function removes exactly those", () => {
    const { register } = useCommandRegistry.getState()
    const remove = register([command({ id: "a" }), command({ id: "b" })])
    register([command({ id: "c" })])
    expect(ids()).toEqual(["a", "b", "c"])

    remove()

    expect(ids()).toEqual(["c"])
  })

  it("registering an id again replaces the command and the older removal leaves it alone", () => {
    const { register } = useCommandRegistry.getState()
    const first = command({ id: "a", title: "First" })
    const second = command({ id: "a", title: "Second" })
    const removeFirst = register([first])
    register([second])

    removeFirst()

    expect(useCommandRegistry.getState().commands.a).toBe(second)
  })

  it("drops the commands that need the AI while it is off", () => {
    useCommandRegistry
      .getState()
      .register([
        command({ id: "plain" }),
        command({ id: "ai", requiresAi: true }),
      ])

    expect(ids()).toEqual(["plain"])
  })

  it("keeps the commands that need the AI when it is on", async () => {
    vi.resetModules()
    vi.doMock("@/shared/lib/features", () => ({ AI_ENABLED: true }))
    const { useCommandRegistry: registry } = await import("./registry")

    registry
      .getState()
      .register([
        command({ id: "plain" }),
        command({ id: "ai", requiresAi: true }),
      ])

    expect(Object.keys(registry.getState().commands)).toEqual(["plain", "ai"])
    vi.doUnmock("@/shared/lib/features")
    vi.resetModules()
  })
})

describe("listSections", () => {
  it("groups in the order of the groups, keeps the registration order inside, and skips empty groups", () => {
    const { register } = useCommandRegistry.getState()
    register([
      command({ id: "v1", group: "view" }),
      command({ id: "t1", group: "tabs" }),
      command({ id: "v2", group: "view" }),
    ])

    const sections = listSections(useCommandRegistry.getState().commands)

    expect(sections.map((s) => [s.label, s.commands.map((c) => c.id)])).toEqual(
      [
        ["Tabs", ["t1"]],
        ["View", ["v1", "v2"]],
      ],
    )
  })

  it("leaves out the commands that are not enabled, reading enabled each time", () => {
    let on = false
    useCommandRegistry
      .getState()
      .register([command({ id: "a", enabled: () => on }), command({ id: "b" })])
    const { commands } = useCommandRegistry.getState()

    expect(listSections(commands)[0].commands.map((c) => c.id)).toEqual(["b"])

    on = true
    expect(listSections(commands)[0].commands.map((c) => c.id)).toEqual([
      "a",
      "b",
    ])
  })
})

describe("findByShortcut", () => {
  const event = (init: Partial<KeyboardEvent>) => ({
    key: "t",
    shiftKey: false,
    altKey: false,
    ...init,
  })

  it("finds the command by key, case-insensitively, with the same modifiers", () => {
    const plain = command({ id: "plain", shortcut: { key: "t" } })
    const shifted = command({
      id: "shifted",
      shortcut: { key: "t", shift: true },
    })
    useCommandRegistry.getState().register([plain, shifted])
    const { commands } = useCommandRegistry.getState()

    expect(findByShortcut(commands, event({}))).toBe(plain)
    expect(findByShortcut(commands, event({ key: "T", shiftKey: true }))).toBe(
      shifted,
    )
    expect(findByShortcut(commands, event({ altKey: true }))).toBeUndefined()
    expect(findByShortcut(commands, event({ key: "x" }))).toBeUndefined()
  })

  it("ignores a disabled command and a shortcut that is only a hint", () => {
    useCommandRegistry
      .getState()
      .register([
        command({ id: "off", shortcut: { key: "t" }, enabled: () => false }),
        command({ id: "hint", shortcutHint: { key: "b" } }),
      ])
    const { commands } = useCommandRegistry.getState()

    expect(findByShortcut(commands, event({}))).toBeUndefined()
    expect(findByShortcut(commands, event({ key: "b" }))).toBeUndefined()
  })
})

describe("useRegisterCommands", () => {
  const list = [command({ id: "a" }), command({ id: "b" })]

  function Registrar() {
    useRegisterCommands(list)
    return null
  }

  it("registers on mount and removes on unmount", () => {
    const { unmount } = render(<Registrar />)
    expect(ids()).toEqual(["a", "b"])

    unmount()

    expect(ids()).toEqual([])
  })

  it("does not double the commands under StrictMode", () => {
    const { unmount } = render(
      <StrictMode>
        <Registrar />
      </StrictMode>,
    )
    expect(ids()).toEqual(["a", "b"])

    unmount()

    expect(ids()).toEqual([])
  })

  it("two components with the same ids keep one entry per id", () => {
    render(
      <>
        <Registrar />
        <Registrar />
      </>,
    )

    expect(ids()).toEqual(["a", "b"])
  })
})
