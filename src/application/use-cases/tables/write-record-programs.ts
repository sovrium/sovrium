/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two record writes — `POST /records` and `PATCH /records/:recordId`.
 *
 * They are one module because they are one shape wearing two verbs: both stamp
 * authorship by FIELD TYPE, both split the many-to-many fields out of the
 * statement and hand the junction rows to the same write (one transaction), both filter the echoed row
 * through the caller's read permissions, and both return the same envelope
 * (system fields at the root, user fields nested AND flat). Separating them
 * would put those four decisions in two places and invite the next change to
 * land in only one of them — which is how a `POST` and a `PATCH` against the
 * same table come to disagree about what they echo.
 *
 * The junction half lives in `record-link-enrichment.ts`, shared with the reads;
 * the single-record address refusal comes from `read-record-programs.ts`, whose
 * docstring explains why every verb under `/records/:recordId` raises it identically.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { linkedAttachmentsFor } from '@/application/use-cases/buckets/attachment-link-withholding'
import { writeOnlyBlock } from '@/domain/models/app/tables/field-read-filter-service'
import { transformRecord } from '@/domain/models/app/tables/record-transformer-service'
import { languageMergesIn } from '@/domain/models/app/tables/translatable-write-service'
import { storedValuesIn } from '@/domain/models/app/tables/user-list-field-service'
import { admittedReferences } from './admitted-references'
import { applyAuthorshipOverrides } from './authorship-overrides'
import { storedFieldsOf, withEngineDefaults } from './batch-stored-fields'
import { cellColorsBlock } from './cell-colors-block'
import { encryptedColumnsForWrite } from './encrypted-write-columns'
import { omitFromWriteEcho, writeEchoReaderOf } from './hidden-lookup-omission'
import { refuseUnreadableLinkTargets } from './link-target-check'
import { getManyToManyFieldSpecs } from './many-to-many-fields'
import { refuseUnownedCreate } from './permissions/unowned-create'
import { announceRecordWrites } from './record-change-announcement'
import { removedLinksOf, splitManyToManyFields } from './record-link-enrichment'
import { attachmentUrlsOf, echoedRecord, linkReaderOf } from './record-write-echo'
import { refuseSelfLinkCycle } from './self-link-cycle-check'
import { settleSignatureWrites, writeOnceColumnsOf } from './signature-write-once-check'
import { refuseWhenNoSingleIdAddress } from './single-record-address-refusal'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type {
  InTransactionDrafts,
  InTransactionRuleJudge,
} from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { AttachmentReferenceRequirements } from '@/application/use-cases/buckets/validate-attachment-references'
import type {
  BusinessRuleViolationError,
  ForeignKeyViolationError,
  StaleWriteError,
  ValidationError,
} from '@/domain/errors'
import type { App } from '@/domain/models/app'
import type { AuditContext } from '@/domain/models/app/tables/activity-entry-names-service'

interface CreateRecordConfig {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly fields: Readonly<Record<string, unknown>>
  readonly app: App
  readonly filesNamedBy: FilesNamedBy
  readonly userRole?: string
  /** The caller's groups: a field read grant may name a group. */
  readonly userGroups?: readonly string[]
  /** See `ListRecordsConfig.origin` in `list-records-program.ts`. */
  readonly origin?: string
  /**
   * Whose read rules judge the rows the record links to, when that is not the
   * writing session with `userRole` — a visitor's create is written by the
   * system but judged as the visitor. Absent with no `userRole`, links are
   * judged for existence only.
   */
  readonly linkReader?: LinkReader
}

