/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where an admitted form file goes: stored in its bucket (a submission that is
 * kept), or only described as it would be stored (a draft's preview).
 */

import { Effect } from 'effect'
import { noteFileStoredForWrite } from '@/application/ports/services/files-stored-for-write'
import { StorageService } from '@/application/ports/services/storage-service'
import { stopOnceAnswered } from '@/application/ports/services/write-context'
import {
  failGenerically,
  FormUploadError,
  type AdmittedFormFile,
} from '@/presentation/api/forms/file-upload-admission'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/** Never sent: the request it would answer was answered already. */
const STOPPED = 'The submission was answered before its files were stored'

/** The canonical metadata a stored (or described) file is written as. */
export interface FileMetadata {
  /** The storage key, which the record enricher signs a download link from. */
  readonly key: string
  readonly url: string
  readonly name: string
  readonly size: number
  readonly mimeType: string
}

/**
 * Upload one admitted file and produce canonical metadata. Mirrors the
 * bucket-route upload key convention (`<uuid>-<original-filename>`) so downloads
 * via `GET /api/buckets/:bucket/files/:key` resolve through the same code path.
 * A signed-in submitter is recorded as the uploader, which is what erasure
 * removes her files by; an anonymous upload names nobody.
 */
export const uploadOne = (
  formName: string,
  admitted: Readonly<AdmittedFormFile>,
  uploadedById: string | undefined
): Effect.Effect<FileMetadata, FormUploadError, StorageService | OrganizationBoundary> =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    const { bucketName, bytes, content, file, mimeType } = admitted
    const key = `${crypto.randomUUID()}-${file.name}`
    const target = uploadedById === undefined ? bucketName : { bucket: bucketName, uploadedById }
    // A submission answered in its handler's place stores nothing more.
    yield* Effect.mapError(stopOnceAnswered, () => new FormUploadError({ message: STOPPED }))
    // Removed again if the submission it is stored for is not kept. The two go together: the
    // files of a submission are stored at once, and one that fails interrupts the others.
    yield* storage
      .upload(key, content, mimeType, target)
      .pipe(
        failGenerically(formName, 'storing an uploaded file'),
        Effect.andThen(noteFileStoredForWrite({ key, bucket: bucketName })),
        Effect.uninterruptible
      )
    return {
      key,
      url: `/api/buckets/${bucketName}/files/${key}`,
      name: file.name,
      size: bytes.length,
      mimeType,
    }
  })

/**
 * One admitted file described as it would be stored, and not stored: what a
 * draft's preview checks a file with, so nothing reaches the storage.
 */
export const describeOne = (
  _formName: string,
  admitted: Readonly<AdmittedFormFile>
): Effect.Effect<FileMetadata> => {
  const key = `${crypto.randomUUID()}-${admitted.file.name}`
  return Effect.succeed({
    key,
    url: `/api/buckets/${admitted.bucketName}/files/${key}`,
    name: admitted.file.name,
    size: admitted.bytes.length,
    mimeType: admitted.mimeType,
  })
}

/** Where an admitted file goes: stored, or only described. */
export type PlaceFile = (
  formName: string,
  admitted: Readonly<AdmittedFormFile>
) => Effect.Effect<FileMetadata, FormUploadError, StorageService | OrganizationBoundary>
