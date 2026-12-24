/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  BatchRepository,
  type BatchRestoreError,
  type BatchValidationError,
  type UpsertRowDrafter,
} from '@/application/ports/repositories/tables/batch-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  type BusinessRuleViolationError,
  type DatabaseError,
  ValidationError,
} from '@/domain/errors'
import { CONSTRAINT_MESSAGES } from '@/domain/errors/driver-failure'
import { isGuestSession, SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { formsBookingInto } from '@/domain/models/app/forms/form-appointment-slot-service'
import {
  buildCreateAuthorshipOverrides,
  buildUpdateAuthorshipOverrides,
  withoutAuthorshipPersonWrites,
  buildCurrentUserDefaults,
} from '@/domain/models/app/tables/authorship-fields'
import { transformRecords } from '@/domain/models/app/tables/record-transformer-service'
import {
  storedFieldsOf,
  withEngineDefaults,
  withStoredFields,
  withUpsertEngineDefaults,
} from './batch-stored-fields'
import { splitBatchUpdateLinks } from './batch-update-links'
import { encryptedColumnsForWrite } from './encrypted-write-columns'
import { omitFromWriteEchoWhenReturned } from './hidden-lookup-omission'
import {
  namedAccounts,
  refuseUnreadableLinkTargets,
  type LinkTargetWrite,
} from './link-target-check'
import { getManyToManyFieldSpecs } from './many-to-many-fields'
import { announceRecordWrites } from './record-change-announcement'
import { splitManyToManyFields } from './record-link-enrichment'
import { refuseSelfLinkCycles } from './self-link-cycle-check'
import {
  settleBatchUpdateSignatures,
  settleSignatureWrites,
  writeOnceColumnsOf,
} from './signature-write-once-check'
import { upsertLinkTargetWrite } from './upsert-link-target-write'
import { stampUpsertRows } from './upsert-row-stamping'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  InTransactionRuleJudge,
  UpsertRuleJudge,
} from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { BatchRestoreRecordsResponse } from '@/domain/models/api/tables/tables'
import type { App } from '@/domain/models/app'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'

/**
 * Judge every link the batch names before the batch writes anything, and answer
 * a refused one as the batch answers a reference to a missing row — the whole
 * batch refused, nothing written.
 */
const refuseBatchLinkTargets = (input: {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly app: App | undefined
  readonly writes: readonly LinkTargetWrite[]
  readonly reader: LinkReader | undefined
}): Effect.Effect<
  void,
  TableReadError | ValidationError,
  TableRepository | DataSourceRepository | AuthRepository
> =>
  refuseUnreadableLinkTargets(input).pipe(
    Effect.catchTag('ForeignKeyViolationError', () =>
      Effect.fail(new ValidationError(CONSTRAINT_MESSAGES['foreign-key'], []))
    )
  )

/**
 * Create the batch's records and write their many-to-many links.
 *
 * A many-to-many field has no base column: each record's links are
 * split out of its INSERT and handed to the repository beside it, which writes
 * them to the junction once the record has its id, in the same transaction —
 * a link that cannot be written leaves no record behind.
 */
const createWithManyToManyLinks = (input: {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly app: App | undefined
  readonly recordsData: readonly Readonly<Record<string, unknown>>[]
}): Effect.Effect<
  readonly Record<string, unknown>[],
  DatabaseError | ValidationError,
  BatchRepository
> =>
  Effect.gen(function* () {
    const { session, tableName, app, recordsData } = input
    const batch = yield* BatchRepository
    const encrypted = yield* encryptedColumnsForWrite(app, tableName, recordsData)
    const specs = getManyToManyFieldSpecs(app?.tables, tableName)
    const split = recordsData.map((fields) => splitManyToManyFields(fields, specs))
    return yield* batch.batchCreate(
      session,
      tableName,
      split.map((entry) => entry.baseFields),
      {
        links: specs.length === 0 ? undefined : split.map((entry) => entry.links),
        accounts: namedAccounts(app, tableName, recordsData),
        encrypted,
      }
    )
  }).pipe(Effect.withSpan('tables.batch-create-with-links'))