/** A create's new row, written: every check a create makes, then the insert. */
const insertNewRecord = (
  config: CreateRecordConfig & { readonly echo?: false },
  fields: Readonly<Record<string, unknown>>
) =>
  Effect.gen(function* () {
    const { session, tableName, app, userRole } = config
    yield* refuseUnownedCreate(tableName)
    const repo = yield* TableRepository
    const encrypted = yield* encryptedColumnsForWrite(app, tableName, [fields]) // refuses `***`

    // Links are judged before anything is written, so a refused one leaves no record.
    yield* refuseUnreadableLinkTargets({
      ...{ app, session, tableName, writes: [{ fields }] },
      reader: linkReaderOf(session, userRole, config.linkReader),
    })

    const [settled = fields] = yield* settleSignatureWrites({
      ...{ app, tableName, writes: [{ fields }] },
    })
    const fieldsWithAuthorship = applyAuthorshipOverrides({
      ...{ phase: 'create', fields: settled, tables: app?.tables, tableName },
      userId: session.userId,
    })

    // A many-to-many field has no base column: its junction rows are written after
    // the base row (real id), in the same transaction — a refused link leaves no record.
    const { baseFields, links } = splitManyToManyFields(
      fieldsWithAuthorship,
      getManyToManyFieldSpecs(app?.tables, tableName)
    )

    const { filesNamedBy } = config
    const rows = [{ fields: fieldsWithAuthorship }]
    const references = yield* admittedReferences({ session, app, tableName, rows, filesNamedBy })
    const written = { links, references, encrypted }
    return yield* repo.createRecord(session, tableName, baseFields, written)
  })

/** What a create hands back: the new record as its writer may read it. */
const echoOfNewRecord = (config: CreateRecordConfig, created: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* () {
    const { session, tableName, app, userRole, origin } = config
    // The answer holds no more than the writer's own read of the record.
    const [record = created] = yield* omitFromWriteEcho(
      app,
      tableName,
      [created],
      writeEchoReaderOf(session, { ...config, userRole })
    )

    // Attachment fields carry their download URLs, as a GET or LIST answers them.
    const enrich = yield* linkedAttachmentsFor(
      { app, tableName, session, userRole },
      attachmentUrlsOf(app, tableName, origin, yield* ProcessEnv),
      transformRecord(record, app ? { app, tableName } : undefined)
    )

    const transformed = enrich(transformRecord(record, app ? { app, tableName } : undefined))

    const echoed = yield* echoedRecord(session, {
      ...{ record, transformed, written: config.fields, linkReader: config.linkReader },
      readable: { ...config, enrich },
    })

    return {
      ...echoed,
      ...writeOnlyBlock({ ...config, record }),
    }
  })

type InsertNewRecord = ReturnType<typeof insertNewRecord>
type EchoOfNewRecord = ReturnType<typeof echoOfNewRecord>

/** A create that answers the new record's id only. */
type CreatedIdProgram = Effect.Effect<
  { readonly id: string },
  Effect.Error<InsertNewRecord>,
  Effect.Services<InsertNewRecord>
>

/** A create that answers the record as its writer may read it. */
type CreatedEchoProgram = Effect.Effect<
  Effect.Success<EchoOfNewRecord>,
  Effect.Error<InsertNewRecord | EchoOfNewRecord>,
  Effect.Services<InsertNewRecord | EchoOfNewRecord>
>

/**
 * Create one record. `echo: false` is for a writer that reads nothing back but
 * the new record's id (the seed): the record is written exactly as it is with
 * the echo, checks, links and announcement included, and the reads that build
 * the echo are skipped.
 */
// The two answers are aliases of Effect's own type, which reads as Mutable and is exempted
// by annotation text only (eslint/effect-owned-types.ts); spelled inline, each overload would
// count as an Effect export of its own in the span census, though only the body opens the span.
// The echo overload stays LAST: `ReturnType<typeof createRecordProgram>` reads the last signature,
// and the HTTP create (`record-create-orchestration.ts`) types its errors and services from it.
/* eslint-disable functional/prefer-immutable-types -- Effect's own type, aliased: see above */
export function createRecordProgram(
  config: CreateRecordConfig & { readonly echo: false }
): CreatedIdProgram
export function createRecordProgram(config: CreateRecordConfig): CreatedEchoProgram
/* eslint-enable functional/prefer-immutable-types -- the two overload signatures end here */
export function createRecordProgram(config: CreateRecordConfig & { readonly echo?: false }) {
  const { tableName, app } = config
  // A date defaulting to `today` or `now` is filled by the engine, on its clock and day.
  const created = Effect.flatMap(withEngineDefaults(app, tableName, [config.fields]), ([fields]) =>
    insertNewRecord(config, storedFieldsOf(fields ?? config.fields, app, tableName))
  )
  const answer =
    config.echo === false
      ? Effect.map(created, (row) => ({ id: String(row.id) }))
      : Effect.flatMap(created, (row) => echoOfNewRecord(config, row))
  return answer.pipe(announceRecordWrites(app), Effect.withSpan('tables.create-record-program'))
}

