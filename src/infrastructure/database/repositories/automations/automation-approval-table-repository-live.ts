/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The approval requests raised on whole tables (`props.tables`): the tables
 * each names (`automation_approval_tables`, one row per table, in order), the
 * list a reader of one table sees, and whether a waiting one freezes a table.
 *
 * A table is frozen while a request naming it is `pending`, declares `lock`,
 * and its run waits on it: the same condition the table's lock trigger reads.
 * In an app serving several organisations it freezes the records of the one
 * that asked (`freeze_scope`), unless they share the table.
 * The `freezing` flag only holds the partial unique index (one waiting freeze
 * per table and scope); it is cleared, before a new locking request is stored, on the
 * rows of requests that no longer wait.
 */

import { and, asc, desc, eq, inArray, notExists, or } from 'drizzle-orm'
import {
  AutomationApprovalDatabaseError,
  type AutomationApprovalRepository,
  type TableApprovalListRow,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import { users as usersPg } from '@/infrastructure/auth/better-auth/schema'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationDefinitions as definitionsPg,
  automationRuns as runsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import {
  automationApprovalRequests as approvalsPg,
  automationApprovalTables as tablesPg,
} from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import { users as usersSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/auth-tables'
import {
  automationDefinitions as definitionsSqlite,
  automationRuns as runsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import {
  automationApprovalRequests as approvalsSqlite,
  automationApprovalTables as tablesSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { ownedWithinReach } from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  belongsToTenantTable,
  withinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { HOLDING_RUN_STATUSES, listedStatusOf } from './automation-approval-record-repository-live'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { MembersOverDatabase } from '@/infrastructure/database/drizzle/layer'

const requests = resolveDialectSchema(approvalsPg, approvalsSqlite)
const requestTables = resolveDialectSchema(tablesPg, tablesSqlite)
const runs = resolveDialectSchema(runsPg, runsSqlite)
const definitions = resolveDialectSchema(definitionsPg, definitionsSqlite)
const users = resolveDialectSchema(usersPg, usersSqlite)

const wrap = makeDbWrap((cause) => new AutomationApprovalDatabaseError({ cause }))

/** The status a run waits in while one of its approval requests is pending. */
const WAITING_APPROVAL = 'waiting-approval'

type Members = MembersOverDatabase<typeof AutomationApprovalRepository>

type Db = Readonly<PortableDb> | Readonly<PortableTx>

/**
 * Clear `freezing` on the rows naming one of `names` whose request no longer
 * waits (decided, expired, or its run no longer waiting on it): they freeze
 * nothing, and must not hold the partial unique index a new locking request
 * is inserted under. A request whose run is still raising it (`running`) is
 * kept, so of two raised at the same moment the second always yields.
 */
const closeAbandonedFreezes = async (db: Db, names: readonly string[]): Promise<void> => {
  await db
    .update(requestTables)
    .set({ freezing: false })
    .where(
      and(
        inArray(requestTables.tableName, [...names]),
        eq(requestTables.freezing, true),
        notExists(
          db
            .select({ id: requests.id })
            .from(requests)
            .innerJoin(runs, eq(runs.id, requests.runId))
            .where(
              and(
                eq(requests.id, requestTables.requestId),
                eq(requests.status, 'pending'),
                inArray(runs.status, [...HOLDING_RUN_STATUSES])
              )
            )
        )
      )
    )
}

/** Whose records of `tableName` a request raised here freezes: one organisation's, or all of them (''). */
const freezeScopeOf = (dialect: TenantDialect, tableName: string): string =>
  dialect.reach.kind === 'one' && belongsToTenantTable(dialect, tableName)
    ? dialect.reach.organizationId
    : ''

/**
 * The freezes that already hold what a request raised here would freeze: every
 * one in an app serving no organisations, else those of the same records and
 * those of the whole table.
 */
const freezesAlready = (dialect: TenantDialect, names: readonly string[]) =>
  dialect.reach.kind === 'neutral'
    ? inArray(requestTables.tableName, [...names])
    : or(
        ...names.map((name) =>
          and(
            eq(requestTables.tableName, name),
            inArray(requestTables.freezeScope, ['', freezeScopeOf(dialect, name)])
          )
        )
      )

/** What storing a request's tables answers when a table is already frozen. */
export interface TableFrozen {
  readonly frozen: string
}

/**
 * Store the tables request `requestId` names, in order, inside the caller's
 * transaction. A locking request first clears the abandoned freezes on its
 * tables, then yields to a waiting one: the partial unique index refuses the
 * row, and the answer names the first table already frozen, for the caller to
 * roll back.
 */
export const insertRequestTables = async (
  tx: Readonly<PortableTx>,
  dialect: TenantDialect,
  requestId: string,
  tables: { readonly names: readonly string[]; readonly lock: boolean }
): Promise<TableFrozen | undefined> => {
  if (tables.lock) await closeAbandonedFreezes(tx, tables.names)
  const inserted = await tx
    .insert(requestTables)
    .values(
      tables.names.map((tableName, position) => ({
        requestId,
        position,
        tableName,
        lock: tables.lock,
        freezing: tables.lock,
        freezeScope: freezeScopeOf(dialect, tableName),
      }))
    )
    .onConflictDoNothing()
    .returning({ tableName: requestTables.tableName })
  if (inserted.length === tables.names.length) return undefined
  const stored = new Set(inserted.map((row) => row.tableName))
  return { frozen: tables.names.find((name) => !stored.has(name)) ?? tables.names[0] ?? '' }
}

/** A request as a table's list tells it, before its tables are read. */
interface ListedRequest {
  readonly id: string
  readonly runId: string | null
  readonly runStartedAt: Date | null
  readonly automationName: string
  readonly status: string
  readonly lock: boolean
  readonly message: string | null
  readonly createdAt: Date
  readonly respondedAt: Date | null
  readonly expiresAt: Date | null
  readonly decidedBy: string | null
  readonly runStatus: string
  readonly confidential: boolean
  readonly approvedById: string | null
}

/**
 * A request as a table's list tells it, its status by `listedStatusOf`; it
 * freezes only while it
 * waits, declares the lock, and its run waits on it; a confidential
 * automation's message is withheld.
 */
const listedAsItStands = (row: ListedRequest, tables: readonly string[]): TableApprovalListRow => {
  const { runStatus, confidential, lock, approvedById, expiresAt, ...listed } = row
  const waiting = runStatus === WAITING_APPROVAL
  const status = listedStatusOf({ ...listed, runStatus, approvedById, expiresAt })
  return {
    ...listed,
    status,
    locked: lock && status === 'pending' && waiting,
    message: confidential ? null : listed.message,
    tables,
  }
}

/** Every table each of `requestIds` names, in the order it named them. */
const tablesOfRequests = async (
  db: Db,
  requestIds: readonly string[]
): Promise<ReadonlyMap<string, readonly string[]>> => {
  if (requestIds.length === 0) return new Map()
  const rows = await db
    .select({ requestId: requestTables.requestId, tableName: requestTables.tableName })
    .from(requestTables)
    .where(inArray(requestTables.requestId, [...requestIds]))
    .orderBy(asc(requestTables.requestId), asc(requestTables.position))
  return rows.reduce(
    (byRequest, row) =>
      new Map(byRequest).set(row.requestId, [
        ...(byRequest.get(row.requestId) ?? []),
        row.tableName,
      ]),
    new Map<string, readonly string[]>()
  )
}

/** The members of the repository this module implements. */
export const approvalTableMembers: Pick<Members, 'listTableRequests' | 'frozenTableAmong'> = {
  listTableRequests: (db, dialect) => (table) =>
    withinBoundary(dialect, (limited) =>
      wrap(async (): Promise<readonly TableApprovalListRow[]> => {
        const rows = await db
          .select({
            id: requests.id,
            runId: requests.runId,
            runStartedAt: runs.startedAt,
            automationName: definitions.name,
            status: requests.status,
            lock: requestTables.lock,
            message: requests.message,
            runStatus: runs.status,
            confidential: runs.confidential,
            approvedById: requests.approvedById,
            createdAt: requests.createdAt,
            respondedAt: requests.respondedAt,
            expiresAt: requests.expiresAt,
            decidedBy: users.name,
          })
          .from(requestTables)
          .innerJoin(requests, eq(requests.id, requestTables.requestId))
          .innerJoin(runs, eq(runs.id, requests.runId))
          .innerJoin(definitions, eq(definitions.id, runs.automationId))
          .leftJoin(users, eq(users.id, requests.approvedById))
          .where(
            and(
              eq(requestTables.tableName, table),
              ownedWithinReach(limited, requests.organizationId)
            )
          )
          .orderBy(desc(requests.createdAt), desc(requests.id))
        const tables = await tablesOfRequests(
          db,
          rows.map((row) => row.id)
        )
        return rows.map((row) => listedAsItStands(row, tables.get(row.id) ?? [table]))
      })
    ),

  // A pending request whose run no longer waits on it (cancelled, failed) freezes nothing.
  frozenTableAmong: (db, dialect) => (names) =>
    withinBoundary(dialect, (limited) =>
      wrap(async (): Promise<string | undefined> => {
        if (names.length === 0) return undefined
        const rows = await db
          .select({ tableName: requestTables.tableName })
          .from(requestTables)
          .innerJoin(requests, eq(requests.id, requestTables.requestId))
          .innerJoin(runs, eq(runs.id, requests.runId))
          .where(
            and(
              freezesAlready(limited, names),
              eq(requestTables.lock, true),
              eq(requests.status, 'pending'),
              eq(runs.status, WAITING_APPROVAL)
            )
          )
        const frozen = new Set(rows.map((row) => row.tableName))
        return names.find((name) => frozen.has(name))
      })
    ),
}
