import { TitleBarPressedDouble } from "../../wailsjs/go/app/WindowAPI"
import { call } from "./call"

export function titleBarDoubleClick(): Promise<void> {
  return call(() => TitleBarPressedDouble())
}