/** What the base-row write of an update is given. */
interface BaseRecordUpdate {
  readonly fields: Readonly<Record<string, unknown>>
  readonly app: App
  readonly filesNamedBy: FilesNamedBy
  readonly userRole?: string
  readonly linkReader?: LinkReader
  readonly expectedUpdatedAt?: string
  readonly auditContext?: AuditContext
  readonly acceptedProposals?: readonly string[]
  readonly linkLists?: 'replace'
  readonly judge?: InTransactionRuleJudge | undefined
  readonly draftsOn?: InTransactionDrafts | undefined
}

/** How the base-row write of an update fails, a business rule's refusal included. */
type BaseRecordUpdateFailure =
  | TableReadError
  | ForeignKeyViolationError
  | StaleWriteError
  | ValidationError
  | BusinessRuleViolationError

/**
 * the many-to-many junction-write rule (update): write the row and its many-to-many links as ONE write.
 *
 * A `many-to-many` relationship field has no base column, so it is split OUT of
 * the SET clause and its ids written to the junction table — mirroring the
 * create path. Without the split the field name reaches the base UPDATE (no
 * such column), the update matches nothing, and the route 404s.
 *
 * Everything the change reads is read first — the link targets it may name,
 * the links a cleared field removes — and everything it writes goes to ONE
 * `updateRecord` call, which applies the row, the new links and the removed
 * links in one transaction, with the optimistic-lock token checked in the
 * row's own UPDATE. So a refused link or a stale token keeps nothing.
 *
 * A pure m2m PATCH (only relationship arrays) leaves the row as it is and
 * changes its links only; it returns `{}` when the row is missing (the caller
 * surfaces that as a 404). No-op split for tables/patches with no m2m field.
 */
const resolveUpdatedBaseRecord = (
  session: Readonly<UserSession>,
  tableName: string,
  recordId: string,
  params: BaseRecordUpdate
): Effect.Effect<
  Record<string, unknown>,
  BaseRecordUpdateFailure,
  AttachmentReferenceRequirements
> =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const reader = linkReaderOf(session, params.userRole, params.linkReader)
    const encrypted = yield* encryptedColumnsForWrite(params.app, tableName, [params.fields])
    // Judged before the first write; a key the row already holds is not a new link.
    const held = repo.getRecord(session, tableName, recordId)
    yield* refuseUnreadableLinkTargets({
      ...{ app: params.app, session, tableName, reader },
      writes: [{ fields: params.fields, held, recordId }],
    })
    const { app, fields } = params
    yield* refuseSelfLinkCycle({ app, session, tableName, recordId, fields })
    const [settled = fields] = yield* settleSignatureWrites({
      ...{ app, tableName, writes: [{ fields, held }] },
    })
    const m2mSpecs = getManyToManyFieldSpecs(params.app?.tables, tableName)
    const { baseFields, links } = splitManyToManyFields(settled, m2mSpecs)

    // Re-stamp every `updated-by`-typed column BY NAME with the updating actor
    // (created-by fields are never touched on update).
    const baseWithAuthorship = applyAuthorshipOverrides({
      ...{ phase: 'update', fields: baseFields, tables: params.app?.tables, tableName },
      userId: session.userId,
    })

    // A pure m2m PATCH targets a live row: a missing or deleted one is a 404.
    const writesRow = Object.keys(baseWithAuthorship).length > 0
    if (!writesRow && (yield* repo.getRecord(session, tableName, recordId)) === null) return {}

    const unlinks = yield* removedLinksOf({ ...params, tableName, recordId, reader, m2mSpecs })
    const { expectedUpdatedAt, auditContext, acceptedProposals, filesNamedBy } = params
    const rows = [{ recordId, fields: baseWithAuthorship }]
    const references = yield* admittedReferences({ session, app, tableName, rows, filesNamedBy })
    return yield* repo.updateRecord(session, tableName, recordId, {
      ...{ fields: baseWithAuthorship, app: params.app, links, unlinks },
      ...{ writeOnce: writeOnceColumnsOf(app, tableName), encrypted, references },
      ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
      ...(auditContext === undefined ? {} : { auditContext }),
      ...(acceptedProposals === undefined ? {} : { acceptedProposals }),
      ...onTheTransactionRow(params),
    })
  })

