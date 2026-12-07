/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  CREATE_NOTIFICATION_KEY_TABLE,
  freshNotificationKey,
  INSERT_NOTIFICATION_KEY,
  notificationKeyOf,
  SELECT_NOTIFICATION_KEY,
  signedPayload,
  verifiedPayload,
  type NotificationKey,
} from '@/infrastructure/database/notification-signature'
import type { SQL } from 'bun'

/**
 * The write notice on PostgreSQL: what a process that wrote an app's tables
 * tells the role-`all` server on the same database, and how the server reads it.
 *
 * One channel, `sovrium_writes`. Every payload is signed like the engine
 * triggers' (`notification-signature.ts`: `<signature> <payload>`, an HMAC
 * under the key held in `system.notification_signing_key`), and a payload that
 * does not verify is dropped: any role may `NOTIFY` any channel, and nothing
 * unsigned is read.
 *
 *  - `{"t":["orders","invoices"]}` names the tables one commit wrote;
 *  - `{"all":true}` says every table may have moved: sent when the names
 *    would push the signed payload past {@link MAX_SIGNED_NOTICE_BYTES}.
 */

/** A notice, a heartbeat or the signing key could not be sent or read. */
export class WriteNoticeError extends Data.TaggedError('WriteNoticeError')<{
  readonly cause: unknown
}> {}

/** The channel every write notice travels on. */
export const WRITES_CHANNEL = 'sovrium_writes'

/**
 * The largest signed payload sent. PostgreSQL refuses a payload of 8,000
 * bytes (measured: `payload string too long` at 8,000, accepted at 7,999);
 * past this many, the notice says `all` instead, which is correct and rare.
 */
export const MAX_SIGNED_NOTICE_BYTES = 7800

/** What one notice says, once its signature verified. */
export type WriteNotice =
  { readonly kind: 'tables'; readonly tables: readonly string[] } | { readonly kind: 'all' }

const ALL_PAYLOAD = JSON.stringify({ all: true })

/**
 * The signed notice naming `tables`, or saying `all` when naming them would
 * not fit. `undefined` for no table: a commit that wrote nothing sends nothing.
 */
export const signedWriteNotice = (
  key: NotificationKey,
  tables: readonly string[]
): string | undefined => {
  const named = [...new Set(tables)]
  if (named.length === 0) return undefined
  const signed = signedPayload(key, JSON.stringify({ t: named }))
  return Buffer.byteLength(signed, 'utf8') <= MAX_SIGNED_NOTICE_BYTES
    ? signed
    : signedPayload(key, ALL_PAYLOAD)
}

/** The signed notice saying every table may have moved. */
export const signedAllNotice = (key: NotificationKey): string => signedPayload(key, ALL_PAYLOAD)

const isTableList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((table) => typeof table === 'string' && table !== '')

/**
 * What a received payload says, or `undefined` when it is unsigned, signed
 * under another key, or not a notice this module writes: it then moves nothing.
 */
export const readWriteNotice = (
  key: NotificationKey | undefined,
  raw: string
): WriteNotice | undefined => {
  const payload = verifiedPayload(key, raw)
  if (payload === undefined) return undefined
  // A payload that is not JSON was signed by no notice this module writes.
  const parsed = parseJsonText(payload)
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const body = parsed as { readonly t?: unknown; readonly all?: unknown }
  if (body.all === true) return { kind: 'all' }
  return isTableList(body.t) && body.t.length > 0 ? { kind: 'tables', tables: body.t } : undefined
}

/**
 * The key notices are signed with, stored first when none is (as the engine
 * triggers' listener does), read on `pool`. Fails when it cannot be read: a
 * sender then sends nothing and a listener hears nothing, the safe direction.
 */
export const readNotificationKey = (pool: SQL): Effect.Effect<NotificationKey, unknown> =>
  Effect.tryPromise({
    try: async () => {
      const fresh = freshNotificationKey()
      await pool.unsafe(CREATE_NOTIFICATION_KEY_TABLE)
      await pool.unsafe(INSERT_NOTIFICATION_KEY, [fresh.inner, fresh.outer])
      const rows = (await pool.unsafe(SELECT_NOTIFICATION_KEY)) as readonly unknown[]
      const key = notificationKeyOf(rows[0])
      if (key === undefined) throw new Error('the notification signing key is malformed')
      return key
    },
    catch: (cause) => new WriteNoticeError({ cause }),
  }).pipe(Effect.timeout('10 seconds'), Effect.withSpan('cache.read-notification-key'))
