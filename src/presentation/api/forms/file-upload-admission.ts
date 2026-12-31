/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Data, Effect } from 'effect'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { checkStorageQuota } from '@/application/use-cases/buckets/bucket-file-programs'
import { resolveUploadBucket } from '@/application/use-cases/buckets/resolve-bucket'
import {
  checkUploadFile,
  checkUploadSize,
  resolveMaxFileSize,
} from '@/application/use-cases/buckets/upload-policy'
import { writeOwnerGoneIn } from '@/domain/errors/organization-erasing-error'
import {
  boundColumnTypes,
  fileFieldNames,
  isFileField,
} from '@/domain/models/app/forms/form-access-link-service'
import { fieldSubmitIdentifier } from '@/domain/models/app/forms/form-field-helpers'
import { fileColumnOf, isMappedQuestion } from '@/domain/models/app/forms/form-file-column-service'
import {
  admitFormFile,
  type FormFileFieldLimits,
} from '@/domain/models/app/forms/form-file-upload-validation'
import { logError } from '@/infrastructure/logging/logger'
import { SpooledFormFile } from '@/presentation/api/runtime/spooled-form-file'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { StorageService, UploadContent } from '@/application/ports/services/storage-service'
import type { ByteSample } from '@/domain/kernel/identity/attachment-content-type'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { FilesPastNumber } from '@/domain/models/app/forms/form-file-count-service'

/**
 * The server-side gate every file of a form submission passes before anything
 * is stored.
 *
 * Two tiers, both answered on the file's bytes as read:
 *
 *  1. The FIELD — its `accept` list and `maxFileSize`, judged by
 *     {@link admitFormFile} on the content as well as on the claim.
 *  2. The BUCKET the field uploads into — the very `checkUploadFile` policy the
 *     bucket endpoint runs (filename, the bucket's or the instance's size cap,
 *     its `allowedMimeTypes`), so the form road cannot store what the bucket
 *     road refuses.
 *
 * A refusal names the field and says whether it was the size (413) or anything
 * else (400). The caller checks EVERY file before uploading the first, so a
 * refused submission stores nothing.
 *
 * A file the server could not read or store is the server's fault, not the
 * visitor's: {@link failGenerically} logs the cause, naming the form, and answers
 * a {@link FormUploadError} whose message carries none of it.
 */

/** A file of the submission the server will not store. */
export class FormUploadRefusedError extends Data.TaggedError('FormUploadRefusedError')<{
  readonly fieldName: string
  readonly reason: 'type' | 'size'
  readonly message: string
}> {}

/**
 * A posted file, read, with the field it was posted on: the bytes the content
 * judge reads (the whole file, or the sample of its two ends a spooled file
 * carries; either way `bytes.length` is its size), and what the store reads.
 */
export interface ReadFormFile {
  readonly field: string
  readonly file: File
  readonly bytes: Uint8Array | ByteSample
  readonly content: UploadContent
}

/** A file the gate admitted, with the type to store and the bucket it goes to. */
export interface AdmittedFormFile extends ReadFormFile {
  readonly mimeType: string
  readonly bucketName: string
}

/**
 * A file posted under a name on which the form takes no file: a name it does
 * not declare, or a declared field that takes text. The message is one fixed
 * sentence that never repeats the posted name.
 */
export class FormUndeclaredFileError extends Data.TaggedError('FormUndeclaredFileError')<{
  readonly message: string
}> {}

/**
 * An answer naming more stored files than its field takes, answered as a file
 * sent past that number is.
 */
export class FormFilesPastNumberError extends Data.TaggedError(
  'FormFilesPastNumberError'
)<FilesPastNumber> {}

/** The one sentence a file under a name that takes none is answered with. */
export const UNDECLARED_FILE_MESSAGE = 'This form does not take a file under that name.'

/**
 * Refuse a submission that posts a file under any name other than a field the
 * form declares AND that takes a file — before a single byte is read or stored.
 */
export const refuseUndeclaredFileFields = (
  app: Readonly<App>,
  form: Readonly<Form>,
  postedFields: readonly string[]
): Effect.Effect<void, FormUndeclaredFileError> => {
  const accepted = fileFieldNames(form, app.tables)
  return postedFields.every((field) => accepted.has(field))
    ? Effect.void
    : Effect.fail(new FormUndeclaredFileError({ message: UNDECLARED_FILE_MESSAGE }))
}

