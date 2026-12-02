/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `?listBody=<field>` on a records read (`GET /api/tables/:t/records` and a
 * view's records): each record of the answer also carries `_listBody`, the
 * field drawn as a list row's body, prepared for display as the server draws a
 * list's first page (`render/resolve/list-body-display.ts`): the whole body
 * element, a `rich-text` value cleaned by the sanitiser's record profile,
 * bounded and with its headings lowered, any other value as escaped text. A
 * data-bound list sends it on every read it makes (a later page, a refresh, a
 * filter change), so every page it draws is prepared the same way and the
 * browser only inserts the HTML.
 *
 * What it can never do:
 * - name a field to prepare: the field must be the `itemTemplate.body` of a
 *   list over that table in the config, a reusable component's included
 *   (`declaredListBodies`, computed once when the routes are built); any other
 *   value leaves the answer as it is;
 * - reveal a field: the body is prepared only from the value the answer
 *   already holds, and only for a reader who reads the field whole
 *   (`unmaskedFieldReader`); a masked or hidden field gets no `_listBody`;
 * - make a field HTML: a field that is not `rich-text` is escaped text.
 *
 * Without the parameter the answer is exactly the records API's.
 */

import { declaredListBodies } from '@/domain/models/app/pages/components/component-types/data/list/list-body-validation'
import { unmaskedFieldReader } from '@/domain/models/app/tables/field-read-filter-service'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { replaceResponse } from '@/presentation/api/runtime/replace-response'
import { bodyFieldType, withListBody } from '@/presentation/render/resolve/list-body-access'
import type { App } from '@/domain/models/app'
import type { Context, Next } from 'hono'

type Row = Readonly<Record<string, unknown>>

/** One answered record with its body prepared, read from its `fields`, cleaned on read already. */
const withPreparedBody = (record: Row, field: string, richText: boolean): Row => {
  const { fields } = record
  if (typeof fields !== 'object' || fields === null || !(field in fields)) return record
  const { _listBody: prepared } = withListBody(fields as Row, field, richText, true)
  return prepared === undefined ? record : { ...record, _listBody: prepared }
}

/** Rows prepared between two yields: a page of large bodies never holds the server. */
const PREPARE_CHUNK_ROWS = 20

/** The rows with their bodies prepared, a chunk at a time, yielding to other work between two. */
const preparedInChunks = async (
  records: readonly Row[],
  prepare: (record: Row) => Row
): Promise<readonly Row[]> => {
  const chunks = Array.from({ length: Math.ceil(records.length / PREPARE_CHUNK_ROWS) }, (_, i) =>
    records.slice(i * PREPARE_CHUNK_ROWS, (i + 1) * PREPARE_CHUNK_ROWS)
  )
  return chunks.reduce<Promise<readonly Row[]>>(async (done, chunk, index) => {
    const before = await done
    if (index > 0) await new Promise((resolve) => setImmediate(resolve))
    return [...before, ...chunk.map(prepare)]
  }, Promise.resolve([]))
}

/** Middleware: answer each record with its list body prepared, when the read asks for one. */
export const servesListBody = (app: App) => {
  // The fields declared as a list body, per table: read once, when the routes are built.
  const declared = declaredListBodies(app)
  /** The field a read asks to prepare, when the config declares it and the reader reads it whole. */
  const preparedField = (c: Context): string | undefined => {
    const field = c.req.query('listBody')
    if (field === undefined) return undefined
    const { tableName, userRole, userGroups } = getTableContext(c)
    if (declared.get(tableName)?.has(field) !== true) return undefined
    const readsWhole = unmaskedFieldReader(app, tableName, { role: userRole, groups: userGroups })
    return readsWhole(field) ? field : undefined
  }
  return async (c: Context, next: Next): Promise<void> => {
    await next()
    if (c.res.status !== 200) return
    const field = preparedField(c)
    if (field === undefined) return
    const answer = (await c.res.clone().json()) as Row
    const { records } = answer
    if (!Array.isArray(records)) return
    const type = bodyFieldType(app.tables, getTableContext(c).tableName, `$record.${field}`)
    const prepared = await preparedInChunks(records as readonly Row[], (record) =>
      withPreparedBody(record, field, type === 'rich-text')
    )
    // The old answer's headers, less its length, which the new body changes.
    const headers = new Headers(c.res.headers)
    headers.delete('Content-Length')
    const { status } = c.res
    replaceResponse(
      c,
      new Response(JSON.stringify({ ...answer, records: prepared }), { status, headers })
    )
  }
}
