/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one door every stored file name goes through on its way into a record:
 * may whoever makes this write name this file, in this field?
 *
 * It is asked on the rows as they are about to be stored, after every mapping,
 * default and calculation, and what it answers is the only thing a write of
 * the record repositories takes (`AdmittedReferences`), so none can be made
 * without it. A road that judged its values earlier, to refuse them before it
 * stored anything, is not asked twice: what was admitted for the same writer
 * is noted with the write (`FilesStoredForWrite`), and only a file nobody has
 * judged yet is judged here. A write naming no file reads nothing.
 *
 * Inside a transaction shared by several writes, a file nobody judged before
 * it opened is refused: the catalogue is read on another connection, which on
 * SQLite would wait for that very transaction.
 */

import { Effect } from 'effect'
import { insideWriteUnit } from '@/application/ports/contracts/after-commit'
import { FilesStoredForWrite } from '@/application/ports/services/files-stored-for-write'
import { bucketForField } from '@/application/use-cases/buckets/attachment-fields'
import {
  ATTACHMENT_REFERENCE_REFUSAL,
  judgeAttachmentReferences,
  writerIdentity,
  type AttachmentWriter,
  type AttachmentReferenceRequirements,
} from '@/application/use-cases/buckets/validate-attachment-references'
import { DatabaseError, ValidationError } from '@/domain/errors'
import {
  mixesContentAndReference,
  referencesInCell,
} from '@/domain/models/app/buckets/attachment-reference-service'
import { isAttachmentFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { readHeldAttachmentRows } from './held-attachment-rows'
import { rawGetRecordProgram } from './read-record-programs'
import { namedReferences } from './written-references'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AdmittedReferences } from '@/application/ports/repositories/tables/record-write-references'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { App } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

/** One row about to be stored; `recordId` when it changes a record that exists. */
export interface RowToStore {
  readonly fields: Row
  readonly recordId?: string
}

/** A write about to store `rows` in one table. */
interface WriteToAdmit {
  readonly session: Readonly<UserSession>
  readonly app: App
  readonly tableName: string
  readonly rows: readonly RowToStore[]
  readonly filesNamedBy: FilesNamedBy
}

/** The files one row names that nobody has admitted yet, by field. */
interface UnjudgedRow {
  readonly at: number
  readonly recordId: string | undefined
  readonly named: Readonly<Record<string, readonly string[]>>
}

/** The whole write refused on one field of one row, with the one message of a refused file. */
const refusedAt = (record: number, field: string): Readonly<ValidationError> =>
  new ValidationError(ATTACHMENT_REFERENCE_REFUSAL, [
    { record, field, error: ATTACHMENT_REFERENCE_REFUSAL },
  ])

/** The table's fields that can name a stored file. */
const fileFieldsOf = (app: App, tableName: string): readonly string[] =>
  (findTableByName(app.tables, tableName)?.fields ?? [])
    .filter(({ type }) => isAttachmentFieldType(type))
    .map(({ name }) => name)

/** The rows naming a file `known` does not hold, each with those files alone. */
const unjudgedRows = (
  { app, tableName, rows }: WriteToAdmit,
  known: (field: string, key: string) => boolean
): readonly UnjudgedRow[] => {
  const fields = fileFieldsOf(app, tableName)
  if (fields.length === 0) return []
  return rows
    .map((row, at) => ({
      at,
      recordId: row.recordId,
      named: Object.fromEntries(
        fields
          .map((field) => {
            const keys = referencesInCell(row.fields[field])
            return [field, keys.filter((key) => !known(field, key))] as const
          })
          .filter(([, keys]) => keys.length > 0)
      ),
    }))
    .filter(({ named }) => Object.keys(named).length > 0)
}

/** The files this write stored itself, or that `writer` was admitted to name before it. */
const knownFiles = ({ tableName }: WriteToAdmit, writer: AttachmentWriter) =>
  Effect.gen(function* () {
    const notes = yield* FilesStoredForWrite
    const by = writerIdentity(writer)
    // By key alone: a key is drawn fresh for each stored file, and a form's file for a
    // column naming no bucket is stored in the app's first one.
    const stored = new Set((yield* notes.noted).map(({ key }) => key))
    const admitted = new Set(
      (yield* notes.admitted)
        .filter((file) => file.by === by && file.tableName === tableName)
        .map(({ field, key }) => `${field}/${key}`)
    )
    return (field: string, key: string): boolean =>
      stored.has(key) || admitted.has(`${field}/${key}`)
  })

/**
 * The files each row's record already holds, as `writer`'s own read serves
 * them; `undefined` for a row that is created, which is not one holding none.
 */