/**
 * The rows a batch create writes, with what a single create adds to each
 * (`write-record-programs.ts`): an empty date sent as `NULL`, a `user` field
 * defaulting to `$currentUser` filled with the caller where the row leaves it
 * empty (a guest or the system actor is no person), and every
 * `created-by`/`updated-by`-typed field stamped BY NAME with the actor. The
 * infra fills only the literal `created_by`/`updated_by` columns, so without
 * the stamp a custom-named author column (NOT NULL under auth) refused every
 * batch row. A guest stamps nothing.
 */
const stampBatchCreateRows = (
  userId: string,
  app: App | undefined,
  tableName: string,
  recordsData: readonly Readonly<Record<string, unknown>>[]
): readonly Record<string, unknown>[] => {
  const dated = recordsData.map((fields) => storedFieldsOf(fields, app, tableName))
  if (isGuestSession(userId)) return dated
  const overrides = buildCreateAuthorshipOverrides(app?.tables, tableName, userId)
  return dated.map((fields) => ({
    ...fields,
    ...(userId === SYSTEM_USER_ID
      ? {}
      : buildCurrentUserDefaults(app?.tables, tableName, userId, fields)),
    ...overrides,
  }))
}

/**
 * The rows a batch update writes, with what a single update adds to each: an
 * empty date sent as `NULL`, and every `updated-by`-typed field re-stamped BY
 * NAME with the actor. The infra re-stamps only the literal `updated_by`
 * column, so without it a custom-named editor column kept the previous
 * writer. A guest stamps nothing.
 */
const stampBatchUpdateRows = <R extends { readonly fields?: Record<string, unknown> }>(
  userId: string,
  app: App | undefined,
  tableName: string,
  recordsData: readonly R[]
): readonly R[] => {
  // A change never writes who made, changed or deleted the record.
  const dated = recordsData.map((record) => {
    const stored = withStoredFields(record, app, tableName)
    return stored.fields === undefined
      ? stored
      : {
          ...stored,
          fields: { ...withoutAuthorshipPersonWrites(app?.tables, tableName, stored.fields) },
        }
  })
  if (isGuestSession(userId)) return dated
  const overrides = buildUpdateAuthorshipOverrides(app?.tables, tableName, userId)
  if (Object.keys(overrides).length === 0) return dated
  return dated.map((record) =>
    record.fields === undefined ? record : { ...record, fields: { ...record.fields, ...overrides } }
  )
}

export function batchCreateProgram(config: {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly recordsData: readonly Record<string, unknown>[]
  readonly returnRecords?: boolean
  readonly app: App
  /** Whose read rules judge the rows the batch links to (none: existence only). */
  readonly linkReader?: LinkReader
}): Effect.Effect<
  { readonly created: number; readonly records?: readonly TransformedRecord[] },
  TableReadError | ValidationError,
  BatchRepository | TableRepository | DataSourceRepository | AuthRepository
> {
  const { session, tableName, recordsData, returnRecords = false, app, linkReader } = config
  return Effect.gen(function* () {
    const writes = recordsData.map((fields) => ({ fields }))
    yield* refuseBatchLinkTargets({ ...{ session, tableName, app, writes }, reader: linkReader })
    // A first signature is checked and stamped, as on a single create.
    const settled = yield* settleSignatureWrites({ app, tableName, writes })
    // A date defaulting to `today` or `now` is filled by the engine, on its clock and day.
    const defaulted = yield* withEngineDefaults(app, tableName, settled)
    const stamped = stampBatchCreateRows(session.userId, app, tableName, defaulted)
    const createdRecords = yield* createWithManyToManyLinks({
      ...{ session, tableName, app, recordsData: stamped },
    })

    // The records handed back hold no more than the writer's own read of them.
    const echoed = yield* omitFromWriteEchoWhenReturned(returnRecords, {
      ...{ app, tableName, rows: createdRecords, reader: linkReader },
    })
    // Transform records to API format with app schema for numeric coercion
    const transformed = transformRecords(echoed, { app, tableName })
    return returnRecords
      ? { created: transformed.length, records: transformed as TransformedRecord[] }
      : { created: transformed.length }
  }).pipe(announceRecordWrites(app), Effect.withSpan('tables.batch-create-program'))
}

