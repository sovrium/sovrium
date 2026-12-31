/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fields of a submission's body, whatever its encoding.
 *
 * A JSON body (programmatic clients, the inline runtime) is read as JSON; a
 * multipart one is read as it arrives (`streamed-multipart-body.ts`), its files
 * spooled to disk and counted against their field's cap; any other body (a
 * native `<form action>` post, urlencoded) through Hono's `parseBody`. The
 * encodings are exclusive at the wire level, so the `Content-Type` header
 * decides.
 *
 * Returning a flat `Record<string, unknown>` keeps the downstream
 * `submitFormProgram` interface stable; the form program checks each field's
 * shape against `forms[].fields[]`.
 *
 * Empty-string entries from form-encoded bodies are dropped: native HTML forms
 * always send every input (including ones the user never touched) with an
 * empty value, and shoving `""` at PostgreSQL for `TEXT[]` / numeric / date
 * columns triggers a malformed-literal error instead of the desired "treat as
 * undefined" semantics. JSON clients are left untouched because they post
 * explicit values (or omit absent fields).
 *
 * A multipart body that cannot be read whole (it broke off, it is not the
 * multipart it claims, or its text answers run past what a form post carries)
 * is refused: taken as an empty answer, it would store or save a submission
 * without the answers its sender typed. So is one carrying a file more than a
 * field takes (`filesPerField`), or a file under a name the form does not
 * declare: it is stopped as that file starts, its content never read.
 *
 * The idempotency key field (`_idempotency`) is still in the result: the
 * submission route reads it, and every other reader takes
 * {@link readSubmissionBody}.
 */

import {
  quotaVerdictOf,
  readStorageRoom,
} from '@/application/use-cases/buckets/bucket-file-programs'
import { uploadReceivers } from '@/application/use-cases/buckets/upload-receiving'
import { isJsonMediaType, mediaTypeOf } from '@/domain/kernel/format/media-type'
import { resolveFormBucket } from '@/domain/models/app/app-form-bucket-service'
import { filesPerField } from '@/domain/models/app/forms/form-file-count-service'
import { withoutIdempotencyField } from '@/presentation/api/runtime/idempotency-key'
import { createFileCount, fieldOfPart } from '@/presentation/api/runtime/multipart-file-count'
import { multipartBoundaryOf } from '@/presentation/api/runtime/multipart-stream'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import { readMultipartFormBody } from '@/presentation/api/runtime/streamed-multipart-body'
import { fileCapOf, fileTooLargeRefusal } from './file-upload-admission'
import {
  respondFileNotTaken,
  respondRefusedFile,
  respondUnreadableBody,
  respondUploadsInProgress,
} from './submission-upload-responses'
import type { StorageRoom } from '@/application/use-cases/buckets/bucket-file-programs'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { FileCountStop } from '@/presentation/api/runtime/multipart-file-count'
import type { FormBodyRead } from '@/presentation/api/runtime/streamed-multipart-body'
import type { Context } from 'hono'

/**
 * The part a browser posts for a file input left empty: no bytes and no name
 * (Bun hands it back as a bare `Blob`). A native multipart post sends one for
 * every attachment field left unpicked; it is read as no answer.
 */
const isUnpickedFile = (value: unknown): boolean =>
  value instanceof Blob && value.size === 0 && ((value as Partial<File>).name ?? '') === ''

/** The posted values, empty answers dropped and line breaks as a JSON write sends them. */
const normalisedFields = (raw: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(raw)
      .map(([key, value]): readonly [string, unknown] => {
        if (Array.isArray(value)) {
          // Drop empty-string entries inside arrays so a stray `name=` from
          // a missing checkbox doesn't poison the resulting Postgres array.
          const filtered = value.filter((entry) => entry !== '' && !isUnpickedFile(entry))
          return [key, filtered]
        }
        // A form encodes a line break as CRLF (a lone CR from older clients);
        // it is stored as a JSON write would send it.
        return [key, typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : value]
      })
      .filter(([, value]) => {
        if (value === '' || isUnpickedFile(value)) return false
        if (Array.isArray(value) && value.length === 0) return false
        return true
      })
  )

/** What a submission's files are held to as they arrive. */
interface FileLimits {
  /** The largest file each part may carry, by the name it is posted under. */
  readonly capOf: (name: string) => number | undefined
  /** How many files each field takes; a name that is not there takes none. */
  readonly takes: ReadonlyMap<string, number>
  readonly room?: StorageRoom | undefined
}