const heldBy = (write: WriteToAdmit, writer: AttachmentWriter, row: UnjudgedRow) => {
  if (row.recordId === undefined) return Effect.undefined
  if (writer.app !== undefined) return Effect.succeed<readonly Row[]>([])
  return readHeldAttachmentRows({
    ...{ session: write.session, app: write.app, tableName: write.tableName },
    ...{ recordIds: [row.recordId], fields: row.named, servedTo: { userId: writer.userId } },
  })
}

/** Judge every file nobody admitted yet for `writer`; the first refused one fails the write. */
const judgeForWriter = (write: WriteToAdmit, writer: AttachmentWriter) =>
  Effect.gen(function* () {
    const unjudged = unjudgedRows(write, yield* knownFiles(write, writer))
    const [first] = unjudged
    if (first === undefined) return
    if (yield* insideWriteUnit) {
      yield* Effect.logWarning(
        `[tables] a write of '${write.tableName}' named a file no check had judged before its transaction opened: refused`
      )
      return yield* Effect.fail(refusedAt(first.at, Object.keys(first.named)[0] ?? ''))
    }
    const rows = yield* Effect.forEach(unjudged, (row) =>
      Effect.map(heldBy(write, writer, row), (held) => ({
        ...{ tableName: write.tableName, fields: row.named, held },
      }))
    )
    const failures = yield* judgeAttachmentReferences({ app: write.app, writer, rows })
    const at = failures.findIndex((failure) => failure !== undefined)
    const failure = failures[at]
    if (failure === undefined) return
    return yield* Effect.fail(
      failure._tag === 'AttachmentReferenceRefused'
        ? refusedAt(unjudged[at]?.at ?? 0, failure.field)
        : new DatabaseError('Failed to read the files a write names', failure.cause)
    )
  })

/** Refuse any file but `files` and those each record already holds: no person names one here. */
const judgeForEngine = (
  write: WriteToAdmit,
  files: readonly { readonly key: string; readonly bucket: string }[]
) =>
  Effect.gen(function* () {
    const { app, tableName, session } = write
    const stored = new Set(files.map(({ key, bucket }) => `${bucket}/${key}`))
    const unjudged = unjudgedRows(write, (field, key) =>
      stored.has(`${bucketForField({ app, tableName }, field)}/${key}`)
    )
    yield* Effect.forEach(unjudged, ({ at, recordId, named }) =>
      Effect.gen(function* () {
        const held =
          recordId === undefined
            ? null
            : yield* rawGetRecordProgram(session, tableName, recordId, app)
        const refused = Object.entries(named).find(([field, keys]) => {
          const kept = referencesInCell(held?.[field])
          return keys.some((key) => !kept.includes(key))
        })
        if (refused !== undefined) return yield* Effect.fail(refusedAt(at, refused[0]))
      })
    )
  })

/** The first field sending a file's bytes and naming a stored one at once, which nobody may. */
const mixedValue = ({ app, tableName, rows }: WriteToAdmit) => {
  const fields = fileFieldsOf(app, tableName)
  return rows
    .map((row, at) => ({
      at,
      field: fields.find((name) => mixesContentAndReference(row.fields[name])),
    }))
    .find(({ field }) => field !== undefined)
}

/** Whether every file `write` names may be named, asked of whoever names them. */
const judged = (
  write: WriteToAdmit
): Effect.Effect<void, ValidationError | DatabaseError, AttachmentReferenceRequirements> => {
  const { filesNamedBy } = write
  // The operator's own seed and the app's own configuration ask nobody.
  if (filesNamedBy.asks === 'nobody') {
    if (filesNamedBy.because === 'seeded' || filesNamedBy.because === 'configured') {
      return Effect.void
    }
    return judgeForEngine(
      write,
      filesNamedBy.because === 'stored-by-the-engine' ? filesNamedBy.files : []
    )
  }
  const mixed = mixedValue(write)
  return mixed?.field === undefined
    ? judgeForWriter(write, filesNamedBy.writer)
    : Effect.fail(refusedAt(mixed.at, mixed.field))
}

/**
 * Everything the `rows` about to be stored name, once whoever names them was
 * found to have the right to: the one value a record write takes. A seed's
 * accounts alone are confirmed, its operator putting the files in place.
 */
export const admittedReferences = Effect.fn('tables.admitted-references')(function* (
  write: WriteToAdmit
) {
  yield* judged(write)
  const { app, tableName, rows, filesNamedBy } = write
  const seeded = filesNamedBy.asks === 'nobody' && filesNamedBy.because === 'seeded'
  return namedReferences(
    app,
    tableName,
    rows.map(({ fields }) => fields),
    seeded ? 'accounts' : 'all'
  ) as AdmittedReferences
})
