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
import {
  computerFailureMessage,
  type ComputerFailureCode,
} from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import {
  computerPrintContentType,
  computerPrintCopies,
} from '@/domain/models/app/automations/actions/computer/computer-print-service'
import { actionAttributes } from '../shared'
import { computerOutcome } from './computer-outcome'
import { propsOf, runOf, sourceOf, textProp, transferCap, whereOf } from './computer-props'
import type { ActionHandler } from '../shared'
import type { ComputerPrintSource } from '@/application/ports/services/computer-host'

/**
 * `computer/print`: a bucket file or a file of a granted folder sent to the
 * default printer of the machine the engine runs on ([internal ref] D3, D6).
 *
 * In front of the queue, in order: the document's type against the allowlist
 * (a PDF, an image or plain text, else `file_type_refused`), then its bytes,
 * read under `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` (`file_too_large`) from
 * the bucket through the storage port or from the folder through
 * `ComputerHost.files` (confined, never through a link). Only then is the
 * queue asked, once, with the copies. The output is `{ sent: true }` once the
 * queue has it.
 */

const failure = (code: ComputerFailureCode, detail: string): Readonly<ComputerFailure> =>
  new ComputerFailure({ code, message: computerFailureMessage(code, detail) })

/** Where the step's document is: its bucket and key, or its folder and path. */
const printSourceOf = (props: Readonly<Record<string, unknown>>): ComputerPrintSource => {
  const bucket = textProp(props, 'bucket')
  return bucket === '' ? sourceOf(props) : { bucket, key: textProp(props, 'key') }
}

/** How the document is named in a message: its key in its bucket, or its path in its folder. */
const describe = (source: ComputerPrintSource): string =>
  'bucket' in source
    ? `"${source.key}" in the bucket "${source.bucket}"`
    : `"${source.path}" in the folder "${source.folder}"`

/** The bytes of a bucket file, at most `maxBytes`. */
const bucketBytes = (bucket: string, key: string, maxBytes: number) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    return yield* storage.downloadBounded(key, bucket, maxBytes).pipe(
      Effect.mapError((error) => {
        if (isStorageObjectNotFound(error)) {
          return failure('file_not_found', `the bucket "${bucket}" holds no file at "${key}".`)
        }
        if (isStorageObjectTooLarge(error)) {
          return failure(
            'file_too_large',
            `the file at "${key}" in the bucket "${bucket}" is over the limit of ${String(maxBytes)} bytes a print may send (SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES).`
          )
        }
        return failure('computer_unavailable', `the bucket "${bucket}" could not be read.`)
      })
    )
  })

export const handleComputerPrint: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const props = propsOf(action)
    const source = printSourceOf(props)
    const maxBytes = yield* transferCap
    const printed = Effect.gen(function* () {
      const contentType = computerPrintContentType('bucket' in source ? source.key : source.path)
      if (contentType === undefined) {
        return yield* failure(
          'file_type_refused',
          `${describe(source)} is not printed: only a PDF, an image or plain text is.`
        )
      }
      const bytes =
        'bucket' in source
          ? yield* bucketBytes(source.bucket, source.key, maxBytes)
          : (yield* host.files.read(source, maxBytes)).bytes
      yield* host.print(
        { source, copies: computerPrintCopies(props['copies']), contentType, bytes },
        runOf(automation)
      )
      return { sent: true }
    })
    return yield* computerOutcome(printed, whereOf(action, automation))
  }).pipe(
    Effect.withSpan('automations.handle-computer-print', { attributes: actionAttributes(action) })
  )
