import {
  AddConnection,
  ListConnections,
  SetActiveConnection,
  UpdateConnection,
} from "../../wailsjs/go/app/ConnectionsAPI"
import type { model } from "../../wailsjs/go/models"
import { call } from "./call"

export function list(): Promise<Array<model.Connection>> {
  return call(() => ListConnections())
}

// The password goes to the keychain on the Go side and is never part of c.
export function add(c: model.Connection, password: string): Promise<void> {
  return call(() => AddConnection(c, password))
}

export function update(c: model.Connection, password: string): Promise<void> {
  return call(() => UpdateConnection(c, password))
}

export function setActive(c: model.Connection): Promise<void> {
  return call(() => SetActiveConnection(c))
}
