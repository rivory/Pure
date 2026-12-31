import {
  AddConnection,
  ChooseCertificate,
  Connect,
  DeleteConnection,
  DescribeCertificate,
  DuplicateConnection,
  KeychainAvailable,
  ListConnections,
  SetActiveConnection,
  TestConnection,
  UpdateConnection,
} from "../../wailsjs/go/app/ConnectionsAPI"
import type { model } from "../../wailsjs/go/models"
import { call } from "./call"

export function list(): Promise<Array<model.Connection>> {
  return call(() => ListConnections())
}

// The password is never part of c. With c.savePassword it goes to the keychain
// on the Go side, and it is kept for this session either way. The result is the
// saved connection (with its uuid), whose savePassword is false on a computer
// without a keychain.
export function add(
  c: model.Connection,
  password: string,
): Promise<model.Connection> {
  return call(() => AddConnection(c, password))
}

export function update(c: model.Connection, password: string): Promise<void> {
  return call(() => UpdateConnection(c, password))
}

export function setActive(c: model.Connection): Promise<void> {
  return call(() => SetActiveConnection(c))
}

// Activates a saved connection with a password typed for it: after a
// PASSWORD_REQUIRED error, or to retry after AUTH_FAILED. The uuid arrives from
// Go as a string, although the generated type says number[]. Call it once at a
// time: two calls at once finish in order and the last one wins.
export function connect(uuid: string, password: string): Promise<void> {
  return call(() => Connect(uuid, password))
}

// Whether this computer keeps passwords across runs. When it does not, offer no
// "save password".
export function keychainAvailable(): Promise<boolean> {
  return call(() => KeychainAvailable())
}

// Removes a saved connection with its saved password and its open pools. If it
// was the active one, the backend has none afterwards. An unknown uuid is a
// NOT_FOUND error.
export function remove(uuid: string): Promise<void> {
  return call(() => DeleteConnection(uuid))
}

// Saves a copy of a connection, named "X copy", and returns it. Go copies the
// password: it never comes here.
export function duplicate(uuid: string): Promise<model.Connection> {
  return call(() => DuplicateConnection(uuid))
}

// Checks that the server accepts a saved connection, without activating it.
export function test(uuid: string): Promise<void> {
  return call(() => TestConnection(uuid))
}

// Opens the file dialog for a root certificate and returns its PEM text, or ""
// if the user cancelled. A file that holds no certificate is a VALIDATION error.
export function chooseCertificate(): Promise<string> {
  return call(() => ChooseCertificate())
}

// The name, issuer and end of validity of each certificate in PEM text.
export function describeCertificate(
  pem: string,
): Promise<Array<model.CertificateInfo>> {
  return call(() => DescribeCertificate(pem))
}
