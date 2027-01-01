import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from "@codemirror/autocomplete"
import { syntaxTree } from "@codemirror/language"
import type { Text } from "@codemirror/state"
import type { Relation, Snapshot } from "@/api"
import { quoteIdent } from "@/features/schema/tree-rows"
import { needsQuotes } from "./schema-namespace"

// The columns of the tables a statement names, offered without a prefix:
// lang-sql only offers them after "table.".

type Node = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>

// The words a list of tables comes after, and those that end it.
const TABLES = new Set(["from", "join", "into", "update"])
const OTHERS = new Set(
  `select distinct on using where set values by having returning group order
  limit offset union intersect except window`.split(/\s+/),
)

interface Source {
  // What the statement calls it: the alias, or the name.
  ref: string
  relation: Relation
}

const isName = (node: Node | null) =>
  !!node && /^(Quoted|Composite)?Identifier$/.test(node.name)

// The parts of a name, as PostgreSQL reads them: lower case without quotes.
function parts(doc: Text, node: Node): string[] {
  const one = (n: Node) => {
    const text = doc.sliceString(n.from, n.to)
    return n.name === "QuotedIdentifier"
      ? text.slice(1, -1).replaceAll('""', '"')
      : text.toLowerCase()
  }
  if (node.name !== "CompositeIdentifier") return [one(node)]
  const names: string[] = []
  for (let n = node.firstChild; n; n = n.nextSibling) {
    if (isName(n)) names.push(one(n))
  }
  return names
}

const keyword = (doc: Text, node: Node) =>
  node.name === "Keyword"
    ? doc.sliceString(node.from, node.to).toLowerCase()
    : null

function find(snapshot: Snapshot, shown: string, path: string[]) {
  const name = path.at(-1)
  const schemas = path.length > 1 ? [path.at(-2)] : [shown, "public"]
  for (const schema of schemas) {
    const relation = snapshot.schemas
      .find((s) => s.name === schema)
      ?.relations.find((r) => r.name === name)
    if (relation) return relation
  }
}

// The tables named directly in a statement, or in one pair of parentheses.
function sourcesIn(
  doc: Text,
  scope: Node,
  snapshot: Snapshot,
  shown: string,
): Source[] {
  const sources: Source[] = []
  let listing = false
  // The next name is a table, and not the alias of the one before.
  let table = false
  for (let n = scope.firstChild; n; n = n.nextSibling) {
    const word = keyword(doc, n)
    if (word && TABLES.has(word)) listing = table = true
    else if (word && OTHERS.has(word)) listing = false
    else if (listing && doc.sliceString(n.from, n.to) === ",") table = true
    else if (listing && isName(n)) {
      const path = parts(doc, n)
      if (table) {
        const relation = find(snapshot, shown, path)
        if (relation) sources.push({ ref: relation.name, relation })
        table = false
      } else if (sources.length > 0 && path.length === 1) {
        sources[sources.length - 1].ref = path[0]
      }
    }
  }
  return sources
}

// Whether a table is expected at pos, and not a column.
function atTable(doc: Text, scope: Node, pos: number): boolean {
  let listing = false
  for (let n = scope.firstChild; n && n.to < pos; n = n.nextSibling) {
    const word = keyword(doc, n)
    if (word && TABLES.has(word)) listing = true
    else if (word && OTHERS.has(word)) listing = false
  }
  return listing
}

// The statement pos is in, or the one it goes on with after a space.
function start(context: CompletionContext): Node | null {
  const { state, pos } = context
  const tree = syntaxTree(state)
  const node = tree.resolveInner(pos, -1)
  if (node.parent) return node
  const before = tree.topNode.childBefore(pos)
  if (before?.name !== "Statement") return null
  return state.sliceDoc(before.from, before.to).endsWith(";") ? null : before
}

const ident = (name: string) => (needsQuotes(name) ? quoteIdent(name) : name)

export function completeColumns(snapshot: Snapshot, shown: string) {
  return (context: CompletionContext): CompletionResult | null => {
    const { doc } = context.state
    const word = context.matchBefore(/[\w$]+/)
    if (!word && !context.explicit) return null
    const from = word?.from ?? context.pos
    // After a dot lang-sql knows the table. A number is not a name.
    if (/[."\d]/.test(doc.sliceString(from - 1, from + 1))) return null

    const node = start(context)
    if (!node || /Comment|String|QuotedIdentifier/.test(node.name)) return null

    // A subquery also sees the tables of the statement around it.
    const sources: Source[] = []
    let inner = true
    for (let n: Node | null = node; n; n = n.parent) {
      if (n.name !== "Statement" && n.name !== "Parens") continue
      if (inner && atTable(doc, n, from)) return null
      inner = false
      sources.push(...sourcesIn(doc, n, snapshot, shown))
    }

    const times = new Map<string, number>()
    for (const { relation } of sources) {
      for (const { name } of relation.columns) {
        times.set(name, (times.get(name) ?? 0) + 1)
      }
    }
    const options = sources.flatMap(({ ref, relation }) =>
      relation.columns.map(({ name, type }): Completion => {
        // PostgreSQL refuses a bare name that two of the tables have.
        const shared = (times.get(name) ?? 0) > 1
        const apply = shared ? `${ident(ref)}.${ident(name)}` : ident(name)
        return {
          label: name,
          type: "property",
          detail: sources.length > 1 ? `${ref}, ${type}` : type,
          // Before the tables and the keywords.
          boost: 20,
          ...(apply === name ? {} : { apply }),
        }
      }),
    )
    return options.length > 0 ? { from, options, validFor: /^[\w$]*$/ } : null
  }
}
