import { fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { schema } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { useExpandStore } from "./expand-store"
import { SchemaTree } from "./schema-tree"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  schema: { getSnapshot: vi.fn() },
}))

const COUNT = 10_000
const HEIGHT = 560
const name = (i: number) => `table_${String(i).padStart(5, "0")}`

// jsdom has no layout: the part of the sidebar that scrolls shows 20 rows.
beforeEach(() => {
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(HEIGHT)
  useConnectionStore.setState(useConnectionStore.getInitialState())
  useConnectionStore.setState({ activeKey: "a", activatedKey: "a" })
  useExpandStore.setState(useExpandStore.getInitialState())
  vi.mocked(schema.getSnapshot).mockResolvedValue(
    makeSnapshot([
      {
        name: "public",
        tables: Array.from({ length: COUNT }, (_, i) => ({ name: name(i) })),
      },
    ]),
  )
})

async function renderTree() {
  renderWithProviders(<SchemaTree database="" />)
  const tree = await screen.findByRole("tree")
  return { tree, scroller: tree.closest<HTMLElement>(".overflow-auto")! }
}
const drawn = () => screen.getAllByRole("treeitem")
const row = (i: number) => screen.getByRole("treeitem", { name: name(i) })

describe("a schema with 10,000 tables", () => {
  // Drawing a row for every table is what made each key in the filter slow.
  it("has only the rows on screen in the page, each with its place", async () => {
    const { tree, scroller } = await renderTree()

    expect(drawn().length).toBeLessThan(100)
    expect(tree.style.height).toBe(`${COUNT * 28}px`)
    expect(row(3)).toHaveAttribute("aria-posinset", "4")
    expect(row(3)).toHaveAttribute("aria-setsize", "10000")

    scroller.scrollTop = 5000 * 28
    fireEvent.scroll(scroller)

    expect(row(5000)).toHaveStyle({ top: `${5000 * 28}px` })
    expect(row(5019)).toBeInTheDocument()
    expect(drawn().length).toBeLessThan(100)
    // The one that Tab comes to is still there.
    expect(row(0)).toHaveAttribute("tabindex", "0")
    expect(screen.queryByRole("treeitem", { name: name(100) })).toBeNull()
  })

  it("is walked with the keyboard from end to end", async () => {
    const user = userEvent.setup()
    const { scroller } = await renderTree()
    row(0).focus()

    await user.keyboard("{End}")
    expect(row(COUNT - 1)).toHaveFocus()
    expect(scroller.scrollTop).toBe(COUNT * 28 - HEIGHT)
    // The rows around it are there at once.
    expect(row(COUNT - 20)).toBeInTheDocument()

    await user.keyboard("{ArrowUp}")
    expect(row(COUNT - 2)).toHaveFocus()
    await user.keyboard("{Home}{ArrowDown}")
    expect(row(1)).toHaveFocus()
    expect(scroller.scrollTop).toBe(0)
  })

  it("keeps the focus on a row that is scrolled away", async () => {
    const user = userEvent.setup()
    const { scroller } = await renderTree()
    row(0).focus()
    await user.keyboard("{ArrowDown}")

    scroller.scrollTop = 3000 * 28
    fireEvent.scroll(scroller)
    expect(row(1)).toHaveFocus()

    await user.keyboard("{ArrowDown}")
    expect(row(2)).toHaveFocus()
    expect(scroller.scrollTop).toBe(2 * 28)
  })

  it("starts at the top when the filter changes", async () => {
    const user = userEvent.setup()
    const { scroller } = await renderTree()
    scroller.scrollTop = 5000 * 28
    fireEvent.scroll(scroller)

    await user.type(
      screen.getByLabelText("Filter tables, columns and objects"),
      "9",
    )

    await waitFor(() => expect(row(9)).toBeInTheDocument())
    expect(scroller.scrollTop).toBe(0)
    expect(drawn().length).toBeLessThan(100)
  })
})
