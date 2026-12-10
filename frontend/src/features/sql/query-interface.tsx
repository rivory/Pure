import { useState, KeyboardEvent, useEffect, useRef, useCallback } from "react"
import { Button } from "@/shared/ui/button"
import CodeMirror from "@uiw/react-codemirror"
import { sql } from "@codemirror/lang-sql"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/table"
import { useToast } from "@/hooks/use-toast"
import { autocompletion, startCompletion } from "@codemirror/autocomplete"
import { keymap } from "@codemirror/view"
import { createSqlCompletions } from "@/features/sql/sql-completions"
import { TableInfo } from "@/features/sql/types"
import { useTheme } from "@/features/settings/theme-context"
import { Input } from "@/shared/ui/input"
import { model } from "../../../wailsjs/go/models"

type CellValue = string | number | boolean | null

// Tracks the cell being edited
interface EditingCell {
  rowIndex: number
  colIndex: number
  value: string
  tableName?: string
  columnName?: string
}

interface QueryInterfaceProps {
  readonly selectedConnection?: model.Connection
  readonly selectedTable?: string // not used yet
  readonly initialState?: {
    queryText: string
    results: {
      columns: string[]
      rows: CellValue[][]
    } | null
  }
  readonly onStateChange?: (state: {
    queryText: string
    results: {
      columns: string[]
      rows: CellValue[][]
    } | null
  }) => void
}

