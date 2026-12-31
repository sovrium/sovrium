/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** What the specs of `sovrium migrate` share: one database per engine, reached through the CLI's own env. */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SqliteTestManager } from '@/specs/fixtures/database'
import {
  createEmptyDatabase,
  dropReleasedBaseline,
  queryBaseline,
} from '@/specs/helpers/released-baseline'

/** Every stdout line that mentions `name` — what a plan says about one relation. */
export const linesNaming = (stdout: string, name: string): readonly string[] =>
  stdout.split('\n').filter((line) => line.includes(name))

export const migrateEnv = (databaseUrl: string): Record<string, string> => ({
  DATABASE_URL: databaseUrl,
  AUTH_SECRET: 'spec-auth-secret-spec-auth-secret-000000',
  BASE_URL: 'http://localhost:3000',
})

/**
 * One database for one engine, reached only through the CLI's own env: a fresh
 * Postgres database, or a SQLite file in a scratch directory. `firstRow` reads the
 * first row a statement returns, on either engine.
 */
export interface MigrateWorkspace {
  readonly dialect: 'sqlite' | 'postgres'
  readonly env: Record<string, string>
  readonly firstRow: (sql: string) => Promise<Record<string, unknown> | undefined>
  readonly dispose: () => Promise<void>
}

/** A database the app reaches as a user of its own, who owns it and is no superuser. */
export interface OwnUserWorkspace extends MigrateWorkspace {
  /** Run a statement as that user, where `firstRow` runs one as the superuser. */
  readonly asTheAppsUser: (sql: string) => Promise<void>
}

/**
 * A fresh PostgreSQL database owned by a user made for it. A row-level security
 * policy hides no record from a superuser, whom the other workspaces connect as.
 * Disposing of it drops the database, then the user.
 */
export const openWorkspaceWithItsOwnUser = async (): Promise<OwnUserWorkspace> => {
  const databaseUrl = await createEmptyDatabase()
  const user = `spec_app_${Math.random().toString(36).slice(2, 10)}`
  await queryBaseline(databaseUrl, `CREATE ROLE ${user} LOGIN PASSWORD 'spec'`)
  await queryBaseline(
    databaseUrl,
    `ALTER DATABASE "${new URL(databaseUrl).pathname.slice(1)}" OWNER TO ${user}`
  )
  await queryBaseline(databaseUrl, `ALTER SCHEMA public OWNER TO ${user}`)
  const appUrl = new URL(databaseUrl)
  appUrl.username = user
  appUrl.password = 'spec'
  const adminUrl = new URL(databaseUrl)
  adminUrl.pathname = '/postgres'
  return {
    dialect: 'postgres',
    env: migrateEnv(appUrl.toString()),
    firstRow: (sql) => queryBaseline<Record<string, unknown> | undefined>(databaseUrl, sql),
    asTheAppsUser: async (sql) => {
      await queryBaseline(appUrl.toString(), sql)
    },
    dispose: async () => {
      await dropReleasedBaseline(databaseUrl)
      await queryBaseline(adminUrl.toString(), `DROP ROLE IF EXISTS ${user}`)
    },
  }
}

export const openWorkspace = async (dialect: 'sqlite' | 'postgres'): Promise<MigrateWorkspace> => {
  if (dialect === 'postgres') {
    const databaseUrl = await createEmptyDatabase()
    return {
      dialect,
      env: migrateEnv(databaseUrl),
      firstRow: (sql) => queryBaseline<Record<string, unknown> | undefined>(databaseUrl, sql),
      dispose: () => dropReleasedBaseline(databaseUrl),
    }
  }
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-migrate-unique-'))
  const sqlite = new SqliteTestManager(join(dir, 'app.db'))
  return {
    dialect,
    env: {
      ...migrateEnv(`file:${sqlite.path}`),
      SOVRIUM_DATA_DIR: dir,
    },
    firstRow: async (sql) => (await sqlite.executeQuery(sql)).rows[0],
    dispose: () => rm(dir, { recursive: true, force: true }),
  }
}
