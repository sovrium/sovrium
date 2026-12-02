/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ceilings on what one automation may cost the host.
 *
 * - `SOVRIUM_AUTOMATION_MAX_RUN_STEPS` — the most step executions one run may
 *   perform, at every depth: a top-level step, a loop or a branch step itself,
 *   each action a loop or branch body runs, each pass a `flow/goto` causes.
 *   Unset is 100000. A run started through `automation/call` is a run of its
 *   own, with its own count.
 *
 * - `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES` — the most output one step may
 *   keep, measured as the UTF-8 length of the output written out as JSON, for
 *   every step at every depth. Unset is 33554432 (32 MiB). A step past it
 *   fails and keeps none of it; a loop is measured as its results grow.
 *
 * - `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` — the most approval emails
 *   one automation sends over any 60 minutes, one per recipient. Unset is
 *   200; 0 sends none. A request past it is created and answered in the app
 *   as always; its emails are not sent, then or later.
 *
 * Like the default run timeout (`automations.ts`), the ceiling is the host's
 * resource limit, not a property of the app: the author of a webhook automation
 * would otherwise choose the bound on what its callers may cost. A malformed
 * value refuses the boot, naming the variable and the value, rather than falling
 * back to a default the operator meant to change.
 */

/** The step-ceiling variable's name. */
export const SOVRIUM_AUTOMATION_MAX_RUN_STEPS_VAR = 'SOVRIUM_AUTOMATION_MAX_RUN_STEPS'

/** The step executions one run may perform when the variable is unset. */
export const DEFAULT_MAX_RUN_STEPS = 100_000

const MIN_MAX_RUN_STEPS = 10
const MAX_MAX_RUN_STEPS = 10_000_000

/** The step-output bound variable's name. */
export const SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES_VAR =
  'SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES'

/** The bytes of output one step may keep when the variable is unset: 32 MiB. */
export const DEFAULT_MAX_STEP_OUTPUT_BYTES = 33_554_432

/** The approval-email ceiling variable's name. */
export const SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR_VAR =
  'SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR'

/** The approval emails one automation sends per hour when the variable is unset. */
export const DEFAULT_APPROVAL_EMAILS_PER_HOUR = 200

/** A whole-number variable: its name, its default and its accepted range. */
interface WholeNumberVar {
  readonly name: string
  readonly fallback: number
  readonly min: number
  readonly max: number
}

const MAX_RUN_STEPS: WholeNumberVar = {
  name: SOVRIUM_AUTOMATION_MAX_RUN_STEPS_VAR,
  fallback: DEFAULT_MAX_RUN_STEPS,
  min: MIN_MAX_RUN_STEPS,
  max: MAX_MAX_RUN_STEPS,
}

const MAX_STEP_OUTPUT_BYTES: WholeNumberVar = {
  name: SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES_VAR,
  fallback: DEFAULT_MAX_STEP_OUTPUT_BYTES,
  min: 65_536,
  max: 268_435_456,
}

const APPROVAL_EMAILS_PER_HOUR: WholeNumberVar = {
  name: SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR_VAR,
  fallback: DEFAULT_APPROVAL_EMAILS_PER_HOUR,
  min: 0,
  max: 1_000_000,
}

/** The value when it is a whole number inside the range, else `undefined`. */
const readWhole = (spec: WholeNumberVar, raw: string): number | undefined => {
  const value = Number(raw)
  return /^\d+$/.test(raw) && value >= spec.min && value <= spec.max ? value : undefined
}

const rawOf = (spec: WholeNumberVar, env: Readonly<Record<string, string | undefined>>) =>
  env[spec.name]?.trim() ?? ''

/**
 * Read a whole-number variable at boot. Unset, empty or blank is its default.
 *
 * @throws Error naming the variable and the value when it is not a whole number
 *   inside the range.
 */
const parseWhole = (
  spec: WholeNumberVar,
  env: Readonly<Record<string, string | undefined>>
): number => {
  const raw = rawOf(spec, env)
  if (raw === '') return spec.fallback
  const value = readWhole(spec, raw)
  if (value === undefined) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${spec.name} must be a whole number between ${String(spec.min)} and ${String(spec.max)}; "${raw}" is not one.`
    )
  }
  return value
}

/** The variable's value for work already under way: never throws, the boot refused a bad one. */
const resolveWhole = (
  spec: WholeNumberVar,
  env: Readonly<Record<string, string | undefined>>
): number => readWhole(spec, rawOf(spec, env)) ?? spec.fallback

/**
 * Resolve `SOVRIUM_AUTOMATION_MAX_RUN_STEPS` at boot.
 *
 * @throws Error naming the variable and the value when it is not a whole number
 *   from 10 to 10000000.
 */
export const parseSovriumAutomationMaxRunSteps = (
  env: Readonly<Record<string, string | undefined>>
): number => parseWhole(MAX_RUN_STEPS, env)

/** The step ceiling of a run about to start: the variable's value, else 100000. */
export const resolveAutomationMaxRunSteps = (
  env: Readonly<Record<string, string | undefined>>
): number => resolveWhole(MAX_RUN_STEPS, env)

/**
 * The failure of a run that reached its step ceiling, naming the ceiling, the
 * variable and the step that did not run.
 */
export const runStepCeilingError = (ceiling: number, step: string): string =>
  `Run stopped: it reached ${String(ceiling)} step executions, the most one run may execute (${SOVRIUM_AUTOMATION_MAX_RUN_STEPS_VAR}); step '${step}' did not run.`

/**
 * Resolve `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES` at boot.
 *
 * @throws Error naming the variable and the value when it is not a whole number
 *   from 65536 to 268435456.
 */
export const parseSovriumAutomationMaxStepOutputBytes = (
  env: Readonly<Record<string, string | undefined>>
): number => parseWhole(MAX_STEP_OUTPUT_BYTES, env)

/** The output bound of a run about to start: the variable's value, else 32 MiB. */
export const resolveAutomationMaxStepOutputBytes = (
  env: Readonly<Record<string, string | undefined>>
): number => resolveWhole(MAX_STEP_OUTPUT_BYTES, env)

/**
 * The failure of a step whose output passed the bound, naming the step, the
 * size, the bound and the variable.
 */
export const stepOutputBoundError = (step: string, bytes: number, bound: number): string =>
  `Step '${step}' returned ${String(bytes)} bytes of output, more than one step may keep (${String(bound)}, ${SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES_VAR}).`

/**
 * Resolve `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` at boot.
 *
 * @throws Error naming the variable and the value when it is not a whole number
 *   from 0 to 1000000.
 */
export const parseSovriumAutomationApprovalEmailsPerHour = (
  env: Readonly<Record<string, string | undefined>>
): number => parseWhole(APPROVAL_EMAILS_PER_HOUR, env)

/** The approval-email ceiling for a request being raised: the variable's value, else 200. */
export const resolveAutomationApprovalEmailsPerHour = (
  env: Readonly<Record<string, string | undefined>>
): number => resolveWhole(APPROVAL_EMAILS_PER_HOUR, env)
