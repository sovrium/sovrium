/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_AI_SUMMARY_MAX_ROWS` and `SOVRIUM_AI_SUMMARY_MAX_CHARS` — the most
 * rows of a view, and the most characters of rows together, a page's
 * `openAiSummary` button sends to the model.
 *
 * `SOVRIUM_AI_SUMMARY_MAX_ROWS` — the most rows of a view a page's
 * `openAiSummary` button sends to the model. Unset is 500; a whole number from
 * 1 to 5000. A view holding more sends its first rows and says the summary is
 * truncated.
 *
 * A malformed value refuses the boot, naming the variable (a number, never a
 * secret). Pure: the environment is a parameter.
 */

type Env = Readonly<Record<string, string | undefined>>

export const SOVRIUM_AI_SUMMARY_MAX_ROWS_VAR = 'SOVRIUM_AI_SUMMARY_MAX_ROWS'

/** The rows one summary reads when the variable is unset. */
export const DEFAULT_AI_SUMMARY_MAX_ROWS = 500

const MAX_AI_SUMMARY_ROWS = 5000

/**
 * Resolve `SOVRIUM_AI_SUMMARY_MAX_ROWS`, at boot and on each summary. Unset,
 * empty or blank is the default.
 *
 * @throws Error naming the variable and its range when it is not a whole number from 1 to 5000.
 */
export const parseSovriumAiSummaryMaxRows = (env: Env): number => {
  const raw = env[SOVRIUM_AI_SUMMARY_MAX_ROWS_VAR]?.trim() ?? ''
  if (raw === '') return DEFAULT_AI_SUMMARY_MAX_ROWS
  const value = Number(raw)
  if (/^\d+$/.test(raw) && value >= 1 && value <= MAX_AI_SUMMARY_ROWS) return value
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(
    `${SOVRIUM_AI_SUMMARY_MAX_ROWS_VAR} must be a whole number from 1 to ${String(MAX_AI_SUMMARY_ROWS)}.`
  )
}

export const SOVRIUM_AI_SUMMARY_MAX_CHARS_VAR = 'SOVRIUM_AI_SUMMARY_MAX_CHARS'

/** The characters of rows one summary sends together when the variable is unset. */
export const DEFAULT_AI_SUMMARY_MAX_CHARS = 200_000

const MIN_AI_SUMMARY_CHARS = 1000

const MAX_AI_SUMMARY_CHARS = 2_000_000

/**
 * Resolve `SOVRIUM_AI_SUMMARY_MAX_CHARS`, the most characters the rows of one
 * summary hold together, at boot and on each summary. Unset, empty or blank
 * is the default (200,000). Rows are taken in the view's order until the next
 * one would pass it, and the summary then says it is truncated.
 *
 * @throws Error naming the variable and its range when it is not a whole number from 1000 to 2000000.
 */
export const parseSovriumAiSummaryMaxChars = (env: Env): number => {
  const raw = env[SOVRIUM_AI_SUMMARY_MAX_CHARS_VAR]?.trim() ?? ''
  if (raw === '') return DEFAULT_AI_SUMMARY_MAX_CHARS
  const value = Number(raw)
  if (/^\d+$/.test(raw) && value >= MIN_AI_SUMMARY_CHARS && value <= MAX_AI_SUMMARY_CHARS) {
    return value
  }
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(
    `${SOVRIUM_AI_SUMMARY_MAX_CHARS_VAR} must be a whole number from ${String(MIN_AI_SUMMARY_CHARS)} to ${String(MAX_AI_SUMMARY_CHARS)}.`
  )
}
