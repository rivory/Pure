// The index in the string of a UTF-8 byte offset.
export function indexOfByte(text: string, byteOffset: number): number {
  const encoder = new TextEncoder()
  let bytes = 0
  let index = 0
  for (const char of text) {
    if (bytes >= byteOffset) break
    bytes += encoder.encode(char).length
    index += char.length
  }
  return index
}

export const byteLength = (text: string) =>
  new TextEncoder().encode(text).length

// The server counts positions in UTF-8 bytes of the script (see
// query.StatementError.Position). The editor counts characters. This turns one
// into the other, as a line and a column that start at 1.
export function lineAndColumn(
  text: string,
  byteOffset: number,
): { line: number; column: number } {
  const index = indexOfByte(text, byteOffset)

  const before = text.slice(0, index)
  const line = before.split("\n").length
  const column = index - (before.lastIndexOf("\n") + 1) + 1
  return { line, column }
}
