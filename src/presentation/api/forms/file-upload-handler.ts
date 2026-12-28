/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { resolveFormBucket } from '@/domain/models/app/app-form-bucket-service'
import { fileColumnOf } from '@/domain/models/app/forms/form-file-column-service'
import {
  admitReadFormFile,
  readOne,
  refuseOverStorageQuota,
  refuseUndeclaredFileFields,
  type AdmittedFormFile,
  type FormStorageQuotaError,
  type FormUndeclaredFileError,
  type FormUploadError,
  type FormUploadRefusedError,
} from '@/presentation/api/forms/file-upload-admission'
import { parseIndexedKey } from '@/presentation/api/runtime/multipart-file-count'
import { describeOne, uploadOne, type PlaceFile } from './file-upload-placement'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * [internal ref] (file-uploads): server-side multipart-to-canonical-metadata pipeline.
 *
 * The standalone `/api/forms/:name/submissions` endpoint accepts both JSON
 * and multipart bodies. When the body is multipart, individual `File`
 * entries arrive in the parsed payload — this module handles uploading
 * each File to the form's resolved storage bucket and replacing the raw
 * File with canonical `{ key, url, name, size, mimeType }` metadata that the
 * downstream `submitFormProgram` writes into `submitTo.table` (now JSONB
 * for form-referenced single-attachment columns — see `schema-initializer
 * .upgradeFormReferencedAttachments`) and the form-trigger envelope.
 *
 * Indexed array keys (`attachments[0]`, `attachments[1]`) coming from the
 * inline runtime's multipart body are normalized to a single
 * `attachments` array of metadata. Bare repeated keys (`attachments`,
 * `attachments`) parsed by Hono's `parseBody({ all: true })` are also
 * collapsed to the same array shape so the column write stays uniform.
 */

type FileGroup = readonly [field: string, files: readonly File[]]

/**
 * The files of the parsed body, grouped by the field they were posted on.
 *
 * Three ways of naming them are read:
 *   - Plain `name -> File` entries.
 *   - Repeated `name -> File[]` arrays.
 *   - Indexed `name[index] -> File` entries from the inline runtime's
 *     multipart submission, put back in the order of their index after any
 *     file posted under the plain name.
 *
 * One pass over the entries: a sender chooses how many names a post carries.
 */
const groupFilesByField = (body: Readonly<Record<string, unknown>>): readonly FileGroup[] => {
  const posted = Object.entries(body).flatMap(([key, value]) => {
    const { field, index } = parseIndexedKey(key) ?? { field: key, index: -1 }
    return (Array.isArray(value) ? value : [value])
      .filter((entry): entry is File => entry instanceof File)
      .map((file) => ({ field, index, file }))
  })
  return Array.from(
    Map.groupBy(posted, ({ field }) => field),
    ([field, files]): FileGroup => [
      field,
      files.toSorted((a, b) => a.index - b.index).map(({ file }) => file),
    ]
  )
}

/**
 * The attachment fields whose values this multipart body UPLOADS itself.
 *
 * {@link transformMultipartFiles} replaces each of them with the metadata of a
 * file it has just stored in the column's own bucket, so they are valid by
 * construction and exempt from the attachment-reference confinement — which
 * must still inspect every OTHER field, since a multipart body can carry a
 * plain-text key as easily as a JSON one.
 */
export const multipartFileFieldNames = (
  body: Readonly<Record<string, unknown>>
): ReadonlySet<string> => new Set(groupFilesByField(body).map(([field]) => field))

/**
 * Decide whether a file field on the submission body should produce an
 * array (multi-attachment) or a single object (single-attachment).
 * Resolution:
 *   - When the question fills a `multiple-attachments` column, by its own
 *     name or by `submitTo.mapping`, always produce an array.
 *   - When it fills a `single-attachment` column, always
 *     produce a single object (or null when no file was uploaded).
 *   - A question filling no attachment column falls back to "array
 *     when more than one File arrived" so the runtime contract still
 *     works for free-form attachment groups.
 */
const isMultiFileField = (
  app: Readonly<App>,
  form: Readonly<Form>,
  fieldName: string,
  fileCount: number
): boolean => {
  const column = fileColumnOf(form, app.tables, fieldName)
  return column === undefined ? fileCount > 1 : column.type === 'multiple-attachments'
}

