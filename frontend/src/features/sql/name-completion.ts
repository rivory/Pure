import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from "@codemirror/autocomplete"
import type { Relation, Snapshot } from "@/api"
import { quoteIdent } from "@/features/schema/tree-rows"
import { findRelation, readName, sourcesAt, start } from "./column-completion"
import { needsQuotes } from "./schema-namespace"

// The names the editor completes: the schemas, the tables of the schema the
// sidebar shows, the aliases of the statement, and what comes after a dot.
//
// lang-sql can do this from a list of all the names. It compares every table
// with every other one to build it, each time a tab opens and each time the
// schema is read: with 10,000 tables in a schema the window stood still for about
// a second. Here a list is made when it is first asked for, in one pass.

function option(name: string, type: string, detail?: string): Completion {
  return {
    label: name,
    type,
    detail,
    ...(needsQuotes(name) ? { apply: quoteIdent(name) } : {}),
  }
}

const tableOption = (rel: Relation): Completion => ({
  ...option(rel.name, "type", rel.kind),
  // Partitions come after the tables they are part of.
  ...(rel.parent ? { boost: -1 } : {}),
})

// The names before a dot, at the end of a text: "shop.", or "public"."User".
const PATH = /(?:(?:"(?:[^"]|"")+"|[\p{L}\p{N}_$]+)\.)+$/u
const NAME = /"(?:[^"]|"")+"|[\p{L}\p{N}_$]+/gu

export function completeNames(snapshot: Snapshot, shown: string) {
  // The system schemas are left out, except the one the sidebar shows.
  const schemas = snapshot.schemas.filter((s) => !s.system || s.name === shown)

  const made = new Map<string, Completion[]>()
  const tablesOf = (schema: string) => {
    let options = made.get(schema)
    if (!options) {
      const node = schemas.find((s) => s.name === schema)
      options = (node?.relations ?? []).map(tableOption)
      made.set(schema, options)
    }
    return options
  }
  let first: Completion[] | undefined
  const withoutDot = () => {
    if (!first) {
      const tables = tablesOf(shown)
      const names = new Set(tables.map((t) => t.label))
      first = [
        ...schemas
          .filter((s) => !names.has(s.name))
          .map((s) => option(s.name, "namespace", "schema")),
        ...tables,
      ]
    }
    return first
  }

  return (context: CompletionContext): CompletionResult | null => {
    const { state, pos } = context
    const node = start(context)
    if (node && /Comment|String/.test(node.name)) return null
    const typed = !!node && /^(QuotedI|I)dentifier$|^Keyword$/.test(node.name)
    // start() gives the statement before a space, which ends before pos.
    const from = typed && node.to >= pos ? node.from : pos
    const line = state.doc.lineAt(from)
    const before = state.sliceDoc(Math.max(line.from, from - 300), from)
    const path = PATH.exec(before)?.[0].match(NAME) ?? []
    if (from === pos && path.length === 0 && !context.explicit) return null

    const sources = node ? sourcesAt(state.doc, node, snapshot, shown) : []
    let options: Completion[]
    if (path.length === 0) {
      const aliases = sources.filter((s) => s.aliased)
      options = [
        ...withoutDot(),
        ...aliases.map((s): Completion => ({ label: s.ref, type: "constant" })),
      ]
    } else {
      const names = path.map(readName)
      // "from shop." is a schema so far, and not a table called shop.
      const source =
        names.length === 1
          ? sources.find((s) => s.ref === names[0] && (s.aliased || s.relation))
          : undefined
      options = source ? [] : names.length === 1 ? tablesOf(names[0]) : []
      if (options.length === 0) {
        const relation = source
          ? source.relation
          : findRelation(snapshot, shown, names)
        options = (relation?.columns ?? []).map((c) =>
          option(c.name, "property", c.type),
        )
      }
      if (options.length === 0) return null
    }

    if (typed && from < pos && node.name === "QuotedIdentifier") {
      return {
        from,
        // The editor closes a quote as soon as it is typed.
        to: state.sliceDoc(pos, pos + 1) === '"' ? pos + 1 : undefined,
        options: options.map((o) => ({
          ...o,
          label: quoteIdent(o.label),
          apply: undefined,
        })),
        validFor: /^"?\w*"?$/,
      }
    }
    return { from, options, validFor: /^\w*$/ }
  }
}
