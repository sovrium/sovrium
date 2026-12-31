/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bounds on a view taken out as a file, other than by downloading it.
 *
 * - `SOVRIUM_FEED_MAX_ROWS` — the most rows one answer of a view's feed holds,
 *   and the most a view emailed from a page may hold. Unset is 50000; 1 to
 *   200000 (rows are read whole before an answer). A feed of a view holding
 *   more answers that many and says so in `X-Sovrium-Feed-Truncated: true`; an
 *   emailed view holding more is refused.
 * - `SOVRIUM_EMAIL_EXPORT_MAX_BYTES` — the largest file a view emailed from a
 *   page attaches. Unset is 10485760 (10 MiB); 65536 to 26214400 (25 MiB). A
 *   larger file is refused with 413 before anything is sent.
 *
 * A malformed value refuses the boot, naming the variable and the value (a
 * number, never a secret). Pure: the environment is a parameter.
 */

type Env = Readonly<Record<string, string | undefined>>

/** A whole-number bound: its variable, its default and its accepted range. */
interface Bound {
  readonly name: string
  readonly fallback: number
  readonly min: number
  readonly max: number
}

export const SOVRIUM_FEED_MAX_ROWS_VAR = 'SOVRIUM_FEED_MAX_ROWS'
export const SOVRIUM_EMAIL_EXPORT_MAX_BYTES_VAR = 'SOVRIUM_EMAIL_EXPORT_MAX_BYTES'

/** The rows one feed answer holds when the variable is unset. */
export const DEFAULT_FEED_MAX_ROWS = 50_000

/** The largest emailed file when the variable is unset: 10 MiB. */
export const DEFAULT_EMAIL_EXPORT_MAX_BYTES = 10_485_760

const FEED_MAX_ROWS: Bound = {
  name: SOVRIUM_FEED_MAX_ROWS_VAR,
  fallback: DEFAULT_FEED_MAX_ROWS,
  min: 1,
  max: 200_000,
}

const EMAIL_EXPORT_MAX_BYTES: Bound = {
  name: SOVRIUM_EMAIL_EXPORT_MAX_BYTES_VAR,
  fallback: DEFAULT_EMAIL_EXPORT_MAX_BYTES,
  min: 65_536,
  max: 26_214_400,
}

/**
 * Read a bound. Unset, empty or blank is its default.
 *
 * @throws Error naming the variable and the value when it is not a whole number in range.
 */
const parseBound = (spec: Bound, env: Env): number => {
  const raw = env[spec.name]?.trim() ?? ''
  if (raw === '') return spec.fallback
  const value = Number(raw)
  if (/^\d+$/.test(raw) && value >= spec.min && value <= spec.max) return value
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(
    `${spec.name} must be a whole number between ${String(spec.min)} and ${String(spec.max)}; "${raw}" is not one.`
  )
}

/**
 * Resolve `SOVRIUM_FEED_MAX_ROWS`, at boot and on each feed read.
 *
 * @throws Error naming the variable when it is not a whole number from 1 to 200000.
 */
export const parseSovriumFeedMaxRows = (env: Env): number => parseBound(FEED_MAX_ROWS, env)

/**
 * Resolve `SOVRIUM_EMAIL_EXPORT_MAX_BYTES`, at boot and on each send.
 *
 * @throws Error naming the variable when it is not a whole number from 65536 to 26214400.
 */
export const parseSovriumEmailExportMaxBytes = (env: Env): number =>
  parseBound(EMAIL_EXPORT_MAX_BYTES, env)
