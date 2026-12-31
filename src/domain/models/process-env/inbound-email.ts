/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The size bounds of the mail an email trigger receives, chosen by the operator:
 *
 * - `SOVRIUM_EMAIL_INBOUND_MAX_BYTES` — the largest message a relay may post,
 *   in bytes. Unset is 10485760 (10 MiB). A larger one is answered `413`.
 * - `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES` — the largest attachment
 *   stored, in bytes. Unset is 5242880 (5 MiB). A larger one is listed
 *   `too-large` and not stored.
 *
 * Both are whole numbers from 1024 to 26214400 (25 MiB): a message is held in
 * memory while it is read. A malformed value refuses the boot, naming the
 * variable and the value.
 */

type Env = Readonly<Record<string, string | undefined>>

/** The largest received message. */
export const SOVRIUM_EMAIL_INBOUND_MAX_BYTES_VAR = 'SOVRIUM_EMAIL_INBOUND_MAX_BYTES'

/** The largest stored attachment. */
export const SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES_VAR =
  'SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES'

/** The message bound when its variable is unset: 10 MiB. */
export const DEFAULT_INBOUND_MESSAGE_BYTES = 10_485_760

/** The attachment bound when its variable is unset: 5 MiB. */
export const DEFAULT_INBOUND_ATTACHMENT_BYTES = 5_242_880

const MIN_INBOUND_BYTES = 1024
const MAX_INBOUND_BYTES = 26_214_400

/** The two bounds, in bytes. */
export interface InboundEmailBounds {
  readonly messageBytes: number
  readonly attachmentBytes: number
}

const rawOf = (env: Env, name: string): string => env[name]?.trim() ?? ''

const readBound = (raw: string): number | undefined => {
  const value = Number(raw)
  return /^\d+$/.test(raw) && value >= MIN_INBOUND_BYTES && value <= MAX_INBOUND_BYTES
    ? value
    : undefined
}

const parseOne = (env: Env, name: string, fallback: number): number => {
  const raw = rawOf(env, name)
  if (raw === '') return fallback
  const value = readBound(raw)
  if (value === undefined) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${name} must be a whole number of bytes between ${String(MIN_INBOUND_BYTES)} and ${String(MAX_INBOUND_BYTES)}; "${raw}" is not one.`
    )
  }
  return value
}

/**
 * Read both bounds at boot. Unset, empty or blank is the default.
 *
 * @throws Error naming the variable and the value when it is not a whole number
 *   from 1024 to 26214400.
 */
export const parseInboundEmailBounds = (env: Env): InboundEmailBounds => ({
  messageBytes: parseOne(env, SOVRIUM_EMAIL_INBOUND_MAX_BYTES_VAR, DEFAULT_INBOUND_MESSAGE_BYTES),
  attachmentBytes: parseOne(
    env,
    SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES_VAR,
    DEFAULT_INBOUND_ATTACHMENT_BYTES
  ),
})

/** The bounds for a message under way: each variable's value, else its default. Never throws. */
export const resolveInboundEmailBounds = (env: Env): InboundEmailBounds => ({
  messageBytes:
    readBound(rawOf(env, SOVRIUM_EMAIL_INBOUND_MAX_BYTES_VAR)) ?? DEFAULT_INBOUND_MESSAGE_BYTES,
  attachmentBytes:
    readBound(rawOf(env, SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES_VAR)) ??
    DEFAULT_INBOUND_ATTACHMENT_BYTES,
})
