/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Effect } from 'effect'
import {
  SheetColumns,
  UnauditedTables,
  UnloggedColumns,
  WriteOnlyColumns,
  type CommittedRowChange,
} from '@/application/ports/services/record-change-feed'
import { resolveActorUserId } from '@/domain/models/app/auth/guest-session'
import {
  changedFieldsOf,
  isEmptyChange,
  unloggedColumnsOf,
} from '@/domain/models/app/tables/activity-change-service'
import { withSheetsAsVersions } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-read-service'
import { sheetFieldKeysOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import {
  isHiddenEngineColumn,
  withoutHiddenEngineColumns,
} from '@/domain/models/app/tables/hidden-engine-column-service'
import { RESTORED_FROM_KEY } from '@/domain/models/app/tables/record-version-service'
import {
  maskWriteOnlyChanges,
  writeOnlyColumnsOf,
} from '@/domain/models/app/tables/write-only-field-service'
import { DatabaseError } from '@/infrastructure/database'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { activityLogs as activityLogsPg } from '@/infrastructure/database/drizzle/schema/activity-log'
import { activityLogs as activityLogsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/activity-log'
import { InTransactionBody } from '@/infrastructure/database/drizzle/transaction-body-guard'
import { logError } from '@/infrastructure/logging/logger'
import { organizationBesideRecord } from '../statement/owned-rows'
import { rowChangeEntries } from './row-change-entries'
import type { TenantDatabase, TenantDialect } from '../statement/tenant-relation'
import type { App } from '@/domain/models/app'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableQueries } from '@/infrastructure/database/drizzle/portable-db'

/**
 * The audit table for the active dialect — `system.activity_logs` on Postgres,
 * the flat `system_activity_logs` on SQLite.
 *
 * The write below stays NON-FATAL — an audited operation must not be undone
 * because its trail could not be recorded — but it is not SILENT: otherwise a
 * dialect mismatch here would leave no trace at all, and the trail would simply
 * be absent with nothing saying why. See {@link logActivity}.
 */
const activityLogs = resolveDialectSchema(activityLogsPg, activityLogsSqlite)

/** One audit entry, as {@link logActivity} takes it. */
export interface ActivityEntry {
  readonly session: Readonly<Session>
  readonly tableName: string
  readonly action: 'create' | 'update' | 'delete' | 'restore' | 'permanent_delete'
  readonly recordId: string
  readonly changes: {
    readonly before?: Record<string, unknown>
    readonly after?: Record<string, unknown>
    /** On a restore's entry: the id of the entry whose version it restored. */
    readonly [RESTORED_FROM_KEY]?: unknown
    /** On an update's entry: the reviewed AI fields whose value came from a proposal. */
    readonly acceptedProposals?: unknown
  }
  readonly app?: App
}

/**
 * The words a write made through another surface records about itself
 * (`auditContext`: the form, the question, what became of a booking): the
 * entry's text keys beside its versions.
 */
const surfaceOf = (changes: ActivityEntry['changes']): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(changes).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && entry[0] !== RESTORED_FROM_KEY
    )
  )

/** The audit row of one entry. */
const activityRow = (dialect: TenantDialect, actor: Readonly<Session>, entry: ActivityEntry) => {
  // Get table ID from app schema if available
  const table = entry.app?.tables?.find((t) => t.name === entry.tableName)
  return {
    id: crypto.randomUUID(),
    // A synthetic actor ('system', 'guest') has no auth user row: store NULL
    // rather than trip the user FK and silently lose the audit row.
    userId: resolveActorUserId(actor.userId),
    action: entry.action,
    tableName: entry.tableName,
    tableId: table?.id ? String(table.id) : '1',
    recordId: entry.recordId,
    // The entry is its record's organisation's, which wrote it.
    ...organizationBesideRecord(dialect, entry.tableName),
    // The engine's hidden columns (hand colours, sheet summaries) are no field: no entry records them.
    changes: {
      // The surface a change was made through names itself (a form edit, a booking's link).
      ...surfaceOf(entry.changes),
      // A restore's entry names the entry whose version it restored.
      ...(typeof entry.changes[RESTORED_FROM_KEY] === 'string'
        ? { [RESTORED_FROM_KEY]: entry.changes[RESTORED_FROM_KEY] }
        : {}),
      // An update that accepted proposals names the fields whose value came from one.
      ...(Array.isArray(entry.changes.acceptedProposals)
        ? { acceptedProposals: entry.changes.acceptedProposals }
        : {}),
      ...(entry.changes.before === undefined
        ? {}
        : { before: withoutHiddenEngineColumns(entry.changes.before) }),
      ...(entry.changes.after === undefined
        ? {}
        : { after: withoutHiddenEngineColumns(entry.changes.after) }),
    },
  }
}

