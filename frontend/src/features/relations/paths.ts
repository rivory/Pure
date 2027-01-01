import type { Graph, GraphTable, Link } from "./graph"

// The ways from a table to another over the foreign keys, in either direction.

export interface Path {
  // One more table than links: link i joins tables i and i + 1.
  tables: GraphTable[]
  links: Link[]
}

// How many paths are offered. One that is not the shortest has at most
// MAX_STEPS links, and the search for others looks at MAX_LOOKS links.
const MAX_PATHS = 3
const MAX_STEPS = 4
const MAX_LOOKS = 20_000

const linksOf = (graph: Graph, id: string) => [
  ...(graph.out.get(id) ?? []),
  ...(graph.into.get(id) ?? []),
]

const otherEnd = (link: Link, id: string) =>
  link.from.id === id ? link.to : link.from

// How many links each table is from one. Every table is visited once at most.
function distances(graph: Graph, id: string): Map<string, number> {
  const steps = new Map([[id, 0]])
  const queue = [id]
  // The queue grows while it is read.
  for (const at of queue) {
    for (const link of linksOf(graph, at)) {
      const next = otherEnd(link, at).id
      if (steps.has(next)) continue
      steps.set(next, steps.get(at)! + 1)
      queue.push(next)
    }
  }
  return steps
}

// The shortest path first, then the next ones, at most three. Two keys between
// the same tables make two paths, since they join on other columns. Empty when
// no chain of keys links the tables. The same graph gives the same paths.
export function findPaths(graph: Graph, fromId: string, toId: string): Path[] {
  const start = graph.tables.get(fromId)
  const left = distances(graph, toId)
  const shortest = left.get(fromId)
  if (!start || !shortest) return []

  const found: Path[] = []
  const tables = [start]
  const links: Link[] = []
  const passed = new Set([fromId])
  let looks = 0

  // Goes on only where the end can still be reached in `length` links, so the
  // shortest path is found without a wrong turn, however large the schema.
  const walk = (id: string, length: number) => {
    if (id === toId) {
      if (links.length === length) {
        found.push({ tables: [...tables], links: [...links] })
      }
      return
    }
    for (const link of linksOf(graph, id)) {
      if (found.length >= MAX_PATHS) return
      if (found.length > 0 && ++looks > MAX_LOOKS) return
      const next = otherEnd(link, id)
      if (passed.has(next.id)) continue
      if (links.length + 1 + (left.get(next.id) ?? Infinity) > length) continue

      passed.add(next.id)
      tables.push(next)
      links.push(link)
      walk(next.id, length)
      links.pop()
      tables.pop()
      passed.delete(next.id)
    }
  }

  const longest = Math.max(shortest, MAX_STEPS)
  for (let length = shortest; length <= longest; length++) {
    walk(fromId, length)
  }
  return found
}
