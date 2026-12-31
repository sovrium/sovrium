/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The errors a reader who does not read every run is shown in place of the
 * ones the run history keeps: a step that recorded a `clientError` (a
 * hand-started write the database refused for a value another record holds)
 * reads as that, and so does the run's own error when it is that step's. Each
 * attempt of a step that ran under a retry policy is judged on its own, however
 * the step ended. An admin reads the history whole, the write's own failure and
 * the database's reason included.
 */

import {
  attemptsOfOutput,
  outputWithAttemptErrors,
} from '@/application/use-cases/automations/run/client-error'
import { readStoredAttemptErrors } from '@/application/use-cases/automations/run/nested-step-record'

/** A judged step: its own error, its client error and its `nested` column, raw from its row. */
interface ClientErrorStep {
  readonly error?: string | null
  readonly clientError?: string | null
  readonly nested?: unknown
}

/**
 * The attempt history a run shows: the attempts of the last step that ran
 * under a retry policy (`dispatchWithRetry` records them on its output), or
 * none when no step was retried.
 */
export const attemptsOfSteps = (
  steps: ReadonlyArray<{ readonly output?: unknown }>
): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  const last = steps.findLast((step) => attemptsOfOutput(step.output) !== undefined)
  return (attemptsOfOutput(last?.output) ?? []) as ReadonlyArray<Readonly<Record<string, unknown>>>
}

/**
 * The error `judged` shows for each attempt `output` lists, by position. A row
 * stored before attempts were judged one by one kept only the step's client
 * error: each of its attempts reads as the step does.
 */
const shownAttemptErrors = (
  output: unknown,
  judged: ClientErrorStep
): ReadonlyArray<string | null> | undefined => {
  const { attemptClientErrors } = readStoredAttemptErrors(judged.nested)
  if (attemptClientErrors !== undefined) return attemptClientErrors
  const { clientError } = judged
  return typeof clientError === 'string'
    ? attemptsOfOutput(output)?.map(() => clientError)
    : undefined
}

/**
 * Each step of `steps` as such a reader is shown it, by position in `judged`:
 * its client error in place of its own, and in its output each attempt's in
 * place of that attempt's.
 */
export const stepsWithClientErrors = <
  T extends { readonly error?: string | null; readonly output?: unknown },
>(
  steps: readonly T[],
  judged: readonly ClientErrorStep[]
): readonly T[] =>
  steps.map((step, index) => {
    const own = judged[index]
    if (own === undefined) return step
    const shown = shownAttemptErrors(step.output, own)
    return {
      ...step,
      ...(typeof own.clientError === 'string' ? { error: own.clientError } : {}),
      ...(shown === undefined ? {} : { output: outputWithAttemptErrors(step.output, shown) }),
    }
  })

/**
 * The run's own error as such a reader reads it: the client error of the step
 * whose error it is, else unchanged.
 */
export const runErrorWithClientError = <B extends { readonly error?: string | null }>(
  body: B,
  judged: readonly ClientErrorStep[]
): B => {
  if (typeof body.error !== 'string') return body
  const shown = judged.find(
    (step) => step.error === body.error && typeof step.clientError === 'string'
  )?.clientError
  return typeof shown === 'string' ? { ...body, error: shown } : body
}
