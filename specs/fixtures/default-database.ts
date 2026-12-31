/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The database a test gets when it names none, and the line saying which one a
 * server really started on.
 *
 * The harness default is PostgreSQL. `E2E_DATABASE=sqlite` moves it to a
 * per-test SQLite file for one targeted run (`scripts/lib/e2e-database.ts`):
 * `startServerWithSchema`, the other starters that provision a database,
 * `executeQuery` before any server, the auth helpers and the seed helpers'
 * `dialect` all ask this module. A call that names its database
 * (`databaseEngine`, `rawDatabaseUrl`, `database.url`, `useDatabase: false`,
 * `env.DATABASE_URL`) keeps it. Unset, every answer here is the one the harness
 * gives without it.
 */

import { test, type TestInfo } from '@playwright/test'
import { requestedE2eDatabase } from '../../scripts/lib/e2e-database'
import { generateSqliteFilePath } from './database'
import { engineOfDatabaseUrl } from './inprocess-engine-binding'
import type { DatabaseDialect } from './dialect-parameterize'

/** The `testInfo` fields that carry the test's database (`./database-loan`). */
interface DatabaseFields {
  _databaseEngine?: string
  _sqliteDbPath?: string
  _testDatabaseName?: string
}

const fieldsOf = (testInfo: Pick<TestInfo, 'workerIndex'>): DatabaseFields =>
  testInfo as unknown as DatabaseFields

type Env = Readonly<Record<string, string | undefined>>

/**
 * Whether the test's database is SQLite: the one its last server (or a lent
 * engine) recorded, else, before anything is provisioned, the requested default.
 */
export const runsOnSqlite = (
  testInfo: Pick<TestInfo, 'workerIndex'>,
  env: Env = process.env
): boolean => {
  const fields = fieldsOf(testInfo)
  if (fields._databaseEngine === 'sqlite') return true
  return fields._testDatabaseName === undefined && requestedE2eDatabase(env) === 'sqlite'
}

/** The boot options through which a spec names its own database. */
export interface DatabaseChoice {
  readonly databaseEngine?: DatabaseDialect
  readonly useDatabase?: boolean
  readonly rawDatabaseUrl?: string
  readonly database?: { readonly url?: string }
  readonly env?: Readonly<Record<string, string>>
}

/**
 * The engine this boot runs on: the one it names, else the test's, else the
 * requested default. `undefined` is the harness's own default path. Call it once
 * a loan is released and `freshDatabase` has forgotten the previous database.
 */
export const bootEngine = (
  testInfo: Pick<TestInfo, 'workerIndex'>,
  options: DatabaseChoice | undefined,
  env: Env = process.env
): DatabaseDialect | undefined => {
  if (options?.databaseEngine !== undefined) return options.databaseEngine
  const namesOne =
    options?.useDatabase === false ||
    options?.rawDatabaseUrl !== undefined ||
    Boolean(options?.database?.url) ||
    options?.env?.['DATABASE_URL'] !== undefined
  if (namesOne || requestedE2eDatabase(env) !== 'sqlite') return undefined
  return runsOnSqlite(testInfo, env) ? 'sqlite' : undefined
}

/** The test's SQLite file, allocated and recorded on first use. */
export const useSqliteFile = (testInfo: Pick<TestInfo, 'workerIndex'>): string => {
  const fields = fieldsOf(testInfo)
  fields._sqliteDbPath ??= generateSqliteFilePath(testInfo)
  fields._databaseEngine = 'sqlite'
  return fields._sqliteDbPath
}

/** The running test, or `undefined` outside one (a unit test of a helper). */
const currentTest = (): TestInfo | undefined => {
  try {
    return test.info()
  } catch {
    return undefined
  }
}

/**
 * The engine the running test is on, read off the same marker `executeQuery`
 * dispatches on. Reading it rather than taking a parameter means a caller
 * cannot name one engine while `executeQuery` talks to the other.
 */
export const activeDialect = (): DatabaseDialect => {
  const running = currentTest()
  return running !== undefined && runsOnSqlite(running) ? 'sqlite' : 'postgres'
}

/** What a seed or read helper's `dialect` is when the caller passes none. */
export const defaultDialect = (): DatabaseDialect =>
  requestedE2eDatabase(process.env) === undefined ? 'postgres' : activeDialect()

/** The line for a server that was handed `databaseUrl`, credentials left out. */
export const startedDatabaseLine = (databaseUrl: string | undefined, title: string): string => {
  const engine = engineOfDatabaseUrl(databaseUrl)
  const where =
    engine === 'postgres'
      ? new URL(databaseUrl ?? '').pathname.slice(1)
      : databaseUrl || 'the default file of its data directory'
  return `[e2e-database] server started on ${engine} (${where}) in "${title}"`
}

/**
 * With `E2E_DATABASE` set, say which database a server that is now up runs on.
 * `databaseUrl` is the `DATABASE_URL` that server was handed, never the variable,
 * so a spec that kept its own database shows here.
 */
export const announceStartedDatabase = (databaseUrl: string | undefined): void => {
  if (requestedE2eDatabase(process.env) === undefined) return
  console.log(startedDatabaseLine(databaseUrl, currentTest()?.title ?? 'no test'))
}
