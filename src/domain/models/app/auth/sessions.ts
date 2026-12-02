/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Session limits (`auth.sessions`).
 *
 * How long a signed-in session may last and whether an account may hold more
 * than one: an idle timeout ends a session nobody has used for a while, an
 * absolute timeout ends it a fixed time after sign-in whatever its use, and
 * `single` keeps only an account's most recent sign-in.
 *
 * Checked here: each duration's form and floor, and that an absolute timeout
 * is longer than the idle one. Without the block, a session lives as it
 * always has (seven days, extended while it is used).
 */

/** `<positive integer><unit>` with the unit in minutes, hours or days. */
const DURATION_PATTERN = /^[1-9]\d*[mhd]$/

const MINUTE = 60_000
const UNIT_MS: Readonly<Record<string, number>> = { m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE }

/** Milliseconds of a duration that matched {@link DURATION_PATTERN}. */
const durationMs = (value: string): number =>
  Number(value.slice(0, -1)) * (UNIT_MS[value.slice(-1)] ?? Number.NaN)

/**
 * A session duration at `path` (the key as an author writes it, such as
 * `auth.sessions.idleTimeout`), at least `floor`. Shared by the session limits
 * and by a single sign-on provider's own session length, so both read and
 * refuse a duration in the same words.
 */
export const sessionDuration = (
  path: string,
  floor: string,
  description: string,
  example: string
) => {
  const key = path.slice(path.lastIndexOf('.') + 1)
  return Schema.String.pipe(
    Schema.annotate({ description, examples: [example] }),
    Schema.check(
      Schema.makeFilter((value: string) => {
        if (!DURATION_PATTERN.test(value)) {
          return `${path}: ${JSON.stringify(value)} is not a duration. Write a whole number followed by m, h or d, such as "${example}".`
        }
        return durationMs(value) >= durationMs(floor)
          ? true
          : `${path}: ${JSON.stringify(value)} is shorter than ${floor}, the shortest ${key} allowed.`
      })
    )
  )
}

const duration = (key: string, floor: string, description: string, example: string) =>
  sessionDuration(`auth.sessions.${key}`, floor, description, example)

export const AuthSessionsSchema = Schema.Struct({
  idleTimeout: Schema.optional(
    duration(
      'idleTimeout',
      '5m',
      'End a session nobody has used for this long, such as "30m" or "8h". At least 5 minutes.',
      '30m'
    )
  ),
  absoluteTimeout: Schema.optional(
    duration(
      'absoluteTimeout',
      '15m',
      'End a session this long after it was opened, however much it is used, such as "12h" or "7d". At least 15 minutes.',
      '12h'
    )
  ),
  single: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        defaultNote: 'false',
        description:
          'Keep one session per account: a new sign-in ends the account’s other sessions, on every device.',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Session Limits',
    description:
      'How long a signed-in session may last, and whether an account may be signed in more than once. Without it, a session lasts seven days and is extended while it is used.',
    examples: [{ idleTimeout: '30m', absoluteTimeout: '12h', single: true }],
  }),
  Schema.check(
    Schema.makeFilter((sessions) => {
      const { idleTimeout, absoluteTimeout } = sessions
      if (idleTimeout === undefined || absoluteTimeout === undefined) return true
      return durationMs(absoluteTimeout) > durationMs(idleTimeout)
        ? true
        : `auth.sessions: absoluteTimeout ${JSON.stringify(absoluteTimeout)} is not longer than idleTimeout ${JSON.stringify(idleTimeout)}. Make the absolute timeout the longer one, or leave one of them out.`
    })
  )
)

/** @public */
export type AuthSessions = Schema.Schema.Type<typeof AuthSessionsSchema>
