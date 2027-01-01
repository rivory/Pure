import "@testing-library/jest-dom/vitest"
import { cleanup } from "@testing-library/react"
import { afterEach } from "vitest"

// jsdom has no matchMedia, which the sidebar reads to tell a phone from a
// desktop. Tests see a desktop. (Plain functions, not vi.fn: a test that resets
// all mocks must not break it.)
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }),
})

// Radix's scroll area measures itself with a ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// cmdk scrolls the selected row into view, which jsdom does not implement.
Element.prototype.scrollIntoView = () => undefined

afterEach(() => {
  cleanup()
})

// jsdom measures no text. CodeMirror asks for the rectangles of a range when it
// scrolls something into view.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => new DOMRect()

// Wails puts its runtime on the window. Here no event ever comes: a test that
// needs one mocks @/api.
Object.assign(window, {
  runtime: { EventsOnMultiple: () => () => undefined },
})
