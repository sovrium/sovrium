/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The error a reader who does not read every run is shown in place of the one
 * the run history keeps. A hand-started write the database refused because
 * another record holds the value reads as any other refused write
 * (`Resource not found`), whether or not its starter may read that record; an
 * admin reading the run keeps the write's own failure and the database's
 * reason. A step records it (`step-record.ts`), the run carries it while its
 * own error is still that step's, and every road a non-admin reads a run by
 * shows it instead.
 *
 * A step that ran under a retry policy is judged attempt by attempt: what one
 * attempt shows never depends on what the next one did.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * The error such a reader is shown for each attempt a step's output lists
 * (`output.attempts`), by position: `null` where the attempt's own stands.
 * Kept BESIDE the output, never in it, so neither the history an admin reads
 * nor a later step (`{{steps.<name>.attempts}}`) finds it there.
 */
export interface AttemptClientErrorsField {
  readonly attemptClientErrors?: ReadonlyArray<string | null>
}

/** A step's or a run's error as such a reader is shown it, when that differs. */
export interface ClientErrorField extends AttemptClientErrorsField {
  readonly clientError?: string
}

/** The field for a step's settled attempts, oldest first: absent when each one's own error stands. */
export const attemptClientErrorsOf = (
  attempts: ReadonlyArray<ClientErrorField>
): AttemptClientErrorsField =>
  attempts.some((attempt) => attempt.clientError !== undefined)
    ? { attemptClientErrors: attempts.map((attempt) => attempt.clientError ?? null) }
    : {}

/** The attempts `output` lists, or `undefined` when it lists none. */
export const attemptsOfOutput = (output: unknown): ReadonlyArray<unknown> | undefined => {
  const attempts = isRecord(output) ? output['attempts'] : undefined
  return Array.isArray(attempts) ? attempts : undefined
}

/**
 * `output` with each failed attempt it lists reading the error `shown` holds at
 * its position, and every other attempt left as it is.
 */
export const outputWithAttemptErrors = (
  output: unknown,
  shown: AttemptClientErrorsField['attemptClientErrors']
): unknown => {
  const attempts = attemptsOfOutput(output)
  if (shown === undefined || attempts === undefined || !isRecord(output)) return output
  return {
    ...output,
    attempts: attempts.map((attempt, index) => {
      const error = shown[index]
      return typeof error === 'string' && isRecord(attempt) && typeof attempt['error'] === 'string'
        ? { ...attempt, error }
        : attempt
    }),
  }
}

/**
 * The client errors of the attempts a finished run's `lastOutput` lists. That
 * output merges every step's, so the attempts are one step's: the step whose
 * output holds the same list.
 */
export const lastOutputAttemptErrors = (final: {
  readonly steps: ReadonlyArray<AttemptClientErrorsField & { readonly name: string }>
  readonly actions: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly lastOutput: unknown
}): AttemptClientErrorsField => {
  const attempts = attemptsOfOutput(final.lastOutput)
  if (attempts === undefined) return {}
  const step = final.steps.findLast(
    ({ name, attemptClientErrors }) =>
      attemptClientErrors !== undefined && attemptsOfOutput(final.actions[name]) === attempts
  )
  return step?.attemptClientErrors === undefined
    ? {}
    : { attemptClientErrors: step.attemptClientErrors }
}

/** The run error such a reader is shown, keyed by the run error it stands for. */
export interface RunClientErrorField {
  readonly runClientError?: { readonly error: string; readonly shown: string }
}

/**
 * The run's client error after a step: this step's when it set the run error,
 * the one already held while the run error is unchanged, else none.
 */
export const runClientErrorAfterStep = (
  held: RunClientErrorField & { readonly runError: string | undefined },
  runError: string | undefined,
  shown: string | undefined
): RunClientErrorField => {
  if (runError === held.runError) {
    return held.runClientError === undefined ? {} : { runClientError: held.runClientError }
  }
  return runError === undefined || shown === undefined
    ? {}
    : { runClientError: { error: runError, shown } }
}

/** The client error of a finished run: only while its error is still the one it stands for. */
export const runResultClientError = (
  final: RunClientErrorField & { readonly runError: string | undefined }
): ClientErrorField =>
  final.runClientError !== undefined && final.runClientError.error === final.runError
    ? { clientError: final.runClientError.shown }
    : {}
