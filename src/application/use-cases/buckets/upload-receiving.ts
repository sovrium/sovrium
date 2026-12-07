/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { UploadLedger } from '@/application/ports/services/upload-ledger'
import { UploadSpools } from '@/application/ports/services/upload-spools'
import { uploadSpoolDirOf } from '@/domain/models/process-env/upload-spool'
import type {
  UploadHolding,
  UploadLedgerShape,
  UploadOpenRefusal,
} from '@/application/ports/services/upload-ledger'
import type { UploadSpool, UploadSpoolsShape } from '@/application/ports/services/upload-spools'
import type { Scope } from 'effect'

/** The spool could not be opened, written or closed: the server's own failure. */
export class UploadSpoolError extends Data.TaggedError('UploadSpoolError')<{
  readonly cause: unknown
}> {}

/**
 * A spool for this request, in `UPLOAD_SPOOL_DIR` when one is named, removed
 * once the request is answered, whatever the answer.
 */
export const acquireUploadSpool: Effect.Effect<
  UploadSpool,
  UploadSpoolError,
  UploadSpools | Scope.Scope
> = Effect.acquireRelease(
  Effect.gen(function* () {
    const env = yield* ProcessEnv
    const spools = yield* UploadSpools
    return yield* Effect.tryPromise({
      try: () => spools.open(uploadSpoolDirOf(env)),
      catch: (cause) => new UploadSpoolError({ cause }),
    })
  }),
  // effect-promise: total -- `discard` catches every failure: a spool it cannot remove sits in the temporary directory.
  (spool) => Effect.promise(() => spool.discard())
).pipe(Effect.withSpan('buckets.acquire-upload-spool'))

/** The spooled upload, closed and ready to be read by the store. */
export const finishedSpool = (spool: UploadSpool): Effect.Effect<Blob, UploadSpoolError> =>
  Effect.tryPromise({
    try: () => spool.finish(),
    catch: (cause) => new UploadSpoolError({ cause }),
  }).pipe(Effect.withSpan('buckets.finish-upload-spool'))

/**
 * An upload's place in the process's ledger of uploads in progress, opened
 * before its body is read and given back once the scope closes, whatever the
 * answer: a stored file is given back only after the catalogue recorded it.
 * A string is the refusal answered instead (`429` past the per-address bound,
 * `503` past the spool cap).
 */
export const acquireUploadPlace = (upload: {
  /** The client address the per-address bound counts. */
  readonly address: string | undefined
  /** The length its request declares, when the whole body is the file. */
  readonly declared?: number | undefined
}): Effect.Effect<UploadHolding | UploadOpenRefusal, never, UploadLedger | Scope.Scope> =>
  Effect.acquireRelease(
    Effect.map(UploadLedger, (ledger) => ledger.open(upload)),
    (held) => Effect.sync(() => (typeof held === 'string' ? undefined : held.release()))
  ).pipe(Effect.withSpan('buckets.acquire-upload-place'))

/** The bytes every upload in progress has reserved, which the quota counts. */
export const reservedUploadBytes: Effect.Effect<number, never, UploadLedger> = Effect.map(
  UploadLedger,
  (ledger) => ledger.reserved()
).pipe(Effect.withSpan('buckets.reserved-upload-bytes'))

/** The ledger and the spools a body reader drives itself, slice by slice. */
export interface UploadReceivers {
  readonly ledger: UploadLedgerShape
  readonly spools: UploadSpoolsShape
}

/**
 * The ledger and the spools, for a reader that cannot run an Effect per
 * slice: a hosted form's multipart post opens a spool for each file part and
 * its holding at its first file byte, from inside its body's read loop.
 */
export const uploadReceivers: Effect.Effect<UploadReceivers, never, UploadLedger | UploadSpools> =
  Effect.all({ ledger: Effect.service(UploadLedger), spools: Effect.service(UploadSpools) }).pipe(
    Effect.withSpan('buckets.upload-receivers')
  )
