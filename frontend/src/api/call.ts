import { toAppError } from "./errors"

// call awaits a bound Wails method and rethrows every rejection as an AppError.
export async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    throw toAppError(e)
  }
}