/**
 * The most audit rows one INSERT carries — far under either engine's bound
 * parameter limit at eight columns a row, and above the largest batch write.
 */
const ENTRIES_PER_INSERT = 500

/** {@link insertActivityEntries}, once the entries of unaudited tables are dropped. */
const insertAuditedEntries = (
  { client: db, dialect }: TenantDatabase,
  actor: Readonly<Session>,
  entries: readonly ActivityEntry[]
): Effect.Effect<void, DatabaseError> => {
  const first = entries[0]
  if (first === undefined) return Effect.void
  const chunks = Array.from({ length: Math.ceil(entries.length / ENTRIES_PER_INSERT) }, (_, i) =>
    entries.slice(i * ENTRIES_PER_INSERT, (i + 1) * ENTRIES_PER_INSERT)
  )
  return Effect.forEach(chunks, (chunk) =>
    Effect.tryPromise({
      try: async () => {
        const rows = chunk.map((entry) => activityRow(dialect, actor, entry))
        const [only] = rows
        // A lone entry is inserted as a row, a batch as a multi-row INSERT.
        await (rows.length === 1 && only !== undefined
          ? db.insert(activityLogs).values(only)
          : db.insert(activityLogs).values(rows))
      },
      catch: (error) => new DatabaseError('Failed to log activity', error),
    })
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('Failed to write the activity-log audit trail', Cause.squash(cause), {
          'sovrium.audit.table': first.tableName,
          'sovrium.audit.action': first.action,
        })
      })
    ),
    // The tap and the swallow are ONE pipe on purpose. Written as
    // `Effect.ignore(program.pipe(tapCause(…)))` the logging is just as real,
    // but it sits inside the swallow's argument rather than before it — which
    // reads to a reviewer, and to `sovrium/no-effect-swallow-without-log`, as an
    // unlogged discard. Inside an open transaction there is nothing to swallow:
    // PostgreSQL refuses every statement after a failed one, so the write fails
    // here, with its cause, and never later on a statement that is not at fault.
    Effect.catch((failure) =>
      Effect.flatMap(InTransactionBody, (inside) => (inside ? Effect.fail(failure) : Effect.void))
    ),
    Effect.asVoid
  )
}

/**
 * An entry whose write-only values are named, never kept: the scope's
 * {@link WriteOnlyColumns}, or the entry's own app when it carries one.
 */
const withoutWriteOnlyValues = (
  entry: ActivityEntry,
  scoped: ReadonlyMap<string, ReadonlySet<string>>
): ActivityEntry => {
  const columns =
    scoped.get(entry.tableName) ??
    (entry.app === undefined ? undefined : writeOnlyColumnsOf(entry.app).get(entry.tableName))
  return columns === undefined
    ? entry
    : // What the entry records beside its values (a restore's entry id) is kept.
      { ...entry, changes: { ...entry.changes, ...maskWriteOnlyChanges(entry.changes, columns) } }
}

/**
 * An entry whose sheet fields are held as their version, never their
 * document: the scope's {@link SheetColumns}, or the entry's own app when it
 * carries one. A batch's own record of itself is kept as it is.
 */
