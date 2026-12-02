/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/tables/:tableId/records/:recordId/buttons/:fieldName/call`
 *
 * Opens the record's room on the operator's video service: a `302` to
 * `{VIDEO_ROOM_URL}/{room}` for an account that may read the record and see
 * the button. The records API's session gate answers a visitor with no session
 * `401`; everything else this route refuses answers `404`, so the answer never
 * tells which records or buttons exist:
 *
 *   - no video service configured (`VIDEO_ROOM_URL` unset);
 *   - a field that is not a button whose action is `call`;
 *   - a record that does not exist, or that the caller may not read (the
 *     table's read grant, its row-level read rule and the caller's list);
 *   - a button field the caller's role may not read (its field permission),
 *     judged before any record is read;
 *   - a button its `visibleWhen` hides, or its `disabledWhen` holds, on that
 *     record as the caller reads it.
 *
 * The redirect carries `Cache-Control: no-store` and `Referrer-Policy:
 * no-referrer`: no cache keeps the room's address, and the video service
 * never learns the app's address for the record.
 *
 * The room's name is `sovrium-` and 32 letters (`a` to `p`, one per hex digit) of an HMAC-SHA256 keyed
 * by the effective auth secret over the table, the record id and the field:
 * the same room for every reader of a record, another for another record or
 * button, not computable from the record id, and carrying no record value. The
 * redirect is built only from the operator's variable and that name: nothing
 * of the request but the matched table, record and field reaches it. The route
 * writes nothing and sends nothing to the video service.
 */

import { createHmac } from 'node:crypto'
import { Effect } from 'effect'
import { createGetRecordProgram } from '@/application/use-cases/tables/read-record-programs'
import { controlStateOn, findTableControl } from '@/domain/models/app/pages/record-control-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { parseVideoRoomUrl, videoRoomAddress } from '@/domain/models/process-env/video-room'
import { resolveAuthSecret } from '@/infrastructure/auth/auth-secret'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { runHandlerEffect, toErrorResponse } from '@/presentation/api/runtime/run-effect'
import { guardForTable } from './row-level-guard'
import { checkGetReadGate, NOT_FOUND_RESPONSE, readRuleAdmits } from './row-level-read-helpers'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

type Row = Readonly<Record<string, unknown>>

/** Whether `field` is a button whose action opens a call. */
const isCallButton = (field: unknown): boolean => {
  const candidate = field as { readonly type?: unknown; readonly action?: unknown } | undefined
  return candidate?.type === 'button' && candidate.action === 'call'
}

/**
 * The sixteen letters a room name's nibbles are spelled with: no digit, so a
 * room name can never contain a record's numeric id by chance.
 */
const ROOM_LETTERS = 'abcdefghijklmnop'

/** The record's room name for `field`: keyed, so it cannot be worked out from the id. */
export const callRoomName = (
  secret: string,
  room: { readonly table: string; readonly recordId: string; readonly field: string }
): string =>
  `sovrium-${[
    ...createHmac('sha256', secret)
      .update(JSON.stringify(['call', room.table, room.recordId, room.field]))
      .digest()
      .subarray(0, 16),
  ]
    .map((byte) => ROOM_LETTERS.charAt(byte >> 4) + ROOM_LETTERS.charAt(byte & 15))
    .join('')}`

/** The record as the caller reads it, or the refusal to answer. */
export const readCallerRecord = (c: Context, app: App, tableName: string, recordId: string) => {
  const { session, userRole, userGroups } = getTableContext(c)
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (table === undefined) return Effect.succeed<Row | Response>(NOT_FOUND_RESPONSE(c))
  return Effect.flatMap(guardForTable(session, { userRole, userGroups }, table, app), (guard) => {
    const gateError = checkGetReadGate({ c, app, table, userRole, userGroups, guard })
    if (gateError) return Effect.succeed<Row | Response>(gateError)
    return Effect.match(
      createGetRecordProgram({
        ...{ session, tableName, app, userRole, recordId, userGroups },
        admits: readRuleAdmits(guard, table),
      }),
      {
        onFailure: (failure): Row | Response => toErrorResponse(c, failure),
        // The fields as the caller reads them, beside the record's own id.
        onSuccess: (record): Row | Response => {
          const read = record as { readonly id?: unknown; readonly fields?: Row }
          return { ...(read.fields ?? {}), id: read.id }
        },
      }
    )
  })
}

/** Whether the button shows and is usable on `row`, as the config judges it. */
const buttonUsableOn = (app: App, tableName: string, fieldName: string, row: Row): boolean => {
  const control = findTableControl(app, tableName, `field:${fieldName}`)
  return control === undefined || controlStateOn(control, row) === 'enabled'
}

export async function handleRecordCall(c: Context, app: App): Promise<Response> {
  const { tableName } = getTableContext(c)
  const fieldName = c.req.param('fieldName') ?? ''
  const recordId = c.req.param('recordId') ?? ''
  const field = app.tables
    ?.find((candidate) => candidate.name === tableName)
    ?.fields?.find((candidate) => candidate.name === fieldName)
  // Validated at boot: a value read here is one the boot accepted.
  const service = parseVideoRoomUrl(process.env)
  if (service === undefined || !isCallButton(field)) return NOT_FOUND_RESPONSE(c)
  // The button field's own read rule, judged before any record is read, as the
  // page judges it before drawing the link.
  const { userRole, userGroups } = getTableContext(c)
  const caller = { role: userRole, groups: userGroups ?? [] }
  if (!isFieldReadableByCaller(app, tableName, caller, fieldName)) {
    return NOT_FOUND_RESPONSE(c)
  }
  return runHandlerEffect(
    c,
    Effect.map(readCallerRecord(c, app, tableName, recordId), (record) => {
      if (record instanceof Response) return record
      if (!buttonUsableOn(app, tableName, fieldName, record)) return NOT_FOUND_RESPONSE(c)
      // The stored id, not the path's spelling of it: one room per record.
      const room = callRoomName(resolveAuthSecret(), {
        table: tableName,
        recordId: String(record['id'] ?? recordId),
        field: fieldName,
      })
      // No cache keeps the room's address, and the service never learns the record's.
      c.header('Cache-Control', 'no-store')
      c.header('Referrer-Policy', 'no-referrer')
      return c.redirect(videoRoomAddress(service, room), 302)
    })
  )
}
