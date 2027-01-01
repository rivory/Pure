import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import type { Extension } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { tags } from "@lezer/highlight"

// The editor in the design tokens: the page's own background, the app's
// monospace font, and three colours (keywords, values, comments). The tokens
// follow the theme; `dark` is for the parts CodeMirror draws itself.

const colors = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.operatorKeyword, tags.typeName],
    color: "var(--ps-link)",
  },
  {
    tag: [tags.string, tags.number, tags.bool, tags.null],
    color: "var(--ps-warn)",
  },
  { tag: tags.comment, color: "var(--ps-muted)" },
  // A quoted name is a name, not a value.
  { tag: tags.special(tags.string), color: "var(--ps-text)" },
])

const mono = { fontFamily: "var(--ps-mono)" }

function look(dark: boolean): Extension {
  return [
    EditorView.theme(
      {
        "&": { backgroundColor: "var(--ps-bg)", color: "var(--ps-text)" },
        "&.cm-focused": { outline: "none" },
        ".cm-scroller": { ...mono, fontSize: "13px", lineHeight: "22px" },
        ".cm-content": { padding: "10px 0", caretColor: "var(--ps-text)" },
        ".cm-line": { padding: "0 16px 0 4px" },
        ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ps-text)" },
        "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
          {
            backgroundColor:
              "color-mix(in srgb, var(--ps-link) 28%, transparent)",
          },
        ".cm-gutters": {
          backgroundColor: "transparent",
          color: "var(--ps-muted)",
          border: "none",
          paddingLeft: "8px",
        },
        ".cm-activeLine, .cm-activeLineGutter": {
          backgroundColor: "transparent",
        },
        ".cm-activeLineGutter": { color: "var(--ps-text2)" },
        ".cm-placeholder": { color: "var(--ps-muted)" },
        "&.cm-focused .cm-matchingBracket": {
          backgroundColor: "var(--ps-raise)",
          outline: "1px solid var(--ps-edge)",
        },
        ".cm-selectionMatch": { backgroundColor: "var(--ps-raise)" },
        ".cm-tooltip": {
          backgroundColor: "var(--ps-card)",
          color: "var(--ps-text)",
          border: "1px solid var(--ps-line)",
          borderRadius: "8px",
          boxShadow: "var(--ps-shadow)",
          overflow: "hidden",
        },
        ".cm-tooltip.cm-tooltip-autocomplete > ul": {
          ...mono,
          fontSize: "12px",
          padding: "4px",
          maxHeight: "232px",
        },
        ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
          display: "flex",
          alignItems: "center",
          height: "28px",
          padding: "0 8px",
          borderRadius: "6px",
        },
        ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
          backgroundColor: "var(--ps-raise)",
          color: "var(--ps-text)",
        },
        // The words say what each one is; the library's icons are emoji.
        ".cm-completionIcon": { display: "none" },
        ".cm-completionMatchedText": {
          textDecoration: "none",
          color: "var(--ps-link)",
        },
        ".cm-completionDetail": {
          marginLeft: "auto",
          paddingLeft: "24px",
          fontStyle: "normal",
          color: "var(--ps-muted)",
        },
        ".cm-panels": {
          backgroundColor: "var(--ps-side)",
          color: "var(--ps-text)",
          borderColor: "var(--ps-line)",
        },
      },
      { dark },
    ),
    syntaxHighlighting(colors),
  ]
}

export const editorTheme = { dark: look(true), light: look(false) }
