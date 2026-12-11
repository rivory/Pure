import { useState } from "react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "./dialog"

// The toaster is rendered outside the dialog. Pressing on it (for example its
// close button) must not dismiss the dialog, as Radix does for any outside
// interaction; pressing anywhere else outside still must.
function renderDialogWithOutsideElements() {
  render(
    <div>
      <div data-sonner-toaster="">
        <button>Close toast</button>
      </div>
      <button>Elsewhere</button>
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Edit connection</DialogTitle>
          <DialogDescription>Change the connection.</DialogDescription>
          <input aria-label="Host" />
        </DialogContent>
      </Dialog>
    </div>,
  )
}

// Radix starts listening for outside presses on the next tick, and closes the
// dialog a moment after a press, so both tests wait the same short time.
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })

// A whole mouse press: Radix only reports an outside interaction for this
// sequence in jsdom, not for a lone pointerdown.
function press(el: Element) {
  fireEvent.pointerDown(el, { pointerType: "mouse", button: 0 })
  fireEvent.mouseDown(el)
  fireEvent.pointerUp(el, { pointerType: "mouse" })
  fireEvent.mouseUp(el)
  fireEvent.click(el)
}

describe("DialogContent and the toaster", () => {
  it("stays open when the toaster is pressed", async () => {
    renderDialogWithOutsideElements()
    await settle()

    await act(async () => press(screen.getByText("Close toast")))
    await settle()

    expect(screen.getByText("Edit connection")).toBeInTheDocument()
  })

  it("still closes when something else outside is pressed", async () => {
    renderDialogWithOutsideElements()
    await settle()

    await act(async () => press(screen.getByText("Elsewhere")))

    await waitFor(() =>
      expect(screen.queryByText("Edit connection")).not.toBeInTheDocument(),
    )
  })
})

// The focus goes back to the element that had it when the dialog opened, which
// for a dialog something else opens (the command palette) is not the trigger.
describe("DialogContent and the focus on close", () => {
  function Controlled() {
    const [open, setOpen] = useState(false)
    return (
      <div>
        <button onClick={() => setOpen(true)}>Opener</button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>Title</DialogTitle>
            <DialogDescription>Text</DialogDescription>
            <input aria-label="Field" />
          </DialogContent>
        </Dialog>
      </div>
    )
  }

  it("without a trigger, goes back to the element that had the focus", async () => {
    const user = userEvent.setup()
    render(<Controlled />)
    await user.click(screen.getByText("Opener"))
    expect(await screen.findByLabelText("Field")).toBeInTheDocument()

    await user.keyboard("{Escape}")

    await waitFor(() => expect(screen.queryByText("Title")).toBeNull())
    await waitFor(() => expect(screen.getByText("Opener")).toHaveFocus())
  })

  it("with a trigger, but opened from outside, goes back to the opener and not the trigger", async () => {
    const user = userEvent.setup()
    function WithTrigger() {
      const [open, setOpen] = useState(false)
      return (
        <div>
          <button onClick={() => setOpen(true)}>Opener</button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger>Open it</DialogTrigger>
            <DialogContent>
              <DialogTitle>Title</DialogTitle>
              <DialogDescription>Text</DialogDescription>
            </DialogContent>
          </Dialog>
        </div>
      )
    }
    render(<WithTrigger />)
    await user.click(screen.getByText("Opener"))
    await screen.findByText("Title")

    await user.keyboard("{Escape}")

    await waitFor(() => expect(screen.queryByText("Title")).toBeNull())
    await waitFor(() => expect(screen.getByText("Opener")).toHaveFocus())
  })

  it("opened by its trigger, goes back to the trigger", async () => {
    const user = userEvent.setup()
    render(
      <Dialog>
        <DialogTrigger>Open it</DialogTrigger>
        <DialogContent>
          <DialogTitle>Title</DialogTitle>
          <DialogDescription>Text</DialogDescription>
        </DialogContent>
      </Dialog>,
    )
    await user.click(screen.getByText("Open it"))
    await screen.findByText("Title")

    await user.keyboard("{Escape}")

    await waitFor(() => expect(screen.queryByText("Title")).toBeNull())
    await waitFor(() => expect(screen.getByText("Open it")).toHaveFocus())
  })
})
