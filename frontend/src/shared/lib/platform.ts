// True on macOS, where the window has no title bar and the traffic lights sit
// over the top left corner of the page, and where the shortcut key is Cmd.
export const isMac: boolean =
  typeof navigator !== "undefined" &&
  /Mac/i.test(navigator.platform || navigator.userAgent)
