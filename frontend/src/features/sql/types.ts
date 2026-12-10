export interface TableInfo {
  name: string
  columns: string[]
}

export type CellValue = string | number | boolean | null

// What a query returned: column names and rows of cells.
export interface QueryResults {
  columns: string[]
  rows: CellValue[][]
}
