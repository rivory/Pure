import type { model, query, schema } from "../../wailsjs/go/models"

export { model } from "../../wailsjs/go/models"

export type Connection = model.Connection
export type Database = model.Database
export type QueryRequest = query.Request
export type QueryResult = query.Result
export type StatementResult = query.StatementResult
export type ResultSet = query.ResultSet
export type ResultPage = query.Page
export type TableInfo = schema.TableInfo
