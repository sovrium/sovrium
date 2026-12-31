/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Confining the files an attachment column may REFERENCE.
 *
 * Storage keys are not secret — the upload response returns them and the record
 * enricher publishes them — and every reader downstream of a record trusts the
 * keys it carries: the attachment URL, the `storeMetadata` enrichment, the
 * automation `file:*` and `ai:transcribe` steps. So a record write that names a
 * key is a READ of that file by proxy, and it must be held to the rule a direct
 * read is held to.
 *
 * A referenced key is admitted only when all three hold:
 *
 * 1. the storage catalog has a row for it, with a recorded bucket;
 * 2. that bucket is the one the column writes to;
 * 3. the writer may download from that bucket, under the SAME rule the bucket
 *    `GET` route applies — `public` short-circuits, a declared `download` is
 *    enforced with the admin override, an undeclared one requires a session,
 *    and the bucket's download condition is judged for her on the file. A file
 *    a feature of the engine keeps must also open to her there
 *    (`openedByItsFeature`).
 *    An automation step writing as nobody instead needs its own run to have
 *    stored the key there. A chat upload's key (`ai-chat/`, any letter case)
 *    is never admitted: the chat alone serves it. In an app serving several
 *    organisations a file of none, and one given to an organisation as it opens,
 *    answer to `referenced-file-organization.ts` as well.
 *
 * Every failure is ONE refusal carrying ONE message. The three conditions are
 * all evaluated for every reference — the catalog is read even when the role
 * check has already failed — so neither the wording nor the work done tells a
 * caller whether the file exists. The files one write names are judged
 * together: the catalogue is asked for lists of names, never once per name, and
 * what a bucket's condition reads about the writer is read once per bucket.
 *
 * A value that carries a file's bytes and names a stored file as well is
 * refused with the same message, whoever sends it.
 *
 * Out of scope by construction: inline `{ name, content }` payloads that name
 * nothing (the write stores them into the column's bucket itself), whatever a caller marks as
 * exempt — the multipart form path, whose files were uploaded by the very
 * request being validated — and a key the stored row already holds in the
 * same field, which an update sending it back names anew without referencing
 * anything new. Rows already stored and seeds are never re-read.
 */

import { Data, Effect } from 'effect'
import {
  FilesStoredForWrite,
  type FileAdmittedForWrite,
} from '@/application/ports/services/files-stored-for-write'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { resolveDownloadBucket } from '@/application/use-cases/buckets/resolve-bucket'
import { organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import {
  extractAttachmentReferences,
  mixesContentAndReference,
} from '@/domain/models/app/buckets/attachment-reference-service'
import { isAttachmentFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import { resolveStoragePublicAccess } from '@/domain/models/process-env/storage/storage-public-access'
import {
  bucketForField,
  newAttachmentReferences,
  scopedTable,
  type AttachmentScope,
} from './attachment-fields'
import { storageUnavailable } from './errors'
import { organizationAnswers, type NamingColumn } from './referenced-file-organization'
import {
  downloadConditionOf,
  openedByItsFeature,
  writerMayDownload,
  type AttachmentWriter,
  type JudgedWriter,
} from './referenced-file-permission'
import { storedFileFactsOf } from './stored-file-facts'
import type { EngineFileRequirements } from './engine-file-owner'
import type { AttachmentStorageUnavailable } from './errors'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'

export type { AttachmentWriter } from './referenced-file-permission'

/** The one message every refused reference carries, whatever the reason. */
export const ATTACHMENT_REFERENCE_REFUSAL =
  "Attachment must reference a file uploaded to this field's bucket that you can access"

/** A referenced file failed at least one of the three conditions. */
export class AttachmentReferenceRefused extends Data.TaggedError('AttachmentReferenceRefused')<{
  readonly message: string
  readonly field: string
}> {}

/** The new references one column of one row makes. */
interface ColumnReferences extends NamingColumn {
  readonly field: string
  readonly bucket: string
  /** A value that carries a file's bytes and names a stored one: refused whoever sends it. */
  readonly mixed: boolean
}

/** The fields of `row` that can name a stored file, each with the bucket it must be in. */
const fileFieldsOf = (app: App, { tableName, answers }: Readonly<AttachmentWriteRow>) =>
  answers ??
  (scopedTable({ app, tableName })?.fields ?? [])
    .filter(({ type }) => isAttachmentFieldType(type))
    .map(({ name }) => ({ name, bucket: bucketForField({ app, tableName }, name) }))

/** The files `row` names in `field` that are neither held there nor known to this write. */
export const newReferencesOf = (
  { fields, held, known }: Readonly<AttachmentWriteRow>,
  field: string
): readonly string[] => {
  const already = known?.(field) ?? []
  return newAttachmentReferences(field, fields, held ?? []).filter((key) => !already.includes(key))
}

/** The columns of `row` that name files it did not hold, in the table's order. */
const referencesOf = (app: App, row: Readonly<AttachmentWriteRow>): readonly ColumnReferences[] =>
  fileFieldsOf(app, row)
    .filter(({ name }) => name in row.fields && row.exemptFields?.has(name) !== true)
    .map(({ name, bucket }) => ({
      ...{ field: name, bucket, tableName: row.tableName, givenBy: row.givenBy },
      creates: row.held === undefined,
      keys: newReferencesOf(row, name),
      mixed: mixesContentAndReference(row.fields[name]),
    }))
    .filter(({ keys, mixed }) => mixed || keys.length > 0)

/** What judging references reads: the catalogue, the writer, and what opens a file to her. */
export type AttachmentReferenceRequirements = StorageService | EngineFileRequirements

/** Why one row is not written: a reference refused, or a catalog that could not be read. */
export type AttachmentReferenceFailure = AttachmentReferenceRefused | AttachmentStorageUnavailable

/**
 * What the catalogue records of every key `columns` name in `bucket`, and what
 * the organisations answer about each: one failure when it cannot be read.
 */
const cataloguedIn = (
  { app, writer }: JudgedWriter,
  bucket: string,
  columns: readonly ColumnReferences[]
) =>
  Effect.gen(function* () {
    const files = yield* storedFileFactsOf(
      bucket,
      columns.flatMap(({ keys }) => keys)
    )
    const answerOf = yield* organizationAnswers(
      {
        ...{ app, bucket: resolveDownloadBucket(app, bucket), asApp: writer.app !== undefined },
        userId: writer.authenticated ? writer.userId : undefined,
      },
      columns,
      files
    )
    return { files, answerOf }
  })

/**
 * The judge of one bucket's references: conditions (1) and (2) read for every
 * key named there at once (`storedFileFactsOf`: a catalogue row under this very
 * bucket), and the writer's condition loaded once. Absent, unbound,
 * bound-elsewhere and another organisation's are all the same missing entry —
 * the refusal must not tell them apart. A catalog that cannot be read at all is
 * NOT a verdict about the key: it fails as {@link AttachmentStorageUnavailable}
 * (503 on the records API), exactly as the `maxFileSize` rule does when it
 * cannot read the bytes.
 */
const bucketJudge = (judged: JudgedWriter, bucket: string, columns: readonly ColumnReferences[]) =>
  Effect.gen(function* () {
    const catalogued = yield* Effect.result(cataloguedIn(judged, bucket, columns))
    const passes = yield* downloadConditionOf(judged, bucket)
    const opens = yield* openedByItsFeature(
      judged,
      bucket,
      columns.flatMap(({ keys }) => keys)
    )
    return (column: ColumnReferences): Readonly<AttachmentReferenceFailure> | undefined => {
      const { field, keys, mixed } = column
      if (catalogued._tag === 'Failure') {
        const unreadable = storageUnavailable(field, 'the storage catalog could not be read')
        return unreadable(catalogued.failure)
      }
      const { files, answerOf } = catalogued.success
      const answers = keys.map((key) => answerOf(column, key))
      const unread = answers.find((answer) => 'unread' in answer)
      if (unread !== undefined && 'unread' in unread) {
        const reason = 'the records naming the file could not be read'
        return storageUnavailable(field, reason)(unread.unread)
      }
      // Every condition is evaluated for every key, so a refusal costs the same
      // work whether or not the file exists.
      const verdicts = keys.map((key, at) => {
        const row = files.get(key)
        const answer = answers[at]
        const mayDownload = writerMayDownload(judged, column, key) && opens(key)
        const admitted =
          row !== undefined &&
          passes({ key, uploadedBy: row.uploadedBy, mimeType: row.contentType })
        return (
          mayDownload && admitted && answer !== undefined && 'admits' in answer && answer.admits
        )
      })
      return !mixed && verdicts.every(Boolean)
        ? undefined
        : new AttachmentReferenceRefused({ message: ATTACHMENT_REFERENCE_REFUSAL, field })
    }
  })

/** One row a write carries, with what it may name without being judged. */
export interface AttachmentWriteRow {
  readonly tableName: string
  readonly fields: Readonly<Record<string, unknown>>
  /**
   * A form's answers that fill no column, each with the bucket of its question,
   * judged in place of a table's attachment columns.
   */
  readonly answers?: readonly { readonly name: string; readonly bucket: string }[]
  /** Columns whose values this request uploaded itself (multipart forms). */
  readonly exemptFields?: ReadonlySet<string>
  /**
   * The stored rows (or submission) the write lands on, as they stand: a key
   * each of them already holds in the same field is no new reference. Empty
   * when they could not be read, which exempts nothing; absent on a create.
   */
  readonly held?: readonly Readonly<Record<string, unknown>>[] | undefined
  /**
   * The files this very write stored, or was already admitted to name, in a
   * field. Apart from `held`: a create names them and is a create still.
   */
  readonly known?: ((field: string) => readonly string[]) | undefined
  /**
   * The accounts whose own files the write may give to the organisation it
   * opens; absent for every other write. The writer is then judged with the
   * roles of the owner of that organisation.
   */
  readonly givenBy?: readonly string[] | undefined
}

/** Input to {@link judgeAttachmentReferences}. */
export interface JudgeAttachmentReferencesInput {
  readonly app: App
  readonly writer: AttachmentWriter
  readonly rows: readonly AttachmentWriteRow[]
}

/**
 * Who `writer` is in the notes of one write: a person by her account, an app's
 * own step, or whoever is signed out.
 */
export const writerIdentity = (writer: AttachmentWriter): string => {
  if (writer.app !== undefined) return 'app'
  return writer.authenticated ? `person:${writer.userId ?? ''}` : 'signed-out'
}

/** Every file an admitted row names, noted so the write itself asks nothing twice. */
const admittedBy = (
  { app, writer }: Readonly<JudgeAttachmentReferencesInput>,
  row: Readonly<AttachmentWriteRow>
): readonly FileAdmittedForWrite[] =>
  fileFieldsOf(app, row).flatMap(({ name: field }) =>
    extractAttachmentReferences(row.fields[field]).map((key) => ({
      ...{ by: writerIdentity(writer), tableName: row.tableName, field, key },
    }))
  )

/**
 * Why each row of one write is refused, `undefined` for a row whose references
 * are all admissible: the first refused column of the row, in the table's
 * order. The rows are judged together, so a write of a thousand rows reads the
 * catalogue once per list of names and the writer's facts once per bucket. Only
 * columns a row SUPPLIES are inspected, which is what keeps a partial update of
 * a row holding a seeded or legacy reference writable through its other columns.
 */
export const judgeAttachmentReferences = (
  input: Readonly<JudgeAttachmentReferencesInput>
): Effect.Effect<
  readonly (AttachmentReferenceFailure | undefined)[],
  never,
  AttachmentReferenceRequirements
> =>
  Effect.gen(function* () {
    const { app, writer } = input
    const judged: JudgedWriter = {
      ...{ app, writer },
      publicAccess: resolveStoragePublicAccess(yield* ProcessEnv),
      held: yield* organizationRolesHeldBy(writer.userId),
    }
    const rows = input.rows.map((row) => referencesOf(app, row))
    const byBucket = Map.groupBy(rows.flat(), ({ bucket }) => bucket)
    const judges = new Map(
      yield* Effect.forEach([...byBucket], ([bucket, columns]) =>
        Effect.map(bucketJudge(judged, bucket, columns), (judge) => [bucket, judge] as const)
      )
    )
    const failures = rows.map((columns) =>
      columns
        .map((column) => judges.get(column.bucket)?.(column))
        .find((failure) => failure !== undefined)
    )
    const { noteAdmitted } = yield* FilesStoredForWrite
    yield* noteAdmitted(
      input.rows
        .filter((_, index) => failures[index] === undefined)
        .flatMap((row) => admittedBy(input, row))
    )
    return failures
  }).pipe(Effect.withSpan('attachments.judge-references'))

/** Input to {@link validateAttachmentReferences}: one row, and its writer. */
export interface ValidateAttachmentReferencesInput extends Omit<AttachmentWriteRow, 'tableName'> {
  readonly scope: AttachmentScope
  readonly writer: AttachmentWriter
}

/**
 * Refuse a write of one row whose attachment columns reference a file outside
 * the column's bucket or outside the writer's reach
 * ({@link judgeAttachmentReferences}, for that row alone).
 */
export const validateAttachmentReferences = ({
  scope,
  writer,
  ...row
}: Readonly<ValidateAttachmentReferencesInput>): Effect.Effect<
  void,
  AttachmentReferenceFailure,
  AttachmentReferenceRequirements
> =>
  judgeAttachmentReferences({
    app: scope.app,
    writer,
    rows: [{ ...row, tableName: scope.tableName }],
  }).pipe(
    Effect.flatMap(([failure]) => (failure === undefined ? Effect.void : Effect.fail(failure))),
    Effect.withSpan('attachments.validate-references')
  )
