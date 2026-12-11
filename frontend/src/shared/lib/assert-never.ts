// Ends a `switch` over a tagged union: when a new kind is added and a case is
// missing, TypeScript reports the call here, and at run time it throws.
export function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`)
}
