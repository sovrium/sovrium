/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run of a `confidential: true` automation keeps once it ends: its
 * outline (status, trigger name, timings, each step's name, position, status
 * and timings) and none of its values. Its error text is a value too (a
 * refused duplicate quotes what it refused), so a failed run and its failed
 * step carry {@link CONFIDENTIAL_WITHHELD_NOTE} instead, and so does every
 * channel the error would leave the run by: the failure email, the
 * `automation-failure` handlers' trigger data, the operator's alert.
 *
 * The run itself behaves as any other: a synchronous caller receives its
 * answer, a paused run keeps what its resume reads until it ends.
 */

/** The note a confidential run and its failed step carry in place of an error. */
export const CONFIDENTIAL_WITHHELD_NOTE =
  'Withheld: this automation keeps its run data confidential.'

/** Whether an automation declares its runs confidential. */
export const isConfidentialAutomation = (
  automation: { readonly confidential?: boolean | undefined } | undefined
): boolean => automation?.confidential === true

/**
 * Whether a run is confidential: its automation declares it, or the run was
 * marked so by what started it (a confidential caller through
 * `automation/call`, or its own row when it resumes). The mark is written when
 * the run starts and decides at its end, whatever the config says by then.
 */
export const isConfidentialRun = (run: {
  readonly automation?: { readonly confidential?: boolean | undefined } | undefined
  readonly confidential?: boolean | undefined
}): boolean => run.confidential === true || isConfidentialAutomation(run.automation)

/** Whether the automation named `name` in `app` declares its runs confidential. */
export const isConfidentialAutomationNamed = (
  app:
    | {
        readonly automations?:
          | ReadonlyArray<{ readonly name: string; readonly confidential?: boolean | undefined }>
          | undefined
      }
    | undefined,
  name: string
): boolean =>
  isConfidentialAutomation(app?.automations?.find((automation) => automation.name === name))

/** `error` as a confidential run reports it: the withheld note, or nothing when there was none. */
export const withheldError = <E extends string | undefined>(
  confidential: boolean,
  error: E
): E | typeof CONFIDENTIAL_WITHHELD_NOTE =>
  confidential && error !== undefined ? CONFIDENTIAL_WITHHELD_NOTE : error

/**
 * The error a failed run reports outside itself (its failure handlers, the
 * operator's alert): the withheld note for a confidential automation, whose
 * error text may quote a value it carried.
 */
export const reportedRunError = (
  automation: { readonly confidential?: boolean | undefined },
  runError: string | undefined
): string => withheldError(isConfidentialAutomation(automation), runError ?? 'Automation failed')

/**
 * What a confidential run keeps of a step's output: a command step's exit code
 * and duration, or a `computer` step's duration alone ([internal ref] D6: its
 * outcome and duration, nothing of the files it named).
 */
export type ConfidentialStepOutline =
  | { readonly exitCode: number | null; readonly durationMs: number }
  | { readonly durationMs: number }

/** The keys an `ssh/command` step's output holds, in no particular order. */
const COMMAND_OUTPUT_KEYS = [
  'durationMs',
  'exitCode',
  'stderr',
  'stderrTruncated',
  'stdout',
  'stdoutTruncated',
] as const

const sameKeys = (value: object, keys: readonly string[]): boolean =>
  Object.keys(value).toSorted().join('\u0000') === keys.join('\u0000')

/**
 * The outline a confidential run keeps of a step's output, or `undefined`
 * when it keeps none of it. A command step's output (`ssh/command`: its exit
 * code, its outputs and its duration), or an outline already kept, keeps its
 * exit code and its duration: two numbers that say whether and how the
 * command ran, and nothing it read or wrote. A `computer` step's outline,
 * its duration alone, keeps itself. Every other output keeps nothing. The shape is recognised by its exact keys and their types, so
 * the stored outline answers the same test again, which the confidential-run
 * sweep reads (`automation-run-withhold.ts`).
 */
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** Whether `output` has the keys of a command step's output, or of an outline already kept. */
const isCommandShaped = (output: object): boolean =>
  sameKeys(output, ['durationMs', 'exitCode']) || sameKeys(output, COMMAND_OUTPUT_KEYS)

export const confidentialStepOutline = (output: unknown): ConfidentialStepOutline | undefined => {
  if (output === null || typeof output !== 'object' || Array.isArray(output)) return undefined
  const { exitCode, durationMs } = output as Readonly<Record<string, unknown>>
  if (!isFiniteNumber(durationMs)) return undefined
  // A `computer` step's outline, kept since the step's record was built (`run/step-record.ts`).
  if (sameKeys(output, ['durationMs'])) return { durationMs }
  const exit = exitCode === null || isFiniteNumber(exitCode)
  return isCommandShaped(output) && exit
    ? { exitCode: exitCode as number | null, durationMs }
    : undefined
}
