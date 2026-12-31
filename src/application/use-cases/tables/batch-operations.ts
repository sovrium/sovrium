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
  type NotFoundError,
  ValidationError,
} from '@/domain/errors'
import { CONSTRAINT_MESSAGES } from '@/domain/errors/driver-failure'
import { formsBookingInto } from '@/domain/models/app/forms/form-appointment-slot-service'
import { transformRecords } from '@/domain/models/app/tables/record-transformer-service'
import { admittedReferences } from './admitted-references'
import { stampBatchCreateRows, stampBatchUpdateRows } from './batch-row-stamps'
import { withEngineDefaults, withUpsertEngineDefaults } from './batch-stored-fields'
import { splitBatchUpdateLinks } from './batch-update-links'
import { encryptedColumnsForWrite } from './encrypted-write-columns'
import { omitFromWriteEchoWhenReturned } from './hidden-lookup-omission'
import { refuseUnreadableLinkTargets, type LinkTargetWrite } from './link-target-check'
import { getManyToManyFieldSpecs } from './many-to-many-fields'
import { deletesRecordsOf, refuseUnownedCreate } from './permissions/unowned-create'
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
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { AttachmentReferenceRequirements } from '@/application/use-cases/buckets/validate-attachment-references'
import type { BatchRestoreRecordsResponse } from '@/domain/models/api/tables/tables'
import type { App } from '@/domain/models/app'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'

/** What judging what a write names runs on, and with it the bulk write itself. */
type Services = BatchRepository | AttachmentReferenceRequirements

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
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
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
  readonly app: App
  readonly filesNamedBy: FilesNamedBy
  readonly recordsData: readonly Readonly<Record<string, unknown>>[]
}): Effect.Effect<readonly Record<string, unknown>[], TableReadError | ValidationError, Services> =>
  Effect.gen(function* () {
    const { session, tableName, app, recordsData } = input
    const batch = yield* BatchRepository
    const encrypted = yield* encryptedColumnsForWrite(app, tableName, recordsData)
    const specs = getManyToManyFieldSpecs(app.tables, tableName)
    const split = recordsData.map((fields) => splitManyToManyFields(fields, specs))
    const rows = recordsData.map((fields) => ({ fields }))
    const references = yield* admittedReferences({ ...input, rows })
    const links = specs.length === 0 ? undefined : split.map((entry) => entry.links)
    const baseRows = split.map((entry) => entry.baseFields)
    return yield* batch.batchCreate(session, tableName, baseRows, { links, references, encrypted })
  }).pipe(Effect.withSpan('tables.batch-create-with-links'))

export function batchCreateProgram(config: {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly recordsData: readonly Record<string, unknown>[]
  readonly returnRecords?: boolean
  readonly app: App
  readonly filesNamedBy: FilesNamedBy
  /** Whose read rules judge the rows the batch links to (none: existence only). */
  readonly linkReader?: LinkReader
}): Effect.Effect<
  { readonly created: number; readonly records?: readonly TransformedRecord[] },
  TableReadError | ValidationError | NotFoundError,
  Services
> {
  const { session, tableName, recordsData, returnRecords = false, app, linkReader } = config
  return Effect.gen(function* () {
    yield* refuseUnownedCreate(tableName)
    const writes = recordsData.map((fields) => ({ fields }))
    yield* refuseBatchLinkTargets({ ...{ session, tableName, app, writes }, reader: linkReader })
    // A first signature is checked and stamped, as on a single create.
    const settled = yield* settleSignatureWrites({ app, tableName, writes })
    // A date defaulting to `today` or `now` is filled by the engine, on its clock and day.
    const defaulted = yield* withEngineDefaults(app, tableName, settled)
    const stamped = stampBatchCreateRows(session.userId, app, tableName, defaulted)
    const createdRecords = yield* createWithManyToManyLinks({ ...config, recordsData: stamped })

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
  readonly filesNamedBy: FilesNamedBy
  /** Whose read rules judge the rows the batch links to (none: existence only). */
  readonly linkReader?: LinkReader
  /** The table's business rules, judged inside the write on the rows as they stand there. */
  readonly judge?: InTransactionRuleJudge | undefined
  readonly acceptedProposals?: Readonly<Record<string, readonly string[]>>
}): Effect.Effect<
  { readonly updated: number; readonly records?: readonly TransformedRecord[] },
  TableReadError | ValidationError | BusinessRuleViolationError,
  Services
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
    const rows = dated.map((row) => ({ recordId: row.id, fields: row.fields ?? {} }))
    const updatedRecords = yield* batch.batchUpdate(session, tableName, dated, {
      ...{ judge, encrypted, writeOnce: writeOnceColumnsOf(app, tableName) },
      ...{ references: yield* admittedReferences({ ...config, rows }), links: split.links },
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
): Effect.Effect<
  { deleted: number },
  DatabaseError | BusinessRuleViolationError,
  BatchRepository | OrganizationBoundary
> {
  const { permanent = false, app, judge } = options
  return Effect.gen(function* () {
    const batch = yield* BatchRepository
    if (!(yield* deletesRecordsOf(tableName))) return { deleted: 0 }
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
): Effect.Effect<
  BatchRestoreRecordsResponse,
  BatchRestoreError,
  BatchRepository | OrganizationBoundary
> {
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
    readonly filesNamedBy: FilesNamedBy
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
  | TableReadError
  | ValidationError
  | BatchValidationError
  | BusinessRuleViolationError
  | NotFoundError,
  Services
> {
  return Effect.gen(function* () {
    yield* refuseUnownedCreate(tableName)
    const batch = yield* BatchRepository
    const encrypted = yield* encryptedColumnsForWrite(params.app, tableName, params.recordsData)
    // Both branches are judged before either writes; a matched row is held, as on PATCH.
    const settled = yield* settledUpsertRows(session, tableName, params)
    const drafted = yield* withUpsertEngineDefaults(params.app, tableName, params.drafted)
    const stamped = stampUpsertRows(session.userId, params.app, tableName, settled)
    const { recordsData, insertOnlyFields } = stamped
    const rows = recordsData.map((fields) => ({ fields }))
    const references = yield* admittedReferences({ ...params, session, tableName, rows })
    const result = yield* batch.upsert(session, tableName, recordsData, {
      fieldsToMergeOn: params.fieldsToMergeOn,
      insertOnlyFields,
      ...{ hiddenIds: params.hiddenIds ?? [], references, encrypted, drafted },
      ...{ judge: params.judge, writeOnce: writeOnceColumnsOf(params.app, tableName) },
    })
    // The records handed back hold no more than the writer's own read of them.
    const echoed = yield* omitFromWriteEchoWhenReturned(params.returnRecords, {
      ...{ app: params.app, tableName, rows: result.records, reader: params.linkReader },
    })
    const records = transformRecords(echoed, { app: params.app, tableName })
    return { records, created: result.created, updated: result.updated }
  }).pipe(announceRecordWrites(params.app), Effect.withSpan('tables.upsert-program'))
}
