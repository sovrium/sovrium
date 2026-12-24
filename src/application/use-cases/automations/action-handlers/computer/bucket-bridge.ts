/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ComputerFailure, ComputerHost } from '@/application/ports/services/computer-host'
import {
  isStorageObjectNotFound,
  isStorageObjectTooLarge,
  StorageService,
} from '@/application/ports/services/storage-service'
import { judgeUpload } from '@/domain/kernel/identity/upload-claims'
import {
  computerFailureMessage,
  type ComputerFailureCode,
} from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import { storeArtifact } from '../file/support'
import { uploadPlacement } from '../file/upload-placement'
import { recordOwnUpload } from '../run-written-files'
import { actionAttributes } from '../shared'
import { computerOutcome } from './computer-outcome'
import { propsOf, replaceOf, sourceOf, textProp, transferCap, whereOf } from './computer-props'
import type { ActionHandler, AutomationContext } from '../shared'
import type { UploadTarget } from '@/application/ports/services/storage-service'

/**
 * `computer/import` and `computer/export`: the bridge between a person's
 * folder and the app's buckets ([internal ref] D2a). Both go through the storage
 * port the `file` family stores with, under the same placement rules
 * (`file/upload-placement.ts`): no second storage path. Whatever their
 * content, the bytes never enter run history: an import answers the stored
 * file, an export the file written.
 */

const failure = (code: ComputerFailureCode, detail: string): Readonly<ComputerFailure> =>
  new ComputerFailure({ code, message: computerFailureMessage(code, detail) })

/** The failure a placement refusal is: a key that is no plain key, a type the bucket refuses, a key taken. */
const placementFailure = (refusal: string, bucket: string): Readonly<ComputerFailure> => {
  const detail = refusal.replace(/^file\.upload /, '')
  if (refusal.startsWith('file.upload path'))
    return failure('path_refused', `the key ${detail.replace(/^path /, '')}`)
  if (refusal.startsWith('file.upload cannot write')) {
    return failure(
      'file_exists',
      `the bucket "${bucket}" already holds a file at that key: ${detail}`
    )
  }
  return failure('file_type_refused', `the bucket "${bucket}" refuses this file: ${detail}`)
}

/** Store the imported bytes where the placement put them, and record the run wrote them. */
const storeImported = (
  automation: AutomationContext,
  bucket: string,
  placed: { readonly key: string; readonly target: UploadTarget },
  file: { readonly bytes: Uint8Array; readonly contentType: string }
) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    const wrote = yield* storeArtifact(storage, placed.key, file, placed.target)
    if (wrote === 'taken') {
      return yield* failure(
        'file_exists',
        `the bucket "${bucket}" already holds a file at that key.`
      )
    }
    if (wrote !== 'written') {
      return yield* failure(
        'computer_unavailable',
        `the bucket "${bucket}" could not store the file.`
      )
    }
    yield* Effect.sync(() =>
      recordOwnUpload(automation.writtenFiles, { bucket, key: placed.key, carriesRunBytes: false })
    )
  })

export const handleComputerImport: ActionHandler = (action, app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const props = propsOf(action)
    const place = sourceOf(props)
    const bucket = textProp(props, 'bucket')
    const key = textProp(props, 'key')
    const maxBytes = yield* transferCap
    const imported = Effect.gen(function* () {
      const file = yield* host.files.read(place, maxBytes)
      const filename = place.path.split('/').at(-1) ?? place.path
      const mime = judgeUpload(file.bytes, { name: filename, mimeType: '' }, 'declared').stored
      const placed = yield* uploadPlacement({
        app,
        path: key === '' ? undefined : key,
        bucket,
        mime,
        automation,
      })
      if ('refusal' in placed) return yield* placementFailure(placed.refusal, bucket)
      yield* storeImported(automation, bucket, placed, { bytes: file.bytes, contentType: mime })
      return { key: placed.key, filename, contentType: mime, size: file.size }
    })
    return yield* computerOutcome(imported, whereOf(action, automation))
  }).pipe(
    Effect.withSpan('automations.handle-computer-import', { attributes: actionAttributes(action) })
  )

export const handleComputerExport: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const storage = yield* StorageService
    const props = propsOf(action)
    const place = sourceOf(props)
    const bucket = textProp(props, 'bucket')
    const key = textProp(props, 'key')
    const maxBytes = yield* transferCap
    const exported = Effect.gen(function* () {
      const bytes = yield* storage.downloadBounded(key, bucket, maxBytes).pipe(
        Effect.mapError((error) => {
          if (isStorageObjectNotFound(error)) {
            return failure('file_not_found', `the bucket "${bucket}" holds no file at "${key}".`)
          }
          if (isStorageObjectTooLarge(error)) {
            return failure(
              'file_too_large',
              `the file at "${key}" in the bucket "${bucket}" is over the limit of ${String(maxBytes)} bytes (SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES).`
            )
          }
          return failure('computer_unavailable', `the bucket "${bucket}" could not be read.`)
        })
      )
      const written = yield* host.files.write(place, bytes, { replace: replaceOf(props), maxBytes })
      return { path: place.path, size: written.size, sha256: written.sha256 }
    })
    return yield* computerOutcome(exported, whereOf(action, automation))
  }).pipe(
    Effect.withSpan('automations.handle-computer-export', { attributes: actionAttributes(action) })
  )
