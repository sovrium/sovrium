/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The refusal a relationship field's `maxPerTarget` raises from the database,
 * when a write would link one more record to a related record that is full.
 *
 * The check runs in a trigger, inside the write's own statement, so every write
 * door is held to it. The trigger raises with this module's vocabulary and the
 * driver classifier (`driver-failure.ts`) reads it back as the `link-capacity`
 * constraint class: PostgreSQL by the SQLSTATE below, SQLite by the message its
 * `RAISE(ABORT, …)` carries, since every trigger abort there shares one code.
 */

/** The SQLSTATE the PostgreSQL trigger raises with: a code of Sovrium's own, never a built-in one. */
export const LINK_CAPACITY_SQLSTATE = 'SV409'

/** The text every link-capacity refusal opens with, on both engines. */
const LINK_CAPACITY_PREFIX = 'maxPerTarget reached for'

/** A relationship's limit: a fixed number, or the related record's field that holds it. */
export type LinkCapacityLimit = number | { readonly field: string }

/** The column part of every refusal: the prefix, then the column in double quotes. */
const columnPart = (column: string): string => `${LINK_CAPACITY_PREFIX} "${column}"`

/**
 * The message a trigger raises for `column` and its `limit`: the prefix, the
 * column in double quotes, so a column name that is a prefix of another
 * (`event`, `event_id`) is never read as the other, then the limit as the
 * config wrote it: `(limit 3)`, or `(limit set by "capacity")` for a limit read
 * on the related record, whose value never enters the message.
 */
export const linkCapacityRefusalMessage = (column: string, limit: LinkCapacityLimit): string =>
  typeof limit === 'number'
    ? `${columnPart(column)} (limit ${limit})`
    : `${columnPart(column)} (limit set by "${limit.field}")`

/** True when `message` is a link-capacity refusal a trigger raised. */
export const isLinkCapacityRefusal = (message: unknown): boolean =>
  typeof message === 'string' && message.startsWith(LINK_CAPACITY_PREFIX)

/** True when `source`, a driver message, is the refusal for `column`. */
export const namesLinkCapacityColumn = (source: string, column: string): boolean =>
  source.includes(`${columnPart(column)} `) || source.endsWith(columnPart(column))

const LIMIT_PATTERN = /maxPerTarget reached for "[^"]*" \((?:limit (\d+)|limit set by "([^"]+)")\)/

/** The limit one message names, or `undefined` when it is no refusal of ours. */
const limitInMessage = (message: unknown): LinkCapacityLimit | undefined => {
  if (typeof message !== 'string') return undefined
  const match = LIMIT_PATTERN.exec(message)
  if (match === null) return undefined
  return match[1] !== undefined ? Number(match[1]) : { field: match[2] ?? '' }
}

/**
 * The limit a link-capacity refusal named, read along the error's `cause`
 * chain (the driver error sits below the wrappers that reach the API);
 * `undefined` when no refusal of ours is found, e.g. a trigger installed
 * before the limit was part of its message.
 */
export const linkCapacityLimitOf = (error: unknown, depth = 0): LinkCapacityLimit | undefined => {
  if (error === null || typeof error !== 'object' || depth > 8) return undefined
  const { message, cause } = error as { readonly message?: unknown; readonly cause?: unknown }
  return limitInMessage(message) ?? linkCapacityLimitOf(cause, depth + 1)
}

/**
 * The client-facing refusal for `field`, the link the caller wrote: the field,
 * then the limit. A fixed limit is the config's own number; a limit read on the
 * related record names the field that sets it, never its value, which the
 * writer's role may not be allowed to read (S4).
 */
export const linkCapacityAnswerMessage = (field: string, limit: LinkCapacityLimit): string =>
  typeof limit === 'number'
    ? `${field}: the linked record has no room left; at most ${limit} records may link to it`
    : `${field}: the linked record has no room left; its ${limit.field} field sets how many records may link to it`