type FileGroupOf<T> = readonly [field: string, files: readonly T[]]

/**
 * Read every file of the submission, then admit every one of them, before the
 * first upload — so a refused file leaves nothing stored.
 */
const admitAllFiles = (
  app: Readonly<App>,
  form: Readonly<Form>,
  grouped: readonly FileGroup[]
): Effect.Effect<
  readonly FileGroupOf<AdmittedFormFile>[],
  FormUploadError | FormUploadRefusedError
> =>
  Effect.forEach(grouped, ([field, files]) => {
    const bucketName = resolveFormBucket(app, form, field)
    return Effect.forEach(files, (file) =>
      readOne(form.name, field, file).pipe(
        Effect.flatMap((read) => admitReadFormFile(app, form, read, bucketName))
      )
    ).pipe(Effect.map((admitted): FileGroupOf<AdmittedFormFile> => [field, admitted]))
  })

/**
 * Upload every File found in `body` to the form's resolved bucket and
 * return a new body with the File values replaced by canonical metadata.
 * Plain (non-File) entries pass through untouched. Indexed-array keys
 * (`attachments[0]`, `attachments[1]`) are collapsed to a single
 * `attachments` array.
 *
 * A file is taken only under a field the form declares that takes a file; any
 * other name fails the whole submission with {@link FormUndeclaredFileError}
 * before a byte is read. Every file is then checked against its field's
 * `accept` and `maxFileSize` and its bucket's policy, and all of them together
 * against a set `STORAGE_MAX_TOTAL_SIZE`; one refusal fails the whole
 * submission before anything is stored.
 *
 * A signed-in `submitter` is recorded as the uploader of every stored file.
 *
 * When no Files are present, returns the original body unchanged so the
 * function is safe to call on JSON submissions too.
 */
export const transformMultipartFiles = (
  app: Readonly<App>,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  submitter?: { readonly userId: string }
) =>
  replaceMultipartFiles(app, form, body, (formName, admitted) =>
    uploadOne(formName, admitted, submitter?.userId)
  )

/**
 * Every check {@link transformMultipartFiles} makes, and no upload: each File is
 * replaced by the metadata it would have had. A draft's preview takes its files
 * this way, so nothing reaches the storage and no quota is spent.
 */
export const checkMultipartFiles = (
  app: Readonly<App>,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>
) => replaceMultipartFiles(app, form, body, describeOne)

const replaceMultipartFiles = (
  app: Readonly<App>,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  place: PlaceFile
): Effect.Effect<
  Record<string, unknown>,
  FormUploadError | FormUploadRefusedError | FormUndeclaredFileError | FormStorageQuotaError,
  StorageService | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const grouped = groupFilesByField(body)
    if (grouped.length === 0) return { ...body }

    yield* refuseUndeclaredFileFields(
      app,
      form,
      grouped.map(([field]) => field)
    )
    const admitted = yield* admitAllFiles(app, form, grouped)
    yield* refuseOverStorageQuota(
      admitted.reduce((sum, [, files]) => sum + files.reduce((n, f) => n + f.bytes.length, 0), 0)
    )

    // Place every admitted file in parallel. Each field writes through its own
    // bucket (column-level binding wins over the app-level fallback), and the
    // field name is paired back with its metadata in insertion order so
    // single-attachment fields get a single object and multi-attachment fields
    // get an array.
    const uploaded = yield* Effect.forEach(
      admitted,
      ([field, files]) =>
        Effect.forEach(files, (file) => place(form.name, file)).pipe(
          Effect.map((metas) => [field, metas] as const)
        ),
      { concurrency: 'unbounded' }
    )

    const fileFieldNames = new Set(uploaded.map(([field]) => field))

    // Strip every File-bearing key from the body (including indexed
    // variants). The replacement values are spread in immediately after.
    const survivingEntries = Object.entries(body).filter(([key]) => {
      const indexed = parseIndexedKey(key)
      if (indexed && fileFieldNames.has(indexed.field)) return false
      if (fileFieldNames.has(key)) return false
      return true
    })

    const replacementEntries = uploaded.map(([field, metas]): readonly [string, unknown] => {
      const isMulti = isMultiFileField(app, form, field, metas.length)
      return [field, isMulti ? metas : (metas[0] ?? null)]
    })

    return Object.fromEntries([...survivingEntries, ...replacementEntries])
  })
