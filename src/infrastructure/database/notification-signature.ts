/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The signature on every notification the engine's own triggers send on its
 * channels (`sovrium_ai_compute`, `sovrium_ai_knowledge`), and its check.
 *
 * Any role may `NOTIFY` any channel, a trigger an app declares included, and a
 * listener acts on what a payload names (a record, a requester). So each
 * engine trigger sends `<signature> <payload>`, the signature an HMAC-SHA256
 * of the payload under a key held in `system.notification_signing_key`, a
 * table no function role and no trigger role can read; the trigger computes it
 * as the app's role, reading the key when it runs, never from its own text
 * (which every role can read in `pg_proc`). A listener acts only on a payload
 * whose signature verifies.
 *
 * The table holds the key already padded and combined with HMAC's two pads, so
 * PostgreSQL's core `sha256` computes the HMAC without an extension:
 * `sha256(outer || sha256(inner || payload))`.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** The table holding the key, one row. */
export const NOTIFICATION_KEY_TABLE = '"system"."notification_signing_key"'

/** The table's name as a marker an up-to-date trigger function's text holds. */
export const NOTIFICATION_KEY_MARKER = 'notification_signing_key'

/** HMAC-SHA256's block size, and its two pads. */
const BLOCK = 64
const INNER_PAD = 0x36
const OUTER_PAD = 0x5c

/** The key as the table holds it: combined with each pad. */
export interface NotificationKey {
  readonly inner: Buffer
  readonly outer: Buffer
}

/** A fresh key, combined with each pad, as hex for the table. */
export const freshNotificationKey = (): { readonly inner: string; readonly outer: string } => {
  const key = Buffer.concat([randomBytes(32), Buffer.alloc(BLOCK - 32)])
  const padded = (pad: number) => Buffer.from(key.map((byte) => byte ^ pad))
  return { inner: padded(INNER_PAD).toString('hex'), outer: padded(OUTER_PAD).toString('hex') }
}

/** The statement creating the key table when missing. */
export const CREATE_NOTIFICATION_KEY_TABLE = `CREATE TABLE IF NOT EXISTS ${NOTIFICATION_KEY_TABLE} (
  "id" integer PRIMARY KEY CHECK ("id" = 1),
  "inner_key" bytea NOT NULL,
  "outer_key" bytea NOT NULL
)`

/** The statement storing a key, `$1` and `$2` its two halves as hex, when none is stored yet. */
export const INSERT_NOTIFICATION_KEY = `INSERT INTO ${NOTIFICATION_KEY_TABLE} ("id", "inner_key", "outer_key")
  VALUES (1, decode($1, 'hex'), decode($2, 'hex')) ON CONFLICT ("id") DO NOTHING`

/** The statement reading the key back. */
export const SELECT_NOTIFICATION_KEY = `SELECT encode("inner_key", 'hex') AS "inner", encode("outer_key", 'hex') AS "outer"
  FROM ${NOTIFICATION_KEY_TABLE} WHERE "id" = 1`

/**
 * The PL/pgSQL expression an engine trigger sends instead of `payload` (a
 * text variable of the trigger): the payload behind its signature, or the
 * bare payload, which every listener drops, when no key is stored.
 */
export const signedPayloadSql = (payload: string): string =>
  `coalesce((SELECT encode(sha256("k"."outer_key" || sha256("k"."inner_key" || convert_to(${payload}, 'UTF8'))), 'hex') FROM ${NOTIFICATION_KEY_TABLE} "k" WHERE "k"."id" = 1) || ' ', '') || ${payload}`

/** The key as read back from the table, or `undefined` when its row is malformed. */
export const notificationKeyOf = (row: unknown): NotificationKey | undefined => {
  const { inner, outer } = (row ?? {}) as { readonly inner?: unknown; readonly outer?: unknown }
  if (typeof inner !== 'string' || typeof outer !== 'string') return undefined
  const key = { inner: Buffer.from(inner, 'hex'), outer: Buffer.from(outer, 'hex') }
  return key.inner.length === BLOCK && key.outer.length === BLOCK ? key : undefined
}

const SIGNATURE_LENGTH = 64

/** The HMAC-SHA256 of `payload` under `key`, as the trigger's SQL computes it. */
const signatureOf = (key: NotificationKey, payload: string): Buffer => {
  const innerHash = createHash('sha256').update(key.inner).update(payload, 'utf8').digest()
  return createHash('sha256').update(key.outer).update(innerHash).digest()
}

/**
 * `payload` behind its signature, as an engine trigger sends it: what a
 * process other than the database sends (a command's write notice) signs here,
 * with the key it read from the table.
 */
export const signedPayload = (key: NotificationKey, payload: string): string =>
  `${signatureOf(key, payload).toString('hex')} ${payload}`

/** The payload a signed notification carries, or `undefined` when its signature does not verify. */
export const verifiedPayload = (
  key: NotificationKey | undefined,
  raw: string
): string | undefined => {
  if (key === undefined || raw.length <= SIGNATURE_LENGTH || raw[SIGNATURE_LENGTH] !== ' ') {
    return undefined
  }
  const signature = raw.slice(0, SIGNATURE_LENGTH)
  if (!/^[0-9a-f]{64}$/.test(signature)) return undefined
  const payload = raw.slice(SIGNATURE_LENGTH + 1)
  return timingSafeEqual(signatureOf(key, payload), Buffer.from(signature, 'hex'))
    ? payload
    : undefined
}