/** The body's fields, or why a multipart body stopped being read at one of its files. */
const readSubmissionFields = async (
  c: Context,
  { capOf, takes, room }: FileLimits
): Promise<FormBodyRead | FileCountStop> => {
  const contentType = c.req.header('content-type') ?? ''
  if (isJsonMediaType(mediaTypeOf(contentType))) {
    const json = await c.req.json().catch(() => undefined)
    return { kind: 'read', fields: (json as Record<string, unknown> | undefined) ?? {} }
  }
  if (multipartBoundaryOf(contentType) !== undefined) {
    // The ledger of uploads in progress and the spools the files arrive in.
    const receivers = await runOnRequest(c, uploadReceivers)
    // Never a failure: the program only reads two services of the request's runtime.
    if (receivers._tag === 'Failure') return { kind: 'unreadable' }
    const exceedsQuota = (bytes: number) => quotaVerdictOf(room, bytes).kind === 'exceeded'
    const read = await readMultipartFormBody<FileCountStop>(c, capOf, receivers.success, {
      exceedsQuota,
      takesFile: createFileCount(takes),
    })
    return read.kind === 'read' ? { kind: 'read', fields: normalisedFields(read.fields) } : read
  }
  // `parseBody({ all: true })` collects repeated keys into arrays: the inline-create
  // flow renders a multi-value prefill (`tags` from `$parent.tags`) as several
  // `<input type="hidden" name="tags">`; without it Hono surfaces the first.
  const parsed = await c.req.parseBody({ all: true }).catch(() => undefined)
  return { kind: 'read', fields: normalisedFields((parsed as Record<string, unknown>) ?? {}) }
}

/** A read that stopped at a file or could not end, but for a file past its cap. */
type StoppedRead = Exclude<FormBodyRead | FileCountStop, { kind: 'read' | 'too-large' }>

/**
 * The fields of a post to the `offered` form, each file held as it arrives to
 * the size its field and its bucket take, under the field's name or an indexed
 * one (`photos[0]`); or the answer to a post that was not read whole, `413`
 * naming the field for a file past its size.
 */
const readWithinFileSizes = async (
  c: Context,
  app: Readonly<App>,
  offered: Readonly<Form>,
  answer: { readonly isJsonClient: boolean; readonly room?: StorageRoom | undefined }
): Promise<Record<string, unknown> | Response> => {
  const bucketOf = (field: string): string => resolveFormBucket(app, offered, field)
  const env = requestEnv(c)
  const capOf = fileCapOf(app, offered, bucketOf, env)
  const read = await readSubmissionFields(c, {
    capOf: (name) => capOf(fieldOfPart(name)),
    takes: filesPerField(offered, app.tables),
    room: answer.room,
  })
  if (read.kind === 'read') return read.fields
  if (read.kind !== 'too-large') return respondStoppedRead(c, answer.isJsonClient, read)
  const refusalOf = fileTooLargeRefusal(app, offered, bucketOf, env)
  return respondRefusedFile(c, answer.isJsonClient, refusalOf(fieldOfPart(read.field), read.size))
}

/** The answer to a body that was not read whole. */
const respondStoppedRead = (c: Context, isJsonClient: boolean, read: StoppedRead): Response => {
  switch (read.kind) {
    case 'undeclared-file':
    case 'field-full':
      return respondFileNotTaken(c, isJsonClient, read)
    case 'quota':
      return respondUploadsInProgress(c, isJsonClient, 'quota')
    case 'refused':
      return respondUploadsInProgress(c, isJsonClient, read.refusal)
    case 'text-too-large':
    case 'body-too-large':
    case 'too-many-files':
    case 'unreadable':
      return respondUnreadableBody(c, isJsonClient, read.kind)
  }
}

/**
 * The submission's fields, each file under its field's cap, or the answer to
 * a file that passed it: `413` naming the field, sent while the file is still
 * arriving. `offered` is the form as this submitter is offered it: a file
 * under a field she is not shown is answered as one the form does not declare.
 */
export const readCappedSubmission = async (
  c: Context,
  app: Readonly<App>,
  offered: Readonly<Form>,
  isJsonClient: boolean
): Promise<Record<string, unknown> | Response> => {
  // The room `STORAGE_MAX_TOTAL_SIZE` leaves, counted as the files arrive.
  const room = await runOnRequest(c, readStorageRoom)
  return readWithinFileSizes(c, app, offered, {
    isJsonClient,
    room: room._tag === 'Success' ? room.success : undefined,
  })
}

/**
 * The submitted values without the idempotency key: what a draft, an autosave
 * or an edit of the `offered` form reads; or the refusal of a file past its
 * size, as {@link readCappedSubmission} answers it, or of a multipart body that
 * could not be read whole.
 */
export const readSubmissionBody = async (
  c: Context,
  app: Readonly<App>,
  offered: Readonly<Form>,
  isJsonClient: boolean
): Promise<Record<string, unknown> | Response> => {
  const read = await readWithinFileSizes(c, app, offered, { isJsonClient })
  return read instanceof Response ? read : withoutIdempotencyField(read)
}
