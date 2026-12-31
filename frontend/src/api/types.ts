import type { model, query, schema } from "../../wailsjs/go/models"

export { model } from "../../wailsjs/go/models"

export type Connection = model.Connection
export type QueryRequest = query.Request
export type QueryResult = query.Result
export type StatementResult = query.StatementResult
export type ResultSet = query.ResultSet
export type ResultPage = query.Page
export type Review = query.Review
export type ApplyResult = query.ApplyResult
export type Snapshot = schema.Snapshot
export type SchemaNode = schema.Schema
export type Relation = schema.Relation

export type SavedTab = model.Tab
