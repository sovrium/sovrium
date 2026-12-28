/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ActivityRepository } from '@/application/ports/repositories/analytics/activity-repository'
import { NotFoundError } from '@/domain/errors'
import { filterChangesReadableByAny } from '@/domain/models/app/tables/field-read-filter-service'
import { servedEntryChanges } from '@/domain/models/app/tables/record-version-service'
import { callersOfRow } from '@/domain/models/app/tables/row-read-admission-service'
import { readerRowsOf } from './row-read-admission'
import type { UserMetadataWithImage } from '@/application/ports/contracts/user-metadata'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { ActivityHistoryEntry } from '@/application/ports/repositories/analytics/activity-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { DatabaseError } from '@/domain/errors'
import type { App } from '@/domain/models/app'
import type { PermissionCaller } from '@/domain/models/app/auth/permission-evaluation'

/**
 * Get record history configuration
 */
interface GetRecordHistoryConfig {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly recordId: string
  readonly limit?: number
  readonly offset?: number
  /** `desc` reads newest first; absent (or `asc`) keeps oldest first. */
  readonly sortOrder?: 'asc' | 'desc'
  /** Only the entries whose version carries a name (`?named=true`). */
  readonly named?: boolean
  /** List the record's `share` and `unshare` entries too: an admin-equivalent caller's history. */
  readonly includesShares?: boolean
  /**
   * The app and the caller's role, which decide the fields a history entry may
   * show. A history entry IS the record's values, before and after, so it is
   * projected exactly as a read of the record is — a field the caller cannot
   * read is dropped from both sides.
   */
  readonly app: App
  readonly userRole: string
  /** The caller's groups: a field read grant may name a group. */
  readonly userGroups?: readonly string[]
}

/**
 * Reader-exposed actor shape for a record-history entry.
 *
 * The record-history endpoint (`GET /api/tables/:tableId/records/:recordId/history`)
 * is open to any caller who may read the record, so a `viewer` who can reach
 * the route would otherwise see the email of every actor who touched the
 * record. Drop `email` (B1): the history surface
 * only needs an id + display name + avatar to attribute a change. The shared
 * `UserMetadataWithImage` port keeps email for legit consumers; it is only
 * projected away at this response boundary.
 */
interface HistoryActor {
  readonly id: string
  readonly name: string
  readonly image: string | null | undefined
}

/**
 * Project the full actor metadata down to the reader-safe history actor,
 * dropping `email`.
 */
function toHistoryActor(user: UserMetadataWithImage | undefined): HistoryActor | undefined {
  return user ? { id: user.id, name: user.name, image: user.image } : undefined
}

/** A logged change set as the caller may read it (`filterChangesReadableByAny`). */
type ChangesReader = (changes: unknown) => unknown

/**
 * Every side of a change as a list of the row shows the caller: under her
 * role and each role a grant gives her on that row. A write-only field stays
 * named, masked, as the history recorded it.
 */
const changesReaderOf = (
  config: GetRecordHistoryConfig
): Effect.Effect<ChangesReader, never, DataSourceRepository | OrganizationBoundary> => {
  const { app, tableName } = config
  return recordHistoryCallersProgram(config).pipe(
    Effect.map(
      (callers) => (changes: unknown) =>
        filterChangesReadableByAny({ app, tableName, callers, changes })
    )
  )
}

/**
 * Who a record's history is read as: the caller, then the caller holding each
 * role a record grant gives her on that record, her groups kept. The history
 * shows a field read by any of them, and a restore of a version writes back
 * and names exactly the fields they read whole (`readsWholeByAny`): one read
 * verdict, asked with the same callers.
 */
export const recordHistoryCallersProgram = (
  config: Pick<
    GetRecordHistoryConfig,
    'app' | 'tableName' | 'session' | 'recordId' | 'userRole'
  > & {
    readonly userGroups?: readonly string[]
  }
): Effect.Effect<
  readonly PermissionCaller[],
  never,
  DataSourceRepository | OrganizationBoundary
> => {
  const { app, tableName, session, recordId } = config
  const caller = { role: config.userRole, groups: config.userGroups ?? [] }
  return readerRowsOf(app, tableName, { ...caller, session }).pipe(
    Effect.map(({ grants }) => callersOfRow(caller, grants, recordId)),
    Effect.withSpan('tables.record-history-callers')
  )
}

/** One history entry as the history read serves it. */
export interface ServedHistoryEntry {
  readonly id: string
  readonly label: string | null
  readonly restoredFrom?: string
  readonly action: string
  readonly createdAt: string
  readonly changes: unknown
  readonly user: HistoryActor | undefined
  readonly userName: string | null
}

