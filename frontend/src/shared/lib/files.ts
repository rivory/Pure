// The last part of a path and the folder it is in, on any system.
export function splitPath(path: string): { file: string; folder: string } {
  const parts = path.split(/[/\\]/)
  return { file: parts.at(-1) ?? path, folder: parts.at(-2) ?? "" }
}

export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}