/** The files of a submission would take storage past `STORAGE_MAX_TOTAL_SIZE`. */
export class FormStorageQuotaError extends Data.TaggedError('FormStorageQuotaError')<{
  readonly message: string
}> {}

/**
 * Refuse a submission whose files, together, would take storage past a set
 * `STORAGE_MAX_TOTAL_SIZE` — the cap the bucket upload endpoint applies. Unset,
 * every size fits. Checked once all files are admitted, before the first upload.
 */
export const refuseOverStorageQuota = (
  incomingBytes: number
): Effect.Effect<void, FormStorageQuotaError, StorageService | OrganizationBoundary> =>
  checkStorageQuota(incomingBytes).pipe(
    Effect.flatMap((verdict) =>
      verdict.kind === 'exceeded'
        ? Effect.fail(new FormStorageQuotaError({ message: 'Storage quota exceeded' }))
        : Effect.void
    )
  )

/** What the column `field` fills declares about its files, in the words of a form's field. */
const columnLimits = (
  app: Readonly<App>,
  form: Readonly<Form>,
  field: string
): FormFileFieldLimits => {
  const { allowedFileTypes, maxFileSize } = fileColumnOf(form, app.tables, field) ?? {}
  return {
    ...(allowedFileTypes === undefined ? {} : { accept: allowedFileTypes.join(',') }),
    ...(maxFileSize === undefined ? {} : { maxFileSize }),
  }
}

/**
 * Every limit a file sent under `field` is held to; none for a key that takes
 * no file. A field bound to a column says what it takes in the column's place,
 * as the page draws it; a question `submitTo.mapping` sends to one is held to
 * its own limits and to the column's.
 */
const limitsOf = (
  app: Readonly<App>,
  form: Readonly<Form>,
  field: string
): readonly FormFileFieldLimits[] => {
  const declared = form.fields.find((candidate) => fieldSubmitIdentifier(candidate) === field)
  if (declared === undefined || !isFileField(declared, boundColumnTypes(form, app.tables)))
    return []
  if (declared.kind !== 'table-field' && declared.kind !== 'standalone') return []
  const own = {
    ...(declared.accept === undefined ? {} : { accept: declared.accept }),
    ...(declared.maxFileSize === undefined ? {} : { maxFileSize: declared.maxFileSize }),
  }
  const column = columnLimits(app, form, field)
  return isMappedQuestion(form, field) ? [own, column] : [{ ...column, ...own }]
}

/** The largest file the limits of `field` take, when one says. */
const largestTaken = (
  app: Readonly<App>,
  form: Readonly<Form>,
  field: string
): number | undefined => {
  const sizes = limitsOf(app, form, field).flatMap(({ maxFileSize }) => maxFileSize ?? [])
  return sizes.length === 0 ? undefined : Math.min(...sizes)
}

/** The bucket a field's files go to, as `resolveFormBucket` names it, when the app declares it. */
type BucketOf = (field: string) => string

/**
 * The largest file `field` takes: the smaller of the field's `maxFileSize` and
 * its bucket's cap (the bucket's own, else `STORAGE_MAX_FILE_SIZE`). A posted
 * file is counted against it as it arrives.
 */
export const fileCapOf =
  (app: Readonly<App>, form: Readonly<Form>, bucketOf: BucketOf, env: ProcessEnvShape) =>
  (field: string): number | undefined => {
    const bucket = resolveUploadBucket(app, bucketOf(field))
    const caps = [
      largestTaken(app, form, field),
      bucket === undefined ? undefined : resolveMaxFileSize(bucket, env)?.limit,
    ].filter((cap): cap is number => cap !== undefined)
    return caps.length === 0 ? undefined : Math.min(...caps)
  }

/** The refusal of a file of `size` bytes on `field`, worded as the admission words it. */
export const fileTooLargeRefusal =
  (app: Readonly<App>, form: Readonly<Form>, bucketOf: BucketOf, env: ProcessEnvShape) =>
  (field: string, size: number): FormUploadRefusedError => {
    const maxFileSize = largestTaken(app, form, field)
    const bucket = resolveUploadBucket(app, bucketOf(field))
    const rejection = bucket === undefined ? undefined : checkUploadSize(bucket, size, env)
    const message =
      maxFileSize !== undefined && size > maxFileSize
        ? `is larger than the ${maxFileSize} bytes this field accepts`
        : (rejection?.message ?? 'is larger than this field accepts')
    return new FormUploadRefusedError({ fieldName: field, reason: 'size', message })
  }