/** What the write runs on the row its transaction read: the table's rules, and its drafts. */
const onTheTransactionRow = ({
  judge,
  draftsOn,
}: Pick<BaseRecordUpdate, 'judge' | 'draftsOn'>) => ({
  ...(judge === undefined ? {} : { judge }),
  ...(draftsOn === undefined ? {} : { draftsOn }),
})

/** What an update writes, and who the record it hands back is read as. */
interface UpdateRecordParams {
  readonly fields: Readonly<Record<string, unknown>>
  readonly app: App
  readonly filesNamedBy: FilesNamedBy
  readonly userRole?: string
  /** The caller's groups: a field read grant may name a group. */
  readonly userGroups?: readonly string[]
  /**
   * Who a cleared many-to-many field is cleared for, when that is not the
   * session's own role — a run started by hand clears as its starter. Absent
   * with no `userRole` too, every link of a cleared field is removed.
   */
  readonly linkReader?: LinkReader
  /**
   * The `updatedAt` the caller last read. Checked inside the write itself: when
   * the record changed since, nothing is written and the program fails with
   * `StaleWriteError`.
   */
  readonly expectedUpdatedAt?: string
  /** The surface the change is recorded as made through (a form edit link). */
  readonly auditContext?: AuditContext
  /** The reviewed AI fields whose waiting proposal this update accepts (its history names them). */
  readonly acceptedProposals?: readonly string[]
  /**
   * `replace`: a many-to-many list in the change is the whole set of links the
   * writer keeps, so the readable links it leaves out are removed. Absent, a
   * list ADDS its links, as the records API documents.
   */
  readonly linkLists?: 'replace'
  /** The request origin, for the attachment URLs of the echo — as on create. */
  readonly origin?: string
  /** The table's business rules, judged inside the write on the row as it stands there. */
  readonly judge?: InTransactionRuleJudge | undefined
  /** Values the write adds once its transaction read the row (SQLite AI drafts), stored as written. */
  readonly draftsOn?: InTransactionDrafts | undefined
}

export function updateRecordProgram(
  session: Readonly<UserSession>,
  tableName: string,
  recordId: string,
  params: UpdateRecordParams
) {
  return Effect.gen(function* () {
    yield* refuseWhenNoSingleIdAddress(params.app, tableName)

    // The base row, with the many-to-many split and junction write (apart for the complexity cap)
    const storedForm = (fields: Readonly<Record<string, unknown>>) =>
      languageMergesIn(params.app, tableName, storedValuesIn(params.app?.tables, tableName, fields))
    const { draftsOn } = params
    const written = yield* resolveUpdatedBaseRecord(session, tableName, recordId, {
      ...params,
      fields: storedForm(params.fields),
      draftsOn:
        draftsOn &&
        ((row: Readonly<Record<string, unknown>> | undefined) => storedForm(draftsOn(row))),
    })

    // Pure m2m PATCH against a missing row: surface empty so the route 404s.
    if (Object.keys(written).length === 0) return {}

    // The answer holds no more than the writer's own read of the record.
    const [record = written] = yield* omitFromWriteEcho(
      params.app,
      tableName,
      [written],
      writeEchoReaderOf(session, params)
    )

    // Attachment fields carry their download URLs, as the create echo and a read do
    const enrich = yield* linkedAttachmentsFor(
      { app: params.app, tableName, session, userRole: params.userRole },
      attachmentUrlsOf(params.app, tableName, params.origin, yield* ProcessEnv),
      transformRecord(record, { app: params.app, tableName })
    )
    const transformed = enrich(transformRecord(record, { app: params.app, tableName }))

    const echoed = yield* echoedRecord(session, {
      ...{ record, transformed, written: params.fields, linkReader: params.linkReader },
      readable: { ...params, tableName, enrich },
    })

    // The colours as they stand once the write is made, those set beside it included.
    const colours = cellColorsBlock({ ...params, tableName, record: written })
    return { ...echoed, ...writeOnlyBlock({ ...params, tableName, record }), ...colours }
  }).pipe(
    announceRecordWrites(params.app),
    Effect.withSpan('tables.update-record-program', { attributes: { tableName, recordId } })
  )
}