const withSheetVersions = (
  entry: ActivityEntry,
  scoped: ReadonlyMap<string, ReadonlyMap<string, string>>
): ActivityEntry => {
  const fromApp = entry.app?.tables?.find((table) => table.name === entry.tableName)?.fields
  const sheets =
    scoped.get(entry.tableName) ?? (fromApp === undefined ? undefined : sheetFieldKeysOf(fromApp))
  if (sheets === undefined || sheets.size === 0) return entry
  const { before, after } = entry.changes
  return {
    ...entry,
    changes: {
      ...entry.changes,
      ...(before === undefined ? {} : { before: { ...withSheetsAsVersions(before, sheets) } }),
      ...(after === undefined ? {} : { after: { ...withSheetsAsVersions(after, sheets) } }),
    },
  }
}

/**
 * What an entry keeps of its values: an update, the fields whose stored value
 * changed and nothing else, compared on the raw rows (before any value is
 * masked, so a rotated write-only field is still named) with the record key,
 * the engine's stamps (the scope's {@link UnloggedColumns}, or the entry's own
 * app) and its hidden columns left out; a creation, a deletion, a restore from
 * the trash and a permanent deletion, no value at all. An update that changed
 * no value is dropped (`undefined`), unless the entry records something of its
 * own beside its values (the surface it was made through, the version it
 * restored, the proposals it accepted). An update holding only the side it
 * wrote (a sheet batch's operations) is kept as it is.
 */
const asChangedFieldEntry = (
  entry: ActivityEntry,
  scoped: ReadonlyMap<string, ReadonlySet<string>>
): ActivityEntry | undefined => {
  const { before, after, ...own } = entry.changes
  if (entry.action !== 'update') return { ...entry, changes: own }
  if (before === undefined || after === undefined) return entry
  const unlogged =
    scoped.get(entry.tableName) ??
    unloggedColumnsOf(entry.app?.tables?.find((table) => table.name === entry.tableName)?.fields)
  const changed = changedFieldsOf(
    withoutHiddenEngineColumns(before),
    withoutHiddenEngineColumns(after),
    unlogged
  )
  if (isEmptyChange(changed) && !recordsItsOwn(own)) return undefined
  return {
    ...entry,
    changes: { ...own, before: side(before, changed.before), after: side(after, changed.after) },
  }
}

/**
 * One side of an update's change: its changed values, with the engine's hidden
 * columns the row holds riding along until the entry is written (a sheet's
 * version is read off its summary), where they are dropped as on every entry.
 */
const side = (
  row: Readonly<Record<string, unknown>>,
  values: Readonly<Record<string, unknown>>
): Record<string, unknown> => ({
  ...Object.fromEntries(Object.entries(row).filter(([name]) => isHiddenEngineColumn(name))),
  ...values,
})

/** Whether an entry records something of its own beside its values. */
const recordsItsOwn = (own: Omit<ActivityEntry['changes'], 'before' | 'after'>): boolean =>
  Object.keys(surfaceOf(own)).length > 0 ||
  typeof own[RESTORED_FROM_KEY] === 'string' ||
  Array.isArray(own.acceptedProposals)

/**
 * Write audit entries in as few statements as the parameter limit allows: one
 * multi-row INSERT for any batch the records API accepts. Non-fatal and
 * logged, as {@link logActivity} documents. The entries of a table the scope
 * keeps out of the log are dropped first: the announcing scope every write
 * runs in names those tables ({@link UnauditedTables}). Each entry then keeps
 * only what changed ({@link asChangedFieldEntry}); a write-only column is
 * recorded by name, its values masked ({@link withoutWriteOnlyValues}); a
 * sheet field as its version ({@link withSheetVersions}).
 */
const insertActivityEntries = (
  database: TenantDatabase,
  actor: Readonly<Session>,
  entries: readonly ActivityEntry[]
): Effect.Effect<void, DatabaseError> =>
  Effect.flatMap(auditedEntriesOf, (audited) =>
    insertAuditedEntries(database, actor, audited(entries))
  )

/** What the announcing scope keeps of entries, read once ({@link insertActivityEntries}). */
const auditedEntriesOf = Effect.gen(function* () {
  const unaudited = yield* UnauditedTables
  const unlogged = yield* UnloggedColumns
  const writeOnly = yield* WriteOnlyColumns
  const sheets = yield* SheetColumns
  return (entries: readonly ActivityEntry[]): readonly ActivityEntry[] =>
    entries.flatMap((entry) => {
      if (unaudited.has(entry.tableName)) return []
      const changed = asChangedFieldEntry(entry, unlogged)
      return changed === undefined
        ? []
        : [withoutWriteOnlyValues(withSheetVersions(changed, sheets), writeOnly)]
    })
})

