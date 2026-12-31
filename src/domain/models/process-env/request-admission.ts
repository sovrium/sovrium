/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_MAX_ACTIVE_REQUESTS` and `SOVRIUM_MAX_QUEUED_REQUESTS`: how many
 * requests one instance works on at once, and how many more may wait their
 * turn. Past both, a request is answered busy at once (`503` with a
 * `Retry-After`) instead of waiting without bound.
 *
 * Like every bound on what readers may cost the host, they are the
 * operator's, never the app's, and identical self-hosted and on Cloud. A
 * malformed value refuses the boot, naming the variable and the value, rather
 * than falling back to a ceiling the operator meant to change.
 */

/** The variable bounding the requests at work. */
export const SOVRIUM_MAX_ACTIVE_REQUESTS_VAR = 'SOVRIUM_MAX_ACTIVE_REQUESTS'

/** The variable bounding the requests waiting their turn. */
export const SOVRIUM_MAX_QUEUED_REQUESTS_VAR = 'SOVRIUM_MAX_QUEUED_REQUESTS'

/**
 * The requests an instance works on at once when the variable is unset,
 * whatever each one waits on (the database, its render, an outside call): a
 * turn is not a database place. The database is bounded on its own, where its
 * statements wait for a connection or a reader, in the order they arrive.
 */
export const DEFAULT_MAX_ACTIVE_REQUESTS = 64

/** The requests that may wait their turn when the variable is unset. */
export const DEFAULT_MAX_QUEUED_REQUESTS = 256

/** The largest value either variable accepts. */
const MAX_BOUND = 100_000

type Env = Readonly<Record<string, string | undefined>>

/** The two bounds of an instance's admission. */
export interface RequestAdmissionBounds {
  /** Requests at work at once, at least 1. */
  readonly maxActive: number
  /** Requests waiting their turn, `0` letting none wait. */
  readonly maxQueued: number
}

/** The variable's value when it is a whole number from `least` to the bound, else `undefined`. */
const readBound = (raw: string | undefined, least: number): number | undefined => {
  const text = raw?.trim() ?? ''
  const value = Number(text)
  return /^\d+$/.test(text) && value >= least && value <= MAX_BOUND ? value : undefined
}

/** The refusal of a malformed value of `variable`, or `undefined` when it is accepted or unset. */
const refusalOf = (
  variable: string,
  raw: string | undefined,
  least: number
): string | undefined => {
  const text = raw?.trim() ?? ''
  if (text === '' || readBound(text, least) !== undefined) return undefined
  return `${variable} must be a whole number between ${String(least)} and ${String(MAX_BOUND)}; "${text}" is not one.`
}

/**
 * Check both variables at boot. Unset, empty or blank is accepted (the
 * default applies).
 *
 * @throws Error naming the variable and the value when `SOVRIUM_MAX_ACTIVE_REQUESTS`
 *   is not a whole number from 1, or `SOVRIUM_MAX_QUEUED_REQUESTS` from 0.
 */
export const parseRequestAdmissionBounds = (env: Env): RequestAdmissionBounds => {
  const refusal =
    refusalOf(SOVRIUM_MAX_ACTIVE_REQUESTS_VAR, env[SOVRIUM_MAX_ACTIVE_REQUESTS_VAR], 1) ??
    refusalOf(SOVRIUM_MAX_QUEUED_REQUESTS_VAR, env[SOVRIUM_MAX_QUEUED_REQUESTS_VAR], 0)
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  if (refusal !== undefined) throw new Error(refusal)
  return resolveRequestAdmissionBounds(env)
}

/** The bounds an instance runs with. Never throws: the boot refused a malformed value. */
export const resolveRequestAdmissionBounds = (env: Env): RequestAdmissionBounds => ({
  maxActive: readBound(env[SOVRIUM_MAX_ACTIVE_REQUESTS_VAR], 1) ?? DEFAULT_MAX_ACTIVE_REQUESTS,
  maxQueued: readBound(env[SOVRIUM_MAX_QUEUED_REQUESTS_VAR], 0) ?? DEFAULT_MAX_QUEUED_REQUESTS,
})