export function batchUpdateProgram(config: {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly recordsData: readonly {
    readonly id: string
    readonly fields?: Record<string, unknown>
  }[]
  readonly returnRecords?: boolean
  readonly app: App
  /** Whose read rules judge the rows the batch links to (none: existence only). */
  readonly linkReader?: LinkReader
  /** The table's business rules, judged inside the write on the rows as they stand there. */
  readonly judge?: InTransactionRuleJudge | undefined
  readonly acceptedProposals?: Readonly<Record<string, readonly string[]>>
}): Effect.Effect<
  { readonly updated: number; readonly records?: readonly TransformedRecord[] },
  TableReadError | ValidationError | BusinessRuleViolationError,
  BatchRepository | TableRepository | DataSourceRepository | AuthRepository
> {
  const { session, tableName, recordsData, returnRecords = false, app, linkReader, judge } = config
  return Effect.gen(function* () {
    const [batch, repo] = [yield* BatchRepository, yield* TableRepository]
    const fields = recordsData.map((record) => record.fields ?? {})
    const encrypted = yield* encryptedColumnsForWrite(app, tableName, fields)
    // A many-to-one key a record already holds is not a new link.
    yield* refuseBatchLinkTargets({
      ...{ session, tableName, app, reader: linkReader },
      writes: recordsData.map((record) => ({
        fields: record.fields ?? {},
        recordId: record.id,
        held: repo.getRecord(session, tableName, record.id),
      })),
    })
    // No record of the batch may end up its own ancestor, judged as if the whole batch landed.
    yield* refuseSelfLinkCycles({ app, session, tableName, records: recordsData })
    // As on a single update: a stored signature kept, a many-to-many list written beside its row.
    const settled = yield* settleBatchUpdateSignatures({ app, tableName, session }, recordsData)
    const split = yield* splitBatchUpdateLinks({ app, tableName, linkReader }, settled)
    const dated = stampBatchUpdateRows(session.userId, app, tableName, split.rows)
    const updatedRecords = yield* batch.batchUpdate(session, tableName, dated, {
      ...{ judge, encrypted, writeOnce: writeOnceColumnsOf(app, tableName) },
      ...{ accounts: namedAccounts(app, tableName, fields), links: split.links },
      acceptedProposals: config.acceptedProposals, // reviewed AI fields accepted, by record
    })
    // The records handed back hold no more than the writer's own read of them.
    const echoed = yield* omitFromWriteEchoWhenReturned(returnRecords, {
      ...{ app, tableName, rows: updatedRecords, reader: linkReader },
    })
    // Transform records to API format with app schema for numeric coercion
    const transformed = transformRecords(echoed, { app, tableName })
    return returnRecords
      ? { updated: transformed.length, records: transformed as TransformedRecord[] }
      : { updated: transformed.length }
  }).pipe(announceRecordWrites(app), Effect.withSpan('tables.batch-update-program'))
}

export function batchDeleteProgram(
  session: Readonly<UserSession>,
  tableName: string,
  ids: readonly string[],
  options: {
    readonly permanent?: boolean
    /** The app, whose name keys the delete of the records' AI-field statuses. */
    readonly app: App
    /** The table's business rules, judged inside the delete on the rows as they stand there. */
    readonly judge?: InTransactionRuleJudge | undefined
  }
): Effect.Effect<{ deleted: number }, DatabaseError | BusinessRuleViolationError, BatchRepository> {
  const { permanent = false, app, judge } = options
  return Effect.gen(function* () {
    const batch = yield* BatchRepository
    const deletedCount = yield* batch.batchDelete(session, tableName, ids, {
      ...{ permanent, judge, appId: app.name, tables: app.tables },
      erasedForms: formsBookingInto(app.forms, tableName),
    })
    return {
      deleted: deletedCount,
    }
  }).pipe(announceRecordWrites(app), Effect.withSpan('tables.batch-delete-program'))
}

