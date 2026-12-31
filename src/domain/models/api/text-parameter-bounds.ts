/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one check for "a text parameter of at most N characters", shared by
 * every read route that bounds a parameter by its length: a free-text search
 * term, an exact-match id or name, a cursor, a prefix. A bound reads only the
 * request's own text, so a refusal says nothing about what the route holds;
 * each route asks after its own gate and before it reads anything. The HTTP
 * answer is `queryBoundsRefusal` (`presentation/api/runtime`).
 */

/** The longest id or name an exact-match filter compares. */
export const EXACT_MATCH_MAX_LENGTH = 256

/** The longest opaque cursor or key prefix a list takes: the longest key a store accepts. */
export const CURSOR_MAX_LENGTH = 1024

/** The longest media type a filter compares: the 255 characters a type may hold (RFC 6838). */
export const MIME_TYPE_MAX_LENGTH = 255

/** Each bounded parameter, and the most characters it may hold. */
export type TextBounds = Readonly<Record<string, number>>

/** Why one text parameter is longer than `max`, naming it and the limit, or `undefined`. */
export const textParameterRefusal = (
  parameter: string,
  text: string | undefined,
  max: number
): string | undefined =>
  text !== undefined && text.length > max
    ? `Invalid ${parameter}: at most ${String(max)} characters.`
    : undefined

/** The first of `bounds` a request breaks, in their order, or `undefined`. */
export const textParametersRefusal = (
  read: (parameter: string) => string | undefined,
  bounds: TextBounds
): string | undefined =>
  Object.entries(bounds)
    .map(([parameter, max]) => textParameterRefusal(parameter, read(parameter), max))
    .find((refusal) => refusal !== undefined)

/** The first of `bounds` a decoded record of query values breaks, or `undefined`. */
export const recordBoundsRefusal = (
  raw: Readonly<Record<string, unknown>>,
  bounds: TextBounds
): string | undefined =>
  textParametersRefusal((parameter) => {
    const value = raw[parameter]
    return typeof value === 'string' ? value : undefined
  }, bounds)