/**
 * Format activity history entry for API response: its id and its version's
 * name, the entry a restore restored (lifted out of the stored change set), and
 * the values under the caller's read rules, rich text cleaned with the record
 * profile. A label is a name, not a field value: it is served as the text it is.
 */
function formatActivityEntry(
  entry: ActivityHistoryEntry,
  readable: ChangesReader,
  scope: { readonly app: App; readonly tableName: string }
): ServedHistoryEntry {
  const served = servedEntryChanges(entry.changes, scope)
  return {
    id: entry.id,
    label: entry.label,
    ...(served.restoredFrom === undefined ? {} : { restoredFrom: served.restoredFrom }),
    action: entry.action,
    createdAt: entry.createdAt.toISOString(),
    changes: readable(served.changes),
    user: toHistoryActor(entry.user),
    // Flat, so a page's row template can print it; null when no person made it
    userName: entry.user?.name ?? null,
  }
}

/**
 * Get record history program
 */
export function getRecordHistoryProgram(config: GetRecordHistoryConfig): Effect.Effect<
  {
    readonly history: readonly ServedHistoryEntry[]
    readonly total: number
    readonly pagination: {
      readonly limit: number
      readonly offset: number
      readonly total: number
    }
  },
  DatabaseError | NotFoundError,
  ActivityRepository | OrganizationBoundary | DataSourceRepository | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const activityRepo = yield* ActivityRepository
    const { session, tableName, recordId, limit, offset } = config
    const readable = yield* changesReaderOf(config)

    // Check if record exists in the table (handles live records)
    const recordExists = yield* activityRepo.checkRecordExists({ session, tableName, recordId })

    // Fetch activity history with pagination (needed even for deleted records)
    const { entries, total } = yield* activityRepo.getRecordHistory({
      session,
      tableName,
      recordId,
      limit,
      offset,
      sortOrder: config.sortOrder,
      named: config.named,
      ...(config.includesShares === true ? { includesShares: true } : {}),
    })

    // If record doesn't exist in table AND has no activity logs, it truly doesn't
    // exist. A named-only read counts every entry for that, named or not.
    const anyEntry =
      config.named === true && !recordExists
        ? (yield* activityRepo.getRecordHistory({ session, tableName, recordId, limit: 1 })).total
        : total
    if (!recordExists && anyEntry === 0) {
      return yield* Effect.fail(new NotFoundError('Record not found'))
    }

    // Resolve pagination values (default: all results)
    const resolvedLimit = limit ?? total
    const resolvedOffset = offset ?? 0

    // Format response
    return {
      history: entries.map((entry) =>
        formatActivityEntry(entry, readable, { app: config.app, tableName })
      ),
      total,
      pagination: {
        limit: resolvedLimit,
        offset: resolvedOffset,
        total,
      },
    }
  }).pipe(Effect.withSpan('tables.get-record-history-program'))
}

/**
 * Every entry of one record's history still within retention, oldest first: the
 * walk a version is rebuilt from. Read whole, whatever the caller may see: what
 * a restore writes is judged afterwards, field by field, so the work done is the
 * same whichever fields she may read.
 */
export const readRecordVersionEntriesProgram = (config: {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly recordId: string
}): Effect.Effect<
  readonly ActivityHistoryEntry[],
  DatabaseError,
  ActivityRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const activityRepo = yield* ActivityRepository
    const { entries } = yield* activityRepo.getRecordHistory({ ...config, sortOrder: 'asc' })
    return entries
  }).pipe(Effect.withSpan('tables.read-record-version-entries-program'))

/**
 * Name (or, with `null`, unname) the version an entry of one record left, and
 * answer the entry as the caller's history shows it. The caller was gated as a
 * restore is; an entry of another record or past retention names nothing.
 */
export const labelRecordVersionProgram = (
  config: GetRecordHistoryConfig & { readonly entryId: string; readonly label: string | null }
): Effect.Effect<
  ServedHistoryEntry | undefined,
  DatabaseError,
  ActivityRepository | OrganizationBoundary | DataSourceRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const activityRepo = yield* ActivityRepository
    const { tableName, recordId, entryId, label } = config
    const named = yield* activityRepo.labelHistoryEntry({ tableName, recordId, entryId, label })
    if (!named) return undefined
    const readable = yield* changesReaderOf(config)
    const entries = yield* readRecordVersionEntriesProgram(config)
    const entry = entries.find((candidate) => candidate.id === entryId)
    return entry === undefined
      ? undefined
      : formatActivityEntry(entry, readable, { app: config.app, tableName })
  }).pipe(Effect.withSpan('tables.label-record-version-program'))
