/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the app holds now, for an import that finds its records by name: read
 * from its database, never from the seed files of an earlier import, and
 * never written. An app that has not run yet has no database: it holds
 * nothing, and none is created for asking.
 *
 * In an app serving several customer organisations the rows are those of the
 * one `--organization` names, and of the tables all of them share.
 */

import { existsSync } from 'node:fs'
import { Effect, Layer } from 'effect'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { refuse } from '@/cli/commands/app-prelude'
import { refuseRecordsOfNobody } from '@/cli/commands/import/request'
import {
  belongsToOrganizations,
  servesOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { assetFileName } from '@/domain/models/seed'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { OrganizationRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-repository-live'
import { seededStorageKeyOf } from '@/infrastructure/storage/upload-key'
import { readAccountIndex } from './account-reads'
import { seedDatabase } from './database'
import { seedOrganizationRefusal, seedScopeOf, type SeedScope } from './organization'
import { columnsOf, readTables, type TableReads } from './table-reads'
import type { App } from '@/domain/models/app'
import type { LastImport } from '@/domain/models/import/last-import-service'
import type { MatchDraft } from '@/domain/models/import/match-draft-service'
import type { MatchHeld } from '@/domain/models/import/match-landing-service'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/** The longest text a one-line field stores on PostgreSQL; SQLite sets no limit. */
const POSTGRES_LINE = 255

/** Whether there is a database to read: PostgreSQL, or a SQLite file that exists. */
const hasDatabase = (): boolean => {
  const config = parseDatabaseDialectConfig(process.env)
  return config.dialect === 'postgres' || existsSync(config.path)
}

const accountTable = (kind: 'postgres' | 'sqlite') =>
  kind === 'postgres' ? { schema: 'auth', name: 'user' } : { name: 'auth_user' }

const organizationTable = (kind: 'postgres' | 'sqlite') =>
  kind === 'postgres' ? { schema: 'auth', name: 'organization' } : { name: 'auth_organization' }

/** Whether the app has an organisation open now; none before its database has the table. */
const hasOpenOrganization = async (database: TenantDatabase): Promise<boolean> => {
  if ((await columnsOf(database, organizationTable(database.dialect.kind))).size === 0) return false
  const { total } = await Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* OrganizationRepository
      return yield* repository.listForStaff({ status: 'open', limit: 1, offset: 0 })
    }).pipe(
      Effect.provide(
        Layer.provide(OrganizationRepositoryLive, Layer.succeed(Database, seedDatabase()))
      )
    )
  )
  return total > 0
}

/** Refuse an organisation that takes no record, before anything is read or written. */
const requireOrganization = async (
  app: App,
  organization: string | undefined,
  database: TenantDatabase | undefined
): Promise<void> => {
  if (organization === undefined) return
  const known =
    database !== undefined &&
    (await columnsOf(database, organizationTable(database.dialect.kind))).size > 0
  const refusal =
    known || !servesOrganizations(app)
      ? await seedOrganizationRefusal(app, { tables: [], mode: 'upsert' }, organization)
      : `No organisation has the id ${organization}. \`sovrium organizations list\` prints them.`
  if (refusal !== undefined) refuse(`Error: ${refusal} Nothing was written.`)
}

/** The tables no name may be added to: the ones every customer organisation shares. */
const sharedTablesOf = (app: App): ReadonlySet<string> =>
  new Set(
    servesOrganizations(app)
      ? (app.tables ?? [])
          .map((table) => table.name)
          .filter((table) => !belongsToOrganizations(app, table))
      : []
  )

interface HeldRun {
  readonly organization: string | undefined
  readonly apply: boolean
}

/** The app an import reads, and its database for the organisation the run names, when it has one yet. */
export interface HeldApp {
  readonly app: App
  readonly organization: string | undefined
  readonly scope: SeedScope | undefined
}

/**
 * Open the app an import goes into, refusing a run whose records would be
 * nobody's. A config that only validates once the import is in place has never
 * run: it holds nothing.
 */
export const openHeldApp = async (parsed: unknown, run: HeldRun): Promise<HeldApp | undefined> => {
  if (run.apply) refuseRecordsOfNobody(parsed, run.organization)
  const decoded = decodeAppConfigObject(parsed)
  if (!decoded.valid) return undefined
  const { app } = decoded
  const scope = hasDatabase() ? seedScopeOf(app, run.organization) : undefined
  await requireOrganization(app, run.organization, scope?.database)
  return { app, organization: run.organization, scope }
}

/** The tables a run may read: naming no organisation, only what every one of them shares. */
const readable = (
  { app, organization }: HeldApp,
  reads: ReadonlyMap<string, readonly string[]>
): ReadonlyMap<string, readonly string[]> =>
  new Map(
    [...reads].filter(
      ([table]) => organization !== undefined || !belongsToOrganizations(app, table)
    )
  )

const NOTHING_HELD: TableReads = { rows: new Map(), binned: new Map() }

/** The rows of some tables, for the organisation the run names. */
export const readHeldTables = async (
  held: HeldApp,
  reads: ReadonlyMap<string, readonly string[]>
): Promise<TableReads> =>
  held.scope === undefined ? NOTHING_HELD : readTables(held.app, held.scope, readable(held, reads))

/** The key a file of the seed is stored under, worked out from the folder named after its bytes. */
const fileKeyIn =
  ({ app, organization }: HeldApp): NonNullable<MatchHeld['fileKeyOf']> =>
  ({ table, ...slot }, path) =>
    seededStorageKeyOf({
      ...slot,
      table,
      digest: path.slice(0, path.indexOf('/')),
      filename: assetFileName(path),
      ...(organization !== undefined && belongsToOrganizations(app, table)
        ? { organizationId: organization }
        : {}),
    })

/** Read what a draft asks for, refusing a run that would look a name up in nobody's records. */
export const readMatchHeld = async (
  held: HeldApp | undefined,
  draft: MatchDraft,
  last: LastImport
): Promise<MatchHeld> => {
  const base = {
    zone: instanceZoneId(process.env),
    last,
    ...(parseDatabaseDialectConfig(process.env).dialect === 'postgres'
      ? { maxLineLength: POSTGRES_LINE }
      : {}),
  }
  if (held === undefined) return { ...base, rows: new Map(), closed: new Set() }
  const { app, organization, scope } = held
  if (scope === undefined) return { ...base, rows: new Map(), closed: sharedTablesOf(app) }
  const names = draft.lookedUp.some((table) => belongsToOrganizations(app, table))
  if (organization === undefined && names && (await hasOpenOrganization(scope.database))) {
    refuseRecordsOfNobody(app, undefined)
  }
  const users = await columnsOf(scope.database, accountTable(scope.database.dialect.kind))
  return {
    ...base,
    ...(await readHeldTables(held, draft.reads)),
    closed: sharedTablesOf(app),
    accounts: users.size === 0 ? new Map() : await readAccountIndex(scope.database),
    fileKeyOf: fileKeyIn(held),
    ...(app.languages === undefined ? {} : { language: app.languages.default }),
  }
}
