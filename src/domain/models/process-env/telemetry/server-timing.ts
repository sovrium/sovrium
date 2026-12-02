/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * `SOVRIUM_SERVER_TIMING` — who sees the `Server-Timing` header of a page answer.
 *
 * Every page answer to a signed-in person carries a standard `Server-Timing`
 * header the browser's network panel shows under Timing: `total`, `data`,
 * `readmodel` (when the page reads through a read endpoint) and `render`. The
 * detail (one entry per table read and per endpoint called) names the app's
 * internals, so it goes to administrators only by default.
 *
 *  - unset, blank or `phases`: the phases to everyone signed in, the detail to
 *    administrators;
 *  - `detail`: the detail to everyone signed in (a staging instance);
 *  - `off`: no header for anyone.
 *
 * A visitor who is not signed in never gets the header, whatever the value: a
 * timing is a hint about what the page cache holds.
 *
 * ## Why env and NOT AppSchema
 *
 * Who may see timings is an operator choice: the same config runs in staging
 * with the detail open and in production with it closed.
 *
 * ## Refused at start
 *
 * Any other value refuses the start, naming the variable and the three values.
 * It is read once at start, so changing it takes a restart.
 */

/** The variable naming who sees the page timing header. */
export const SERVER_TIMING_VARIABLE = 'SOVRIUM_SERVER_TIMING'

/** The three accepted values, in the order the refusal names them. */
export const SERVER_TIMING_MODES = ['phases', 'detail', 'off'] as const

export const ServerTimingModeSchema = Schema.Literals(SERVER_TIMING_MODES).pipe(
  Schema.annotate({
    description:
      'Who sees the Server-Timing header of a page answer (SOVRIUM_SERVER_TIMING). phases (the default, also when unset): the phases total, data, readmodel and render for everyone signed in, and one entry per table read and per endpoint called for administrators. detail: those entries for everyone signed in. off: no header for anyone. A visitor who is not signed in never gets the header. Any other value stops the start. Read once at start: changing it takes a restart.',
    examples: ['phases', 'detail', 'off'],
  })
)

/** The resolved setting. */
export type ServerTimingMode = Schema.Schema.Type<typeof ServerTimingModeSchema>

/** The setting when the variable is unset or blank. */
export const DEFAULT_SERVER_TIMING_MODE: ServerTimingMode = 'phases'

/** An unset or blank value is "not provided": the default applies. */
const provided = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' ? undefined : value.trim()

const isServerTimingMode = (value: string): value is ServerTimingMode =>
  (SERVER_TIMING_MODES as readonly string[]).includes(value)

/**
 * The sentence that refuses the start for a value of the variable, or
 * `undefined` when the value is accepted or not provided.
 */
export const serverTimingRefusal = (raw: string | undefined): string | undefined => {
  const value = provided(raw)
  if (value === undefined || isServerTimingMode(value)) return undefined
  return `${SERVER_TIMING_VARIABLE} must be one of ${SERVER_TIMING_MODES.join(', ')} (unset means phases).`
}

/**
 * Read the setting from an env snapshot.
 *
 * @throws Error naming the variable and the three values when a set value is
 *   refused (see {@link serverTimingRefusal}); the boot check surfaces it
 *   before the port binds.
 */
export const parseServerTimingMode = (
  processEnv: Readonly<Record<string, string | undefined>>
): ServerTimingMode => {
  const raw = processEnv[SERVER_TIMING_VARIABLE]
  const refusal = serverTimingRefusal(raw)
  // eslint-disable-next-line functional/no-throw-statements -- fail-loud: the boot check names the variable before the port binds
  if (refusal !== undefined) throw new Error(refusal)
  return Schema.decodeUnknownSync(ServerTimingModeSchema)(
    provided(raw) ?? DEFAULT_SERVER_TIMING_MODE
  )
}

/**
 * The setting of an env snapshot, never throwing: a refused value reads as the
 * default, because the boot check has already refused a start carrying one.
 */
export const declaredServerTimingMode = (
  processEnv: Readonly<Record<string, string | undefined>>
): ServerTimingMode =>
  serverTimingRefusal(processEnv[SERVER_TIMING_VARIABLE]) === undefined
    ? parseServerTimingMode(processEnv)
    : DEFAULT_SERVER_TIMING_MODE
