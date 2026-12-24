/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import type { Context } from 'hono'

/**
 * The one binary part a `multipart/form-data` upload carries under `field`, or
 * `undefined` when the body is not multipart or that part is not a file.
 *
 * Decoded here, in the request runtime, because a multipart body has no Effect
 * Schema: the only shape a single-file upload route accepts is "a `File` under
 * this name", and anything else — a text value, a missing part, a body that does
 * not parse — is answered as absent rather than handed on unchecked.
 */
export const readMultipartFile = async (c: Context, field: string): Promise<File | undefined> => {
  const body = await c.req.parseBody().catch(() => undefined)
  const part = body?.[field]
  return part instanceof File ? part : undefined
}

/** A file part of the request could not be read to its end. */
class UploadedFileReadError extends Data.TaggedError('UploadedFileReadError')<{
  readonly cause: unknown
}> {}

/** The whole of an uploaded file. */
export const readUploadedBytes = (file: File) =>
  Effect.tryPromise({
    try: async () => new Uint8Array(await file.arrayBuffer()),
    catch: (cause) => new UploadedFileReadError({ cause }),
  })

/**
 * A body posted as JSON, or as `multipart/form-data` carrying files under
 * `fileField`: the JSON value, or the form's text fields (a repeated field as a
 * list), and the files. Nothing is validated here: the caller decodes `fields`
 * with its request schema. A body that does not parse reads as none, with no file.
 */
export const readJsonOrMultipartBody = async (
  c: Context,
  fileField: string
): Promise<{ readonly fields: unknown; readonly files: readonly File[] }> => {
  const type = (c.req.header('content-type') ?? '').toLowerCase()
  if (!type.startsWith('multipart/form-data')) {
    return { fields: await c.req.json().catch(() => undefined), files: [] }
  }
  const form = await c.req.formData().catch(() => undefined)
  if (form === undefined) return { fields: undefined, files: [] }
  const files = form.getAll(fileField).filter((value): value is File => value instanceof File)
  const names = [...new Set(form.keys())].filter((name) => name !== fileField)
  const fields = Object.fromEntries(
    names.map((name) => {
      const values = form.getAll(name).filter((value) => typeof value === 'string')
      return [name, values.length === 1 ? values[0] : values]
    })
  )
  return { fields, files }
}