export function batchRestoreProgram(
  session: Readonly<UserSession>,
  tableName: string,
  ids: readonly string[],
  { app, judge }: { readonly app?: App; readonly judge?: InTransactionRuleJudge | undefined } = {}
): Effect.Effect<BatchRestoreRecordsResponse, BatchRestoreError, BatchRepository> {
  // `judge`: the table's business rules, judged inside the restore on the trashed rows.
  return Effect.gen(function* () {
    const batch = yield* BatchRepository
    const restored = yield* batch.batchRestore(session, tableName, ids, { judge })
    return {
      success: true as const,
      restored,
    }
  }).pipe(announceRecordWrites(app), Effect.withSpan('tables.batch-restore-program'))
}

/**
 * Judge every link an upsert names, each update branch holding its matched row,
 * then settle its signatures against that row: the rows as they are to be written.
 */
const settledUpsertRows = (
  session: Readonly<UserSession>,
  tableName: string,
  params: {
    readonly recordsData: readonly Readonly<Record<string, unknown>>[]
    readonly fieldsToMergeOn: readonly string[]
    readonly hiddenIds?: readonly string[]
    readonly app?: App
    readonly linkReader?: LinkReader
  }
) =>
  Effect.gen(function* () {
    const toWrite = upsertLinkTargetWrite(yield* TableRepository, session, tableName, {
      fieldsToMergeOn: params.fieldsToMergeOn,
      hiddenIds: params.hiddenIds ?? [],
    })
    const writes = params.recordsData.map(toWrite)
    yield* refuseBatchLinkTargets({
      ...{ session, tableName, app: params.app, reader: params.linkReader, writes },
    })
    return yield* settleSignatureWrites({
      ...{ app: params.app, tableName, writes },
    })
  })

/** Upsert the batch, its rows stamped by `stampUpsertRows`. */
export function upsertProgram(
  session: Readonly<UserSession>,
  tableName: string,
  params: {
    readonly recordsData: readonly Record<string, unknown>[]
    readonly fieldsToMergeOn: readonly string[]
    /** Rows the caller's row-level read rule hides: never a match. */
    readonly hiddenIds?: readonly string[]
    readonly returnRecords: boolean
    readonly app: App
    /** Whose read rules judge the rows the upsert links to (none: existence only). */
    readonly linkReader?: LinkReader
    readonly judge?: UpsertRuleJudge | undefined // the rules, judged on every row
    /** The fields each row writes against the record it matched (the SQLite first drafts). */
    readonly drafted?: UpsertRowDrafter | undefined
  }
): Effect.Effect<
  {
    readonly records: readonly TransformedRecord[]
    readonly created: number
    readonly updated: number
  },
  TableReadError | ValidationError | BatchValidationError | BusinessRuleViolationError,
  BatchRepository | TableRepository | DataSourceRepository | AuthRepository
> {
  return Effect.gen(function* () {
    const batch = yield* BatchRepository
    const encrypted = yield* encryptedColumnsForWrite(params.app, tableName, params.recordsData)
    // Both branches are judged before either writes; a matched row is held, as on PATCH.
    const settled = yield* settledUpsertRows(session, tableName, params)
    const drafted = yield* withUpsertEngineDefaults(params.app, tableName, params.drafted)
    const stamped = stampUpsertRows(session.userId, params.app, tableName, settled)
    const { recordsData, insertOnlyFields } = stamped
    const result = yield* batch.upsert(session, tableName, recordsData, {
      fieldsToMergeOn: params.fieldsToMergeOn,
      insertOnlyFields,
      hiddenIds: params.hiddenIds ?? [],
      accounts: namedAccounts(params.app, tableName, recordsData),
      ...{ judge: params.judge, drafted },
      ...{ writeOnce: writeOnceColumnsOf(params.app, tableName), encrypted },
    })
    // The records handed back hold no more than the writer's own read of them.
    const echoed = yield* omitFromWriteEchoWhenReturned(params.returnRecords, {
      ...{ app: params.app, tableName, rows: result.records, reader: params.linkReader },
    })
    const records = transformRecords(echoed, { app: params.app, tableName })
    return { records, created: result.created, updated: result.updated }
  }).pipe(announceRecordWrites(params.app), Effect.withSpan('tables.upsert-program'))
}
