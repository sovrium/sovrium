/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The test's database, LENT by a fixture that starts an engine of its own.
 *
 * `executeQuery`, the auth helpers and `startServerWithSchema` find THE test's database
 * through three `testInfo` fields. A fixture that spawns its own engine
 * (`startDesktopEngine`, `startReloadableServer`) points them at that engine's database
 * so a spec can read what it wrote. Set for good, they would leak: once the fixture's
 * engine is gone, or when the test later starts a default server, they would still name
 * the fixture's database, and a later `createAuthenticatedAdmin` would write the role
 * into the wrong one.
 *
 * So the fields are lent, never set:
 *
 * - by default only while no `startServerWithSchema` server runs (`_serverUrl` unset):
 *   once one does, its database stays the test's. A desktop engine lends this way: a
 *   spec reaches it through its URL. A reloadable server lends `overServer`: a spec
 *   that starts one after a default server seeds and reads the reloadable server's
 *   database;
 * - a later loan takes over from an earlier one (each puts back exactly what it
 *   found), so the last fixture engine started is the one `executeQuery` reads;
 * - the loan ends when `startServerWithSchema` boots (it calls
 *   {@link releaseDatabase} before it provisions), when a later loan takes
 *   over, or at the lending fixture's teardown, through the function
 *   {@link lendDatabase} returned, which ends that loan only: a fixture
 *   torn down while a later loan is current leaves it in place.
 */

import type { TestInfo } from '@playwright/test'

/**
 * The `testInfo` fields through which `executeQuery`, the auth helpers and
 * `startServerWithSchema` find THE test's database.
 */
const DATABASE_FIELDS = ['_databaseEngine', '_sqliteDbPath', '_testDatabaseName'] as const

/** The hook that ends the current loan. `startServerWithSchema` calls it. */
export const RELEASE_DATABASE_FIELD = '_releaseLentDatabase'

type TestInfoFields = Record<string, unknown>

/** End the current loan, if any, putting back what the fields held before it. */
export const releaseDatabase = (testInfo: TestInfo): void => {
  const release = (testInfo as unknown as TestInfoFields)[RELEASE_DATABASE_FIELD]
  if (typeof release === 'function') (release as () => void)()
}

/**
 * Lend a fixture engine's database to the test: a SQLite file, or a PostgreSQL
 * database by name. Does nothing while a `startServerWithSchema` server runs,
 * unless `overServer`. Returns the function that ends this loan, and only this
 * one; call it at the fixture's teardown.
 */
export const lendDatabase = (
  testInfo: TestInfo,
  database: { readonly name?: string; readonly sqlitePath?: string },
  options: { readonly overServer?: boolean } = {}
): (() => void) => {
  const fields = testInfo as unknown as TestInfoFields
  if (fields._serverUrl !== undefined && options.overServer !== true) return () => {}
  releaseDatabase(testInfo)
  const before = DATABASE_FIELDS.map((key) => [key, key in fields, fields[key]] as const)
  const lent: Record<(typeof DATABASE_FIELDS)[number], string | undefined> =
    database.sqlitePath !== undefined
      ? {
          _databaseEngine: 'sqlite',
          _sqliteDbPath: database.sqlitePath,
          _testDatabaseName: undefined,
        }
      : {
          _databaseEngine: undefined,
          _sqliteDbPath: undefined,
          _testDatabaseName: database.name,
        }
  for (const key of DATABASE_FIELDS) {
    if (lent[key] === undefined) delete fields[key]
    else fields[key] = lent[key]
  }
  const release = (): void => {
    if (fields[RELEASE_DATABASE_FIELD] !== release) return
    for (const [key, had, value] of before) {
      if (had) fields[key] = value
      else delete fields[key]
    }
    delete fields[RELEASE_DATABASE_FIELD]
  }
  fields[RELEASE_DATABASE_FIELD] = release
  return release
}
