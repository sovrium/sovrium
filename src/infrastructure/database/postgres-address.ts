/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The address of the PostgreSQL database Sovrium's own connection opens, written
 * for the programs a backup and a restore start on it.
 *
 * `DATABASE_URL` may leave parts out, and the environment completes them: the
 * server, the port, the role, the password, and the database, which `PGDATABASE`
 * names even when the address has one. Sovrium's connection and the PostgreSQL
 * programs do not complete an address the same way. So the parts are read from
 * the options that connection resolved, and written out whole: nothing is left for
 * a program to complete, and its encryption is never weaker than that connection's.
 */

import { basename, dirname } from 'node:path'
import { withoutPasswordOf } from '@/domain/kernel/sanitize/redact-connection-url'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { wholePathOf } from '@/infrastructure/process/started-program'
import type { PostgresAddressProblem } from '@/application/ports/services/backup-workspace'
import type { PostgresNames } from '@/application/ports/services/restore-progress'

/**
 * The parameters of an address that are not passed on: the ones that name a server, a
 * role or a database are read from the options, and a key's passphrase is given to no
 * program ({@link addressProblem}).
 */
const NOT_PASSED_ON: ReadonlySet<string> = new Set([
  'host',
  'hostaddr',
  'port',
  'user',
  'username',
  'password',
  'dbname',
  'database',
  'path',
  'socket',
  'service',
  'servicefile',
  'target_session_attrs',
  'load_balance_hosts',
  'sslpassword',
])

/** The parameters whose value is a file, which may count from the caller's folder. */
const PATH_PARAMETERS: ReadonlySet<string> = new Set([
  'sslcert',
  'sslkey',
  'sslrootcert',
  'sslcrl',
  'sslcrldir',
  'passfile',
])

/** The address of one database, for the programs started on it. */
export interface PostgresAddress {
  /** With no password, for an argument list, which any user of the machine can read. */
  readonly address: string
  /** The password on its own, for the program's environment; `undefined` when there is none. */
  readonly password: string | undefined
  /** With its password, for the environment of Sovrium's own child. */
  readonly whole: string
}

/** What a connection resolved, of which only these parts are read. */
interface ResolvedOptions {
  readonly hostname?: string
  readonly port?: number | string
  readonly username?: string
  readonly password?: unknown
  readonly database?: string
  /** The file of a local socket, when the server is reached through one. */
  readonly path?: string
  /** How the connection is encrypted: a place in {@link SSL_MODES}. */
  readonly sslMode?: number
  /** What the session starts with: names and values in turn, each ended by a NUL. */
  readonly query?: string
}

/** The names PostgreSQL gives to the ways of encrypting a connection, the weakest first. */
const SSL_MODES = ['disable', 'prefer', 'require', 'verify-ca', 'verify-full'] as const

/** The options Sovrium's connection to `databaseUrl` would use; it is never opened. */
const resolvedOptions = (databaseUrl: string): ResolvedOptions => {
  const sql = new Bun.SQL(databaseUrl, { max: 1, adapter: 'postgres' })
  const options = sql.options as ResolvedOptions
  void sql.close({ timeout: 0 })
  return options
}

/** A server's name as an address holds it: one that has colons is written between brackets. */
const hostOf = (hostname: string): string =>
  hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname

/** The port the name of a socket file carries; `undefined` for another name than PostgreSQL's. */
const portOfSocket = (path: string): string | undefined =>
  /^\.s\.PGSQL\.(\d+)$/.exec(basename(path))?.[1]

/**
 * The server, as the start of an address holds it, and as its `host` parameter when
 * it only fits there: the folder of a local socket, or a numbered server with its zone.
 */
const serverOf = ({ hostname = 'localhost', port = 5432, path }: ResolvedOptions) => {
  if (path !== undefined) {
    return { server: `${hostOf(hostname)}:${portOfSocket(path) ?? port}`, host: dirname(path) }
  }
  return hostname.includes('%')
    ? { server: `localhost:${port}`, host: hostname }
    : { server: `${hostOf(hostname)}:${port}`, host: undefined }
}

/** The database of the session: the one it starts with, when the address names one there. */
const databaseOf = ({ database = '', query = '' }: ResolvedOptions): string => {
  const started = query.split('\0')
  const at = started.findIndex((part, place) => place % 2 === 0 && part === 'database')
  return at === -1 ? database : (started[at + 1] ?? database)
}

