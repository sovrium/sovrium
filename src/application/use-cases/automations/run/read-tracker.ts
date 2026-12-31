/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one step read as it ran, recorded at the places the engine dispatches
 * on the step's behalf: every native action a script calls through
 * `context.actions` (and every template it invokes), classified by the shared
 * step-read classifier, and the run a synchronous call starts.
 *
 * The hook sits at the sandbox's one dispatch point, not in user code, so a
 * script cannot read anything the record does not hold.
 */

import { MutableRef } from 'effect'
import { classifyStepRead, type StepRead } from '@/domain/models/app/automations/step-read-service'
import { redactSecretsForRunHistory } from '../redact-secrets'
import { readActionIdentity } from './action-identity'
import { heldReadsOf, readsSoFar } from './run-refs-hand-over'
import type { ActionOutcome } from '../action-handlers'
import type { AutomationInvoker, RunAccumulator, StepContext } from './types'
import type { App } from '@/domain/models/app'
import type { RunReads } from '@/domain/models/app/automations/run-record-refs-service'

/** The reads of one step, recorded as they happen. */
export interface ReadTracker {
  /** Record what one dispatched action read, given its output when it ran. */
  readonly dispatched: (
    app: App,
    action: Readonly<Record<string, unknown>>,
    output: unknown
  ) => void
  /** Record the run a synchronous call started. */
  readonly calledRun: (automation: string, runId: string) => void
  /** Everything recorded so far, in call order. */
  readonly reads: () => readonly StepRead[]
}

/** Most reads kept per step — a runaway loop of calls must not bloat run history. */
const MAX_READS = 1000

/** A fresh tracker for one step. */
export const createReadTracker = (): ReadTracker => {
  // A cell is the point: user code calls actions as a side effect from inside
  // the sandbox, synchronously, and the only way to observe those calls
  // afterwards is to record them somewhere the step can read back
  // (`code-log-collector.ts`). Each record replaces the list, never edits it.
  const buffer = MutableRef.make<readonly StepRead[]>([])
  // Past the cap the step is not judged: it reads what no reach judges.
  const append = (read: StepRead) =>
    MutableRef.update(buffer, (reads) => {
      if (reads.length > MAX_READS) return reads
      const next: StepRead =
        reads.length >= MAX_READS ? { kind: 'unknown', reason: 'called too many actions' } : read
      return [...reads, next]
    })
  return {
    dispatched: (app, action, output) => append(classifyStepRead(app, action, output)),
    calledRun: (automation, runId) => append({ kind: 'calledRun', automation, runId }),
    reads: () => MutableRef.get(buffer),
  }
}

/**
 * The reads a step recorded as it ran, set on its outcome: what a script's
 * calls read — nothing at all when it called nothing, which is itself a
 * verdict — and the run a synchronous call started, beside any its handler
 * reported (an agent's tool calls, none included). Left unset when nothing was
 * recorded for any other step, whose read is then classified from its
 * declaration.
 */
export const withRecordedReads = (
  outcome: ActionOutcome,
  rawAction: Readonly<Record<string, unknown>>,
  tracker: ReadTracker
): ActionOutcome => {
  const reads = [...tracker.reads(), ...(outcome.reads ?? [])]
  const isScript = String(rawAction['type'] ?? '') === 'code'
  // A handler that reported its reads — an agent whose model called no tool —
  // said what it read, even nothing.
  const recorded = isScript || outcome.reads !== undefined || reads.length > 0
  return recorded ? { ...outcome, reads } : outcome
}

/**
 * The `automation:call` invoker of one step, recording the run a synchronous
 * call starts — its output is what that run returned, so it is judged by what
 * that run read. A fire-and-forget call returns nothing.
 */
export const trackedInvoker =
  (
    invoke: AutomationInvoker,
    tracker: ReadTracker,
    soFar?: () => Promise<RunReads>
  ): AutomationInvoker =>
  async (input) => {
    // What the caller had read when it called, in either mode, resolved before
    // the call starts: the called run holds it.
    const fedReads = soFar === undefined ? undefined : await soFar()
    return invoke({
      ...input,
      ...(fedReads === undefined ? {} : { fedReads }),
      onRun: (runId) => {
        if (input.mode === 'sync') tracker.calledRun(input.name, runId)
      },
    })
  }

/**
 * What a step recorded reading, kept as read — a record's fields included, as
 * a record step's output keeps them — since it is judged at read time, but
 * redacted of env values and connection secrets like every other runtime
 * channel of a step.
 */
export const redactedReads = (
  reads: readonly StepRead[] | undefined,
  ctx: Pick<StepContext, 'app' | 'variableEnv'>
): { readonly reads?: readonly StepRead[] } => {
  if (reads === undefined) return {}
  const redacted = redactSecretsForRunHistory(
    reads,
    ctx.app.env,
    ctx.variableEnv,
    ctx.app.connections
  )
  return { reads: redacted as readonly StepRead[] }
}

/**
 * What everything one step dispatches shares: its read tracker, and one call
 * invoker, so a call a loop, a path or a script makes is held to the same
 * guards; and what the run had read so far, handed with a value to a run a
 * call or a request to the app's own webhook starts.
 */
export const stepScope = (
  acc: RunAccumulator,
  rawAction: Readonly<Record<string, unknown>>,
  ctx: StepContext,
  buildAutomationInvoker: (ctx: StepContext, stepIndex: number) => AutomationInvoker
) => {
  const tracker = createReadTracker()
  // Resolved to refs against the rows that hold them, before the run fed can outlast them.
  const soFar = () =>
    ctx.runProgram(
      heldReadsOf(ctx.app, ctx.automation.runId, readsSoFar(ctx, acc.steps, tracker.reads()))
    )
  const invoker = buildAutomationInvoker(ctx, acc.steps.length)
  return {
    tracker,
    invokeAutomation: trackedInvoker(invoker, tracker, soFar),
    stepName: readActionIdentity(rawAction).name,
    readsSoFar: soFar,
  }
}
