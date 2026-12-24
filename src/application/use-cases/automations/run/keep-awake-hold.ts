/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run's side of a `computer/keepAwake` hold ([internal ref] D3a): the hold is
 * the run's for the stretches it works, never while it waits.
 *
 *   - before a step that waits (every `delay` step), the hold is released
 *     (`waiting`) before the wait begins;
 *   - before any other step, a marked run that holds nothing takes its hold
 *     again (`resumed`), so the obvious config — keep awake, wait for an
 *     approval, then the long export — runs the export held;
 *   - at the end of a segment the hold is released: for good when the run
 *     ended, whatever its outcome; until it resumes when it parked or paused;
 *   - what happened to the hold meanwhile (the operator's cap reached) is
 *     written on the step that was running, so the run's record says so.
 *
 * A run resumed in a later segment is recognised by the output its
 * `keepAwake` step left (`heldUntil`), so an engine restarted while the run
 * waited still takes the hold again on resume.
 */

import { Effect } from 'effect'
import { ComputerHost, type ComputerRun } from '@/application/ports/services/computer-host'
import { flattenActions } from '@/domain/models/app/automations/step-read-service'
import type { StepLogEntry } from '../action-handlers/shared'
import type { RunAccumulator, StepContext } from './types'

type RawAction = Readonly<Record<string, unknown>>

/** The run a hold is kept for: the handler keys a run with no id by its automation's name. */
export const holdRunOf = (ctx: StepContext): ComputerRun => ({
  runId: ctx.automation.runId ?? ctx.automation.name,
  automation: ctx.automation.name,
})

/** A step that makes the run wait rather than work. */
const isWaitingStep = (action: RawAction): boolean => action['type'] === 'delay'

const isKeepAwakeStep = (action: RawAction): boolean =>
  action['type'] === 'computer' && action['operator'] === 'keepAwake'

/** What the run loop knows of a segment's keep-awake hold, once, before its first step. */
export interface KeepAwakeScope {
  /** The run holds a `keepAwake` step at any depth: without one, the run never reaches the host. */
  readonly holdsMachine: boolean
  /** An earlier segment took a hold: its `keepAwake` step left an output the run resumes with. */
  readonly heldEarlier: boolean
}

/** The keep-awake scope of a segment running `rawActions`, resumed with `seedOutputs`. */
export const keepAwakeScopeOf = (
  rawActions: readonly RawAction[],
  seedOutputs: Readonly<Record<string, Record<string, unknown>>> | undefined
): KeepAwakeScope => {
  const steps = flattenActions(rawActions).filter(isKeepAwakeStep)
  return {
    holdsMachine: steps.length > 0,
    heldEarlier:
      seedOutputs !== undefined &&
      steps.some(
        (action) => typeof seedOutputs[String(action['name'] ?? '')]?.['heldUntil'] === 'string'
      ),
  }
}

/** Release the hold before a wait, or take it again before work. */
export const holdBeforeStep = (
  ctx: StepContext,
  action: RawAction,
  scope: KeepAwakeScope
): Effect.Effect<void, never, ComputerHost> =>
  !scope.holdsMachine
    ? Effect.void
    : Effect.flatMap(ComputerHost, (host) =>
        isWaitingStep(action)
          ? host.keepAwake.waiting(holdRunOf(ctx).runId)
          : host.keepAwake.working(holdRunOf(ctx), scope.heldEarlier)
      ).pipe(Effect.withSpan('automations.keep-awake-before-step'))

/** `acc` with `notes` written as warnings on its last step; unchanged when there are none. */
const withNotes = (acc: RunAccumulator, notes: readonly string[]): RunAccumulator => {
  const last = acc.steps.at(-1)
  if (notes.length === 0 || last === undefined) return acc
  const entries: readonly StepLogEntry[] = notes.map((message) => ({ level: 'warn', message }))
  return {
    ...acc,
    steps: [...acc.steps.slice(0, -1), { ...last, logs: [...(last.logs ?? []), ...entries] }],
  }
}

/** Write what happened to the run's hold while its last step ran on that step's record. */
export const holdNotesAfterStep = (
  ctx: StepContext,
  acc: RunAccumulator,
  scope: KeepAwakeScope
): Effect.Effect<RunAccumulator, never, ComputerHost> =>
  !scope.holdsMachine
    ? Effect.succeed(acc)
    : Effect.flatMap(ComputerHost, (host) =>
        Effect.map(host.keepAwake.notes(holdRunOf(ctx).runId), (notes) => withNotes(acc, notes))
      ).pipe(Effect.withSpan('automations.keep-awake-notes'))

const SUSPENDED: ReadonlySet<RunAccumulator['runStatus']> = new Set([
  'waiting-approval',
  'waiting-delay',
])

/**
 * At the end of a segment: release the hold until the run resumes when it
 * parked or paused, for good otherwise; and write any last note on its last step.
 */
export const holdAfterSegment = (
  ctx: StepContext,
  acc: RunAccumulator,
  scope: KeepAwakeScope
): Effect.Effect<RunAccumulator, never, ComputerHost> =>
  Effect.gen(function* () {
    if (!scope.holdsMachine) return acc
    const host = yield* ComputerHost
    const { runId } = holdRunOf(ctx)
    // The notes first: a run that ended is forgotten with them.
    const noted = yield* holdNotesAfterStep(ctx, acc, scope)
    yield* SUSPENDED.has(acc.runStatus)
      ? host.keepAwake.waiting(runId)
      : host.keepAwake.ended(runId)
    return noted
  }).pipe(Effect.withSpan('automations.keep-awake-after-segment'))

/** A segment interrupted (a cancel, the engine stopping) or dead of a defect: its hold goes too. */
export const holdOnInterrupt = (
  ctx: StepContext,
  scope: KeepAwakeScope
): Effect.Effect<void, never, ComputerHost> =>
  !scope.holdsMachine
    ? Effect.void
    : Effect.flatMap(ComputerHost, (host) => host.keepAwake.ended(holdRunOf(ctx).runId)).pipe(
        Effect.withSpan('automations.keep-awake-on-interrupt')
      )
