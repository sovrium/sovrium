/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A duration posted by a form encoding (`application/x-www-form-urlencoded`,
 * `multipart/form-data`) as one `name=<digits>`: the shape a page without
 * JavaScript, or one drawn by an earlier version, posts. It is read as the
 * seconds, then judged as any answer is: a value the app supplied and the
 * server vouches for is kept as it is, any other must be whole minutes. A JSON
 * body is left as sent (a JSON client sends the seconds as a number).
 */

import { isJsonMediaType, mediaTypeOf } from '@/domain/kernel/format/media-type'
import { dateTimeQuestionsOf } from '@/domain/models/app/forms/form-date-time-answer-service'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

export const withFormEncodedSeconds = (
  c: Context,
  app: App,
  form: Readonly<Form>,
  body: Record<string, unknown>
): Record<string, unknown> => {
  if (isJsonMediaType(mediaTypeOf(c.req.header('content-type')))) return body
  const columns = app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  const read = dateTimeQuestionsOf(form.fields, columns).flatMap(({ kind, name }) => {
    const posted = body[name]
    return kind === 'duration' && typeof posted === 'string' && /^\d{1,8}$/.test(posted)
      ? [[name, Number(posted)] as const]
      : []
  })
  return read.length === 0 ? body : { ...body, ...Object.fromEntries(read) }
}