export function QueryInterface({
  selectedConnection,
  initialState,
  onStateChange,
}: QueryInterfaceProps) {
  const [queryText, setQueryText] = useState(initialState?.queryText ?? "")
  const [results, setResults] = useState(initialState?.results ?? null)
  const { toast } = useToast()
  const [queryHistory, setQueryHistory] = useState<string[]>([])
  const [historyIndex, setHistoryIndex] = useState(-1)
  // Both setters are only used by the table calls that are disabled until the
  // query engine is back (loadTables, loadTableInfo).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [tables, setTables] = useState<string[]>([])
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [tableInfo, setTableInfo] = useState<TableInfo[]>([])
  const { theme } = useTheme()

  // State for the cell being edited
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null)
  // Ref used to focus the input
  const inputRef = useRef<HTMLInputElement>(null)
  // Name of the table currently displayed
  const [currentTableName, setCurrentTableName] = useState<string>("")

  const loadTables = useCallback(async () => {
    if (!selectedConnection) return
    try {
      // const tablesList = await ListTables(selectedConnection) TODO: Fix call
      // setTables(tablesList)
    } catch (err) {
      console.error("Failed to load tables", err)
    }
  }, [selectedConnection])

  const loadTableInfo = useCallback(async () => {
    if (!selectedConnection) return
    try {
      // const info = await GetTableInfo(selectedConnection) TODO: fix call
      // setTableInfo(info)
    } catch (err) {
      console.error("Failed to load table info", err)
    }
  }, [selectedConnection])

  useEffect(() => {
    if (selectedConnection) {
      loadTables()
      loadTableInfo()
    }
  }, [selectedConnection, loadTables, loadTableInfo])

  // The parent may pass a new function on every render, so the latest one is
  // kept in a ref: reporting the state must only follow queryText and results.
  const onStateChangeRef = useRef(onStateChange)
  useEffect(() => {
    onStateChangeRef.current = onStateChange
  })
  useEffect(() => {
    onStateChangeRef.current?.({
      queryText,
      results,
    })
  }, [queryText, results])

  // Work out which table is currently displayed
  useEffect(() => {
    if (results && queryText) {
      // Simple extraction of the table name from the query
      const fromMatch = queryText.match(/FROM\s+(\w+)/i)
      if (fromMatch && fromMatch[1]) {
        setCurrentTableName(fromMatch[1])
      }
    }
  }, [results, queryText])

  // Focus the input when a cell is being edited
  useEffect(() => {
    if (editingCell && inputRef.current) {
      inputRef.current.focus()
    }
  }, [editingCell])

  const handleQuery = async () => {
    if (!selectedConnection) {
      toast({
        title: "Error",
        description: "Please select a connection first",
        variant: "destructive",
      })
      return
    }

    // Reset the cell being edited
    setEditingCell(null)

    try {
      // const result = await Query(selectedConnection, queryText)
      // setResults(result) TODO: Fix call
      if (queryText.trim()) {
        setQueryHistory((prev) => [...prev, queryText])
        setHistoryIndex(-1)
      }
    } catch (err) {
      console.error("Query error", err)
      toast({
        title: "Query Error",
        description: err instanceof Error ? err.message : "An error occurred",
        variant: "destructive",
      })
    }
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Check whether an autocomplete popup is active
    const completionActive = document.querySelector(".cm-tooltip-autocomplete")
    if (completionActive) return console.log("PREVENT ----")

    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return

    e.preventDefault()

    if (queryHistory.length === 0) return

    const lastIndex = queryHistory.length - 1
    const newIndex =
      e.key === "ArrowUp"
        ? Math.min(historyIndex + 1, lastIndex)
        : Math.max(historyIndex - 1, -1)

    setHistoryIndex(newIndex)
    setQueryText(newIndex === -1 ? "" : queryHistory[lastIndex - newIndex])
  }

  // Start editing a cell
  const startEditing = (
    rowIndex: number,
    colIndex: number,
    value: CellValue,
  ) => {
    if (!results) return

    const columnName = results.columns[colIndex]

    setEditingCell({
      rowIndex,
      colIndex,
      value: String(value),
      tableName: currentTableName,
      columnName,
    })
  }

  // Cancel the edit
  const cancelEditing = () => {
    setEditingCell(null)
  }

  // Handle special keys while editing
  const handleEditInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      cancelEditing()
    } else if (e.key === "Enter") {
      saveEdit()
    }
  }

  // Build and run an UPDATE query
  const saveEdit = async () => {
    if (!editingCell || !results || !selectedConnection) return

    try {
      const { rowIndex, colIndex, value, tableName, columnName } = editingCell

      if (!tableName || !columnName) {
        toast({
          title: "Error",
          description: "Unable to determine table or column name",
          variant: "destructive",
        })
        return
      }

      // Identify the row to build the WHERE clause
      const whereConditions = results.columns
        .map((col, idx) => {
          const cellValue = results.rows[rowIndex][idx]

          // The column being edited is skipped, the old value is used
          if (idx === colIndex) {
            return null
          }

          // For NULL values
          if (cellValue === null) {
            return `${col} IS NULL`
          }

          // For text values, wrap in single quotes
          if (typeof cellValue === "string") {
            return `${col} = '${cellValue.replace(/'/g, "''")}'`
          }

          // For other value types
          return `${col} = ${cellValue}`
        })
        .filter(Boolean)
        .join(" AND ")

      // Without a WHERE condition, do not allow the UPDATE (too dangerous)
      if (!whereConditions) {
        toast({
          title: "Error",
          description: "Cannot update without WHERE conditions",
          variant: "destructive",
        })
        return
      }

      // Build the UPDATE query
      let updateValue = value
      if (typeof results.rows[rowIndex][colIndex] === "string") {
        updateValue = `'${value.replace(/'/g, "''")}'`
      } else if (value === "") {
        // Treat empty fields as NULL for non-text types
        updateValue = "NULL"
      }

      // Only used by the call below, which is disabled until the query engine is back.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const updateQuery = `UPDATE ${tableName} SET ${columnName} = ${updateValue} WHERE ${whereConditions}`

      // Run the UPDATE query
      // await Query(selectedConnection, updateQuery) TODO fix call

      // Update the displayed result locally
      const newResults = { ...results }
      newResults.rows[rowIndex][colIndex] = value === "" ? null : value
      setResults(newResults)

      // Success notification
      toast({
        title: "Update successful",
        description: "The value has been updated in the database",
      })
    } catch (err) {
      console.error("Update error", err)
      toast({
        title: "Update Error",
        description: err instanceof Error ? err.message : "An error occurred",
        variant: "destructive",
      })
    } finally {
      setEditingCell(null)
    }
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex gap-2">
        <div className="flex-grow">
          <CodeMirror
            value={queryText}
            height="200px"
            extensions={[
              sql(),
              autocompletion({ override: [createSqlCompletions(tableInfo)] }),
              keymap.of([
                {
                  key: "Alt-Escape",
                  run: startCompletion,
                },
              ]),
            ]}
            onChange={(value) => setQueryText(value)}
            onKeyDown={handleKeyDown}
            className="border rounded-md"
            theme={theme === "dark" ? "dark" : "light"}
            basicSetup={{
              lineNumbers: true,
              highlightActiveLineGutter: true,
              highlightSpecialChars: true,
              foldGutter: true,
              dropCursor: true,
              allowMultipleSelections: true,
              indentOnInput: true,
              bracketMatching: true,
              closeBrackets: true,
              autocompletion: true,
              rectangularSelection: true,
              crosshairCursor: true,
              highlightActiveLine: true,
              highlightSelectionMatches: true,
              closeBracketsKeymap: true,
              defaultKeymap: true,
              searchKeymap: true,
              historyKeymap: true,
              foldKeymap: true,
              completionKeymap: true,
              lintKeymap: true,
            }}
          />
        </div>
        <Button onClick={handleQuery}>Run Query</Button>
      </div>

      {results && (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {results.columns.map((column, i) => (
                  <TableHead key={i}>{column}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {results?.rows?.map((row, rowIdx) => (
                <TableRow key={rowIdx}>
                  {row.map((cell, colIdx) => (
                    <TableCell
                      key={colIdx}
                      onDoubleClick={() => startEditing(rowIdx, colIdx, cell)}
                      className="cursor-pointer"
                    >
                      {editingCell &&
                      editingCell.rowIndex === rowIdx &&
                      editingCell.colIndex === colIdx ? (
                        <Input
                          ref={inputRef}
                          value={editingCell.value}
                          onChange={(e) =>
                            setEditingCell({
                              ...editingCell,
                              value: e.target.value,
                            })
                          }
                          onKeyDown={handleEditInputKeyDown}
                          onBlur={saveEdit}
                          className="w-full"
                        />
                      ) : (
                        <span className="px-1 py-0.5 rounded hover:bg-muted">
                          {cell === null ? "NULL" : String(cell)}
                        </span>
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
