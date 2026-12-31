/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bounds on what a run of an automation with `onFailure: rollback` keeps
 * to undo its record writes.
 *
 * - `SOVRIUM_AUTOMATION_MAX_UNDO_WRITES` — the most record writes one run
 *   keeps to undo, a bulk step counting each record. Unset is 1000; 1 to 100000.
 * - `SOVRIUM_AUTOMATION_MAX_UNDO_BYTES` — the most bytes of earlier and written
 *   values one run keeps, measured as the UTF-8 length of their JSON. Unset is
 *   10485760 (10 MiB); 1024 to 1073741824.
 *
 * The step whose write would pass either fails before writing, naming the
 * variable. A malformed value refuses the boot, naming the variable and the value.
 */

/** The write bound's variable name. */
export const SOVRIUM_AUTOMATION_MAX_UNDO_WRITES_VAR = 'SOVRIUM_AUTOMATION_MAX_UNDO_WRITES'

/** The byte bound's variable name. */
export const SOVRIUM_AUTOMATION_MAX_UNDO_BYTES_VAR = 'SOVRIUM_AUTOMATION_MAX_UNDO_BYTES'

/** The record writes one run keeps to undo when the variable is unset. */
export const DEFAULT_MAX_UNDO_WRITES = 1000

/** The bytes of values one run keeps to undo when the variable is unset: 10 MiB. */
export const DEFAULT_MAX_UNDO_BYTES = 10_485_760

/** A whole-number bound: its variable, its default and its accepted range. */
interface UndoBound {
  readonly name: string
  readonly fallback: number
  readonly min: number
  readonly max: number
}

const MAX_UNDO_WRITES: UndoBound = {
  name: SOVRIUM_AUTOMATION_MAX_UNDO_WRITES_VAR,
  fallback: DEFAULT_MAX_UNDO_WRITES,
  min: 1,
  max: 100_000,
}

const MAX_UNDO_BYTES: UndoBound = {
  name: SOVRIUM_AUTOMATION_MAX_UNDO_BYTES_VAR,
  fallback: DEFAULT_MAX_UNDO_BYTES,
  min: 1024,
  max: 1_073_741_824,
}

const rawOf = (spec: UndoBound, env: Readonly<Record<string, string | undefined>>): string =>
  env[spec.name]?.trim() ?? ''

/** The value when it is a whole number inside the range, else `undefined`. */
const readBound = (spec: UndoBound, raw: string): number | undefined => {
  const value = Number(raw)
  return /^\d+$/.test(raw) && value >= spec.min && value <= spec.max ? value : undefined
}

/**
 * Read a bound at boot. Unset, empty or blank is its default.
 *
 * @throws Error naming the variable and the value when it is not a whole number in range.
 */
const parseBound = (spec: UndoBound, env: Readonly<Record<string, string | undefined>>): number => {
  const raw = rawOf(spec, env)
  if (raw === '') return spec.fallback
  const value = readBound(spec, raw)
  if (value === undefined) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${spec.name} must be a whole number between ${String(spec.min)} and ${String(spec.max)}; "${raw}" is not one.`
    )
  }
  return value
}

/**
 * Resolve `SOVRIUM_AUTOMATION_MAX_UNDO_WRITES` at boot.
 *
 * @throws Error naming the variable and the value when it is not a whole number from 1 to 100000.
 */
export const parseSovriumAutomationMaxUndoWrites = (
  env: Readonly<Record<string, string | undefined>>
): number => parseBound(MAX_UNDO_WRITES, env)

/**
 * Resolve `SOVRIUM_AUTOMATION_MAX_UNDO_BYTES` at boot.
 *
 * @throws Error naming the variable and the value when it is not a whole number
 *   from 1024 to 1073741824.
 */
export const parseSovriumAutomationMaxUndoBytes = (
  env: Readonly<Record<string, string | undefined>>
): number => parseBound(MAX_UNDO_BYTES, env)

/** Both bounds for a run under way: each variable's value, else its default. Never throws. */
export const resolveAutomationUndoBounds = (
  env: Readonly<Record<string, string | undefined>>
): { readonly writes: number; readonly bytes: number } => ({
  writes: readBound(MAX_UNDO_WRITES, rawOf(MAX_UNDO_WRITES, env)) ?? MAX_UNDO_WRITES.fallback,
  bytes: readBound(MAX_UNDO_BYTES, rawOf(MAX_UNDO_BYTES, env)) ?? MAX_UNDO_BYTES.fallback,
})

/** The failure of a write that would pass the write bound, naming the variable. */
export const undoWritesBoundError = (table: string, bound: number): string =>
  `This write to ${table} would keep more than ${String(bound)} record writes to undo, the most one run keeps (${SOVRIUM_AUTOMATION_MAX_UNDO_WRITES_VAR}); nothing was written.`

/** The failure of a write that would pass the byte bound, naming the variable. */
export const undoBytesBoundError = (table: string, bound: number): string =>
  `This write to ${table} would keep more than ${String(bound)} bytes of values to undo, the most one run keeps (${SOVRIUM_AUTOMATION_MAX_UNDO_BYTES_VAR}); nothing was written.`
