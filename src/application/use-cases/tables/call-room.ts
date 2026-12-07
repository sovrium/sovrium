/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { Effect } from 'effect'
import { AuthSecret } from '@/application/ports/services/auth-secret'

/** The record a call button opens a room for. */
export interface CallRoom {
  readonly table: string
  readonly recordId: string
  readonly field: string
}

/**
 * The sixteen letters a room name's nibbles are spelled with: no digit, so a
 * room name can never contain a record's numeric id by chance.
 */
const ROOM_LETTERS = 'abcdefghijklmnop'

/**
 * The room name of one record's call button: `sovrium-` and 32 letters (`a`
 * to `p`, one per hex digit) of an HMAC-SHA256 keyed by the instance's secret
 * over the table, the record id and the field. The same record always opens
 * the same room, and the name tells the video service nothing about it.
 */
export const callRoomName = (secret: string, room: CallRoom): string =>
  `sovrium-${[
    ...createHmac('sha256', secret)
      .update(JSON.stringify(['call', room.table, room.recordId, room.field]))
      .digest()
      .subarray(0, 16),
  ]
    .map((byte) => ROOM_LETTERS.charAt(byte >> 4) + ROOM_LETTERS.charAt(byte & 15))
    .join('')}`

/** {@link callRoomName} under the instance's signing secret. */
export const callRoomNameFor = (room: CallRoom): Effect.Effect<string, never, AuthSecret> =>
  Effect.service(AuthSecret).pipe(
    Effect.flatMap((auth) => auth.secret),
    Effect.map((secret) => callRoomName(secret, room)),
    Effect.withSpan('tables.call-room-name')
  )
