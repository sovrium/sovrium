/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run hides as it ends, read from what it still holds in memory: the
 * passwords it carried, what it says of them, and the mask its readers are shown it
 * through (`unsaid-run.ts`), the same one its row is read with later.
 *
 * Its error is stored through that mask: a row that keeps no starting data, for a `minimal`
 * history, has nothing to find in it any more. Of a body too large to keep the row holds
 * the size alone whatever the history, so nothing of that run is read, its error included.
 */

import { Effect } from 'effect'
import { boundStoredTriggerBody } from '@/domain/models/app/automations/stored-trigger-body-service'
import {
  dropsRunHistory,
  hasRunEnded,
} from '@/domain/models/app/automations/trigger/trigger-history-service'
import { judgeOf, runMaskOf, type RecordedRun } from '../run-password-view'
import {
  maskPasswords,
  passwordsOfRun,
  type HeldPasswords,
  type KeptStep,
} from './account-passwords'
import { confidentialEnd } from './confidential-run-storage'
import { storedNestedOf } from './nested-step-record'
import { withNamesakes, wordAtEnd } from './run-word'
import { maskShown } from './unsaid-run'
import type { FinaliseRunInput } from './run-persistence'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { RunHistoryJudge, RunJudge } from '@/application/ports/services/run-history-judge'
import type { RunWord } from '@/domain/models/app/automations/run-withheld-values-service'

/**
 * Whether this finalisation ends a run of a `history: 'minimal'` trigger: its
 * trigger data and steps are then not kept (a paused run keeps both, since its
 * resume reads them).
 */
export const minimalEnd = (input: FinaliseRunInput): boolean =>
  dropsRunHistory(input.source?.trigger, input.engineStatus)

/** The passwords the run carried, known as it ends or pauses (`account-passwords.ts`). */
export const passwordsOf = (input: FinaliseRunInput): HeldPasswords | undefined => {
  if (input.source === undefined) return undefined
  const { app, name, writeOnly } = input.source
  const { triggerData, outputs = {} } = input
  const run = { automationName: name, triggerData, outputs, ledger: writeOnly }
  return withNamesakes(app, name, {
    holding: writeOnly,
    triggerData,
    held: passwordsOfRun(app, run),
  })
}

/** `value` as an ending or pausing run stores it: the passwords it carried masked. */
export const withoutPasswords = <T>(input: FinaliseRunInput, value: T): T => {
  const held = passwordsOf(input)
  return held === undefined ? value : maskPasswords(value, held)
}

/** What the run says of its passwords. One closed without its steps' answers was cut short. */
export const wordBy = (input: FinaliseRunInput): RunWord =>
  input.source === undefined
    ? {}
    : wordAtEnd(input.source.app, input.source.name, {
        holding: input.source.writeOnly,
        status: input.engineStatus,
        steps: [...(input.segment?.completed ?? []), ...input.steps],
        whole: input.outputs !== undefined,
      })

/** Every step the run holds an answer of, those before a pause included, then those it just ran. */
export const stepsHeldBy = (input: FinaliseRunInput): readonly KeptStep[] => [
  ...Object.entries(input.outputs ?? {}).map(([name, output]) => ({ name, output })),
  ...input.steps.map((step) => ({
    name: step.name,
    input: step.props,
    output: step.output,
    error: step.error,
    logs: step.logs,
    nested: storedNestedOf(step),
  })),
]

/** The ending run as its row is judged, `triggerData` being what it is judged by. */
const rowOf = (input: FinaliseRunInput, triggerData: unknown): RecordedRun => ({
  automationName: input.source?.name ?? '',
  triggerData,
  ...wordBy(input),
  startedAt: input.startedAt,
  sentPasswords: [...(passwordsOf(input) ?? [])],
  error: input.engineError ?? null,
  relay: input.source?.relay,
  status: input.engineStatus,
})

/** What the ending or pausing run hides, but in its error, as its page reads from now on. */
export const maskOfEndingRun = (judge: RunJudge, input: FinaliseRunInput) => {
  const kept = minimalEnd(input) || confidentialEnd(input) ? null : input.triggerData
  return runMaskOf(judge, rowOf(input, boundStoredTriggerBody(kept)), stepsHeldBy(input))
}

/**
 * `input`, once ended, with what its readers are not shown hidden in its error as it is
 * stored: its row may hold less than the run did to find it by.
 */
export const withEndHidden = (
  input: FinaliseRunInput
): Effect.Effect<FinaliseRunInput, never, AutomationRunRepository | RunHistoryJudge> => {
  const { source, engineError } = input
  if (source === undefined || engineError === undefined || !hasRunEnded(input.engineStatus)) {
    return Effect.succeed(input)
  }
  return Effect.gen(function* () {
    const row = rowOf(input, boundStoredTriggerBody(input.triggerData))
    const mask = yield* runMaskOf(yield* judgeOf(source.app), row, stepsHeldBy(input))
    return { ...input, engineError: maskShown(engineError, mask) }
  }).pipe(Effect.withSpan('automations.with-end-hidden'))
}