/**
 * Admit one read file, or refuse it naming its field. `bucketName` is the
 * bucket the field uploads into, resolved by the caller; the bucket's caps are
 * read from the program's environment (`ProcessEnv`).
 */
export const admitReadFormFile = (
  app: Readonly<App>,
  form: Readonly<Form>,
  read: Readonly<ReadFormFile>,
  bucketName: string
): Effect.Effect<AdmittedFormFile, FormUploadRefusedError> => {
  const posted = { name: read.file.name, declaredType: read.file.type, bytes: read.bytes }
  const verdicts = limitsOf(app, form, read.field).map((limits) => admitFormFile(limits, posted))
  const verdict =
    verdicts.find(({ admitted }) => !admitted) ?? verdicts[0] ?? admitFormFile({}, posted)
  if (!verdict.admitted) {
    return Effect.fail(
      new FormUploadRefusedError({
        fieldName: read.field,
        reason: verdict.reason,
        message: verdict.message,
      })
    )
  }
  const bucket = resolveUploadBucket(app, bucketName)
  return Effect.flatMap(Effect.service(ProcessEnv), (env) => {
    const rejection =
      bucket === undefined
        ? undefined
        : checkUploadFile(
            bucket,
            { name: read.file.name, size: read.bytes.length, type: verdict.mimeType },
            env
          )
    if (rejection !== undefined) {
      return Effect.fail(
        new FormUploadRefusedError({
          fieldName: read.field,
          reason: rejection.reason === 'file-too-large' ? 'size' : 'type',
          message: rejection.message,
        })
      )
    }
    return Effect.succeed({ ...read, mimeType: verdict.mimeType, bucketName })
  })
}

/**
 * A file of the submission the server could not read or store. It carries a
 * cause only when the submitter's account is gone, which has an answer of its own.
 */
export class FormUploadError extends Data.TaggedError('FormUploadError')<{
  readonly message: string
  readonly cause?: unknown
}> {}

/** What the visitor is told when storing a file fails: the cause stays on the server. */
const UPLOAD_FAILED_MESSAGE = 'The file could not be stored. Please try again later.'

/** The tag of the failure inside `cause`, for the server log line. */
const failureTag = (cause: Cause.Cause<unknown>): string => {
  const failure = Cause.squash(cause)
  if (typeof failure === 'object' && failure !== null && '_tag' in failure) {
    return String(failure._tag)
  }
  return failure instanceof Error ? failure.name : 'unknown failure'
}

/**
 * Log why storing a file for `formName` failed, then answer the generic
 * {@link FormUploadError}: the storage layer's own text never reaches the visitor.
 */
export const failGenerically =
  (formName: string, step: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, FormUploadError, R> =>
    effect.pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          logError(`[forms] ${step} for form "${formName}" failed (${failureTag(cause)})`, cause)
        })
      ),
      Effect.mapError((failure) => {
        const cause = writeOwnerGoneIn(failure) ? { cause: failure } : {}
        return new FormUploadError({ message: UPLOAD_FAILED_MESSAGE, ...cause })
      })
    )

/** The bytes of a posted file could not be read. */
class UploadedFileReadError extends Data.TaggedError('UploadedFileReadError')<{
  readonly cause: unknown
}> {}

/**
 * Read one posted file: a spooled file is already counted and sampled, and is
 * stored from its spool; any other is read whole.
 */
export const readOne = (
  formName: string,
  field: string,
  file: File
): Effect.Effect<ReadFormFile, FormUploadError> =>
  file instanceof SpooledFormFile
    ? Effect.succeed({ field, file, bytes: file.sample, content: file.content })
    : readWhole(formName, field, file)

const readWhole = (
  formName: string,
  field: string,
  file: File
): Effect.Effect<ReadFormFile, FormUploadError> =>
  Effect.tryPromise({
    try: () => file.arrayBuffer(),
    catch: (cause) => new UploadedFileReadError({ cause }),
  }).pipe(
    failGenerically(formName, 'reading an uploaded file'),
    Effect.map((buffer) => {
      const bytes = new Uint8Array(buffer)
      return { field, file, bytes, content: bytes }
    })
  )