/**
 * A writer of one entry on a write's own transaction, as {@link logActivity}
 * plans it: an update's entry committed with the update, so the record's row
 * lock orders it before a concurrent delete for good, whose blanking reaches
 * it. Unlike {@link logActivity} a failure is the write's own (the
 * transaction cannot carry on past a failed statement).
 */
export const activityEntryWriter = (
  dialect: TenantDialect
): Effect.Effect<(tx: Readonly<PortableQueries>, entry: ActivityEntry) => Promise<void>> =>
  Effect.map(auditedEntriesOf, (audited) => async (tx, entry) => {
    const [kept] = audited([entry])
    if (kept !== undefined)
      await tx.insert(activityLogs).values(activityRow(dialect, entry.session, kept))
  })

/**
 * {@link activityEntryWriter} for the entries of a batch: one multi-row INSERT
 * per {@link ENTRIES_PER_INSERT} entries, on the batch's own transaction.
 */
export const activityEntriesWriter = (
  dialect: TenantDialect
): Effect.Effect<
  (tx: Readonly<PortableQueries>, entries: readonly ActivityEntry[]) => Promise<void>
> =>
  Effect.map(auditedEntriesOf, (audited) => async (tx, entries) => {
    const kept = audited(entries)
    const chunks = Array.from({ length: Math.ceil(kept.length / ENTRIES_PER_INSERT) }, (_, i) =>
      kept.slice(i * ENTRIES_PER_INSERT, (i + 1) * ENTRIES_PER_INSERT)
    )
    // One statement at a time: a transaction handle runs its statements in order.
    await chunks.reduce<Promise<void>>(async (previous, chunk) => {
      await previous
      await tx
        .insert(activityLogs)
        .values(chunk.map((entry) => activityRow(dialect, entry.session, entry)))
    }, Promise.resolve())
  })

/**
 * Common activity logging helper
 *
 * Logs database operations (create, update, delete) for audit trail.
 * This is a non-critical operation that should not fail the main operation.
 *
 * Non-fatal is not the same as unobservable. The `DatabaseError` was being
 * constructed and then dropped by `Effect.ignore`, so a broken audit trail — a
 * dialect mismatch, a missing table, column drift — produced exactly nothing: no
 * failure, no log line, and a silently incomplete trail that surfaces only when
 * someone finally needs to read it. `Effect.tapCause` runs ahead of the ignore
 * and records the cause, so the operation still cannot fail while the reason
 * stays visible. It taps the CAUSE rather than the error so a defect thrown
 * inside the promise is logged too, not just the mapped `DatabaseError`.
 *
 * Inside an open transaction (a form submission, a batch written as one) the
 * failure is the write's own: the transaction cannot carry on past it.
 */
export function logActivity(
  database: TenantDatabase,
  config: ActivityEntry
): Effect.Effect<void, DatabaseError> {
  return insertActivityEntries(database, config.session, [config])
}

/**
 * Log, once a write has COMMITTED, one activity entry per row it changed —
 * written as one multi-row INSERT, so a 100-row batch costs one statement here
 * rather than a hundred.
 *
 * A batch logs after its transaction rather than inside it, for two reasons.
 * An entry for a row the rollback undid would record a change that never
 * happened. And the entry is written through the shared client, which on SQLite
 * waits for any open transaction to end: issued from inside the body, it would
 * wait for its own transaction.
 */
export function logCommittedRowChanges(
  database: TenantDatabase,
  session: Readonly<Session>,
  changes: readonly CommittedRowChange[],
  acceptedProposals: Readonly<Record<string, readonly string[]>> = {}
): Effect.Effect<void, DatabaseError> {
  return insertActivityEntries(
    database,
    session,
    rowChangeEntries(session, changes, acceptedProposals)
  )
}