type Parameters = readonly (readonly [name: string, value: string])[]

/**
 * The parameters of the address, once for each time it holds one. Sovrium's
 * connection reads their names whatever the letter case, except `database`: any other
 * spelling of it is a setting PostgreSQL refuses, and stays as it is written.
 */
const parametersOf = (databaseUrl: string): Parameters => {
  // An address may name no server before its path. One stands in, or it cannot be read.
  const read =
    parseUrl(databaseUrl) ??
    parseUrl(databaseUrl.replace(/^([^:/?#]+:\/\/(?:[^/?#]*@)?)(?=[:/?#]|$)/, '$1localhost'))
  return [...(read?.searchParams ?? [])].map(([name, value]) => {
    const lower = name.toLowerCase()
    return [lower === 'database' ? name : lower, value]
  })
}

/**
 * The parameters of the address that say how to connect, their files written whole,
 * with the encryption the connection resolved, which the environment may have asked
 * for. It is written last: the last one counts.
 */
const connectionParameters = (databaseUrl: string, { sslMode = 0 }: ResolvedOptions) => {
  const written = parametersOf(databaseUrl)
    .filter(([name]) => !NOT_PASSED_ON.has(name))
    .map(([name, value]) => [name, PATH_PARAMETERS.has(name) ? wholePathOf(name, value) : value])
  const mode = SSL_MODES[sslMode]
  return mode === undefined || mode === 'disable'
    ? written
    : [...written.filter(([name]) => name !== 'sslmode'), ['sslmode', mode]]
}

/** What follows the role: the server, the database and how to connect. */
const placeOf = (databaseUrl: string, options: ResolvedOptions): string => {
  const { server, host } = serverOf(options)
  const parameters = [
    ...(host === undefined ? [] : [['host', host]]),
    ...connectionParameters(databaseUrl, options),
  ]
    // Not a form: a space is `%20`, since the PostgreSQL programs read a `+` as itself.
    .map((parameter) => parameter.map(encodeURIComponent).join('='))
    .join('&')
  const database = encodeURIComponent(databaseOf(options))
  return `${server}/${database}${parameters === '' ? '' : `?${parameters}`}`
}

/**
 * What the PostgreSQL programs cannot be given of `databaseUrl`: a socket file with
 * another name than the one they look for in a folder, or the passphrase of a key,
 * which they read in an argument alone. `undefined` when there is nothing, and for an
 * address no connection can be made from, which fails where it is opened.
 */
export const addressProblem = (databaseUrl: string): PostgresAddressProblem | undefined => {
  try {
    const { path } = resolvedOptions(databaseUrl)
    if (path !== undefined && portOfSocket(path) === undefined) {
      return { kind: 'socket-name', file: basename(path) }
    }
  } catch {
    return undefined
  }
  const holdsPassphrase = parametersOf(databaseUrl).some(
    ([name, value]) => name === 'sslpassword' && value !== ''
  )
  return holdsPassphrase ? { kind: 'key-passphrase' } : undefined
}

/** The address of the database Sovrium opens at `databaseUrl`; throws when that is not one. */
export const openedPostgresAddress = (databaseUrl: string): PostgresAddress => {
  const options = resolvedOptions(databaseUrl)
  const { username = '', password } = options
  const role = encodeURIComponent(username)
  const place = placeOf(databaseUrl, options)
  const address = `postgres://${role}@${place}`
  return typeof password === 'string' && password !== ''
    ? { address, password, whole: `postgres://${role}:${encodeURIComponent(password)}@${place}` }
    : { address, password: undefined, whole: address }
}

/** The database Sovrium opens at `databaseUrl` and the role it signs in with; throws when that is not one. */
export const openedPostgresNames = (databaseUrl: string): PostgresNames => {
  const options = resolvedOptions(databaseUrl)
  return { database: databaseOf(options), role: options.username ?? '' }
}

/** Mask the password of the database Sovrium opens at `databaseUrl` in `text`, wherever it came from. */
export const withoutOpenedPassword = (databaseUrl: string, text: string): string => {
  const shown = withoutPasswordOf(databaseUrl, text)
  if (!/^postgres(?:ql)?:/i.test(databaseUrl)) return shown
  try {
    return withoutPasswordOf(openedPostgresAddress(databaseUrl).whole, shown)
  } catch {
    // Not an address a connection can be made from: only what is written in it can be masked.
    return shown
  }
}
