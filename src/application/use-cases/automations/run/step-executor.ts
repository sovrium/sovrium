/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Single-step dispatch for the automation run loop.
 *
 * Extracted from `run-automation.ts` (P1.2 decomposition). Owns: per-step
 * prop resolution, the action-template / native-action sandbox invokers,
 * the per-action retry + timeout machinery, and the pure folds that merge
 * an action's outcome into the run accumulator.
 *
 * The `automation:call` invoker is supplied by the orchestrator as a
 * parameter (`buildAutomationInvoker`) so this module need not import
 * `run-automation.ts` — that would form an import cycle.
 */

import { Clock, Duration, Effect } from 'effect'
import { logWarning } from '@/infrastructure/logging/logger'
import {
  actionKey,
  missingActionHandler,
  type ActionHandler,
  type ActionOutcome,
} from '../action-handlers'
import { buildStepsResultView, resolveOwnProp } from '../action-handlers/run-context-resolution'
import { authoredReferenceRoots, fillAuthoredReferences } from '../authored-references'
import { answersNoCaller, readActionIdentity } from './action-identity'
import {
  buildNativeActionInvoker,
  buildNestedStepInvoker,
  buildTemplateInvoker,
} from './action-invokers'
import { keepStepChainWrites } from './chain-writes-record'
import { messageDestinationRefusal } from './message-destination-gate'
import { referenceAuthoredProps } from './prop-substitution'
import { stepScope, withRecordedReads } from './read-tracker'
import { recordedViewOf } from './recorded-view'
import { keepHandlerFilledProps, renderActionProps } from './render-action-props'
import { admitStep, settleStep } from './step-budget'
import { stoppedOnCancel } from './step-cancellation'
import { withStepMetadata } from './step-metadata'
import { foldOutcome } from './step-outcome'
import { readerMaskOf, readerMaskValuesOf } from './step-record'
import { dispatchWithRetry, retryPolicyOf } from './step-retry'
import {
  type AutomationInvoker,
  type ExecutedStep,
  type RunAccumulator,
  type StepContext,
  type StepRequirements,
} from './types'
import type { ActionRunContext } from '../action-handlers/shared'

type StepProps = Record<string, unknown>

/**
 * Fill in one action's props for dispatch, ONCE.
 *
 * Non-code actions get prior step outputs exposed three ways in their
 * props: under `{{steps.X.Y}}` (e.g. `automation:return`'s `data`
 * referencing `{{steps.charge.transactionId}}`), at the top level as
 * `{{X.Y}}`, and under a `.result` alias as `{{X.result.Y}}` /
 * `{{steps.X.result.Y}}`. The `.result` alias is the canonical chaining
 * path the file-action specs use (`{{generateReport.result.key}}`) and
 * mirrors the `automation:call` output which natively nests under
 * `result`. The code sandbox already exposes `context.steps.X` via its
 * own internal context, so it skips this (and re-resolves `inputData` itself).
 *
 * The AUTHORED props are filled in once. `$env.X` becomes a value the
 * template pass inserts without parsing it, so neither an env value nor
 * text a template pulls in from a caller is ever read as a template or for
 * `$env.` (see referenceAuthoredProps). A code action's source is never a
 * template: its env references are filled in as text. Final props (an
 * invoked template, filled in once before the run) are taken as given, here
 * and by the handler.
 */
const fillStepProps = (
  acc: RunAccumulator,
  rawAction: Readonly<Record<string, unknown>>,
  ctx: StepContext
): {
  readonly authored: unknown
  readonly resolvedProps: StepProps
  /** The props as the run records them: rendered from listed values already `***`. */
  readonly recordedProps?: StepProps
  readonly final: boolean
  readonly refusal?: string
} => {
  const props = rawAction['props'] ?? {}
  if (ctx.propsFinal === true)
    return { authored: props, resolvedProps: props as StepProps, final: true }
  const { type, operator } = readActionIdentity(rawAction)
  const authored = keepHandlerFilledProps(
    referenceAuthoredProps(props, ctx),
    props,
    type,
    operator ?? ''
  )
  if (type === 'code') {
    const filled = fillAuthoredReferences(props, { envLookup: ctx.envLookup })
    return { authored, resolvedProps: filled as StepProps, final: false }
  }
  const stepsView = buildStepsResultView(withStepMetadata(acc.actions, acc.stepMetadata))
  const context = {
    ...ctx.templateContext,
    ...stepsView,
    steps: stepsView,
    // The env values an authored `$env.X` inserts, read under `$env`.
    ...authoredReferenceRoots({ envLookup: ctx.envLookup }),
  }
  const renderWith = (from: Readonly<Record<string, unknown>>) =>
    renderActionProps({
      type,
      operator: operator ?? '',
      authored,
      context: from,
      templates: ctx.templates,
    })
  const rendered = renderWith(context)
  // What the step's record keeps: the same props, rendered from listed values
  // already `***` (`recorded-view.ts`). The step itself runs with `rendered`.
  const recorded = recordedViewOf(acc, ctx)(context, {})
  return {
    authored,
    resolvedProps: rendered.props,
    ...(recorded === undefined ? {} : { recordedProps: renderWith(recorded).props }),
    final: false,
    ...(rendered.refusal === undefined ? {} : { refusal: rendered.refusal }),
  }
}

/**
 * A step run from a named action template carries the template's variables as
 * `$vars`: as the calling automation wrote them (a `$ref`, filled in here,
 * against the run, once), or as an MCP client's arguments already filled them
 * (final props, taken as given). An inline template inside the step kept its
 * `$name` references (`{{$vars.name}}`) and reads them from here.
 */
const withExpandedTemplateVars = <C extends ActionRunContext>(
  rawAction: Readonly<Record<string, unknown>>,
  runContext: C
): C => {
  const vars = rawAction['$vars']
  if (vars === null || typeof vars !== 'object' || Array.isArray(vars)) return runContext
  const filled = resolveOwnProp(runContext, vars) as Readonly<Record<string, unknown>>
  return { ...runContext, templateVars: filled }
}

/**
 * A hand-started write the database refused for a value another record holds
 * is logged here, before its starter is shown the refusal any refused write
 * gets (`step-record.ts`); its own failure stays in the run history.
 */
const logTakenValueRefusal = (
  outcome: ActionOutcome,
  input: Parameters<typeof dispatchWithRetry>[0]
): Effect.Effect<void> =>
  outcome.refusedWrite?.unique === true && input.automation.startedByHand === true
    ? Effect.sync(() =>
        logWarning('[automations] a hand-started write was refused for a taken value', {
          automation: input.automation.name,
          step: String(input.action['name'] ?? ''),
        })
      )
    : Effect.void

/**
 * Dispatch one action with its retry policy, timed on the monotonic clock from
 * dispatch to settle: every retry attempt and every wait between attempts is
 * part of what the step cost the run (`steps.<name>.durationMs`).
 */
const timedDispatch = (input: Parameters<typeof dispatchWithRetry>[0]) =>
  Effect.timed(dispatchWithRetry(input)).pipe(
    Effect.map(([elapsed, outcome]) => ({
      outcome,
      durationMs: Math.round(Duration.toMillis(elapsed)),
    })),
    Effect.tap(({ outcome }) => logTakenValueRefusal(outcome, input))
  )

/**
 * Execute one action: resolve `$env.VAR` references in its authored props
 * (then its `{{...}}` templates), dispatch
 * to the registered handler, retry per policy, and fold the outcome into
 * the accumulator.
 *
 * `buildAutomationInvoker` is supplied by the orchestrator so the
 * `automation:call` runtime callback can be threaded into the per-step run
 * context without this module importing `run-automation.ts`.
 */
export const executeStep = (
  acc: RunAccumulator,
  rawAction: Readonly<Record<string, unknown>>,
  ctx: StepContext,
  buildAutomationInvoker: (ctx: StepContext, stepIndex: number) => AutomationInvoker
): Effect.Effect<RunAccumulator, never, StepRequirements> =>
  Effect.gen(function* () {
    const startedAtMs = yield* Clock.currentTimeMillis
    const next = yield* dispatchStep(acc, rawAction, ctx, buildAutomationInvoker)
    const completedAtMs = yield* Clock.currentTimeMillis
    return withStepWindow(next, acc.steps.length, startedAtMs, completedAtMs)
  }).pipe(Effect.withSpan('automations.execute-step'))

/**
 * Stamp the steps this dispatch recorded — those past `from` — with when it
 * started and settled. A skipped step never ran and stays unstamped.
 */
const withStepWindow = (
  acc: RunAccumulator,
  from: number,
  startedAtMs: number,
  completedAtMs: number
): RunAccumulator => ({
  ...acc,
  steps: acc.steps.map((step, index) =>
    index < from || step.status === 'skipped'
      ? step
      : {
          ...step,
          startedAt: new Date(startedAtMs).toISOString(),
          completedAt: new Date(completedAtMs).toISOString(),
        }
  ),
})

/**
 * What a step's action reads of its run: the `$env` values, the process
 * environment, the template engine, the call depth a request to the app's own
 * origin starts its run one level below, and how a value it stores for readers
 * is masked (`readerMaskOf`).
 */
const runEnvironmentOf = (ctx: StepContext, acc: RunAccumulator) => ({
  envLookup: ctx.envLookup,
  env: ctx.processEnv,
  templates: ctx.templates,
  callDepth: ctx.callDepth,
  recordEventDepth: ctx.recordEventDepth,
  maskForReaders: readerMaskOf(acc, ctx),
  readerMaskValues: () => readerMaskValuesOf(acc, ctx),
  recordedView: recordedViewOf(acc, ctx),
  ...(ctx.writeJournal === undefined ? {} : { writeJournal: ctx.writeJournal }),
})

/** The index of the action about to run: its cursor position, else the steps recorded so far. */
const stepIndexOf = (ctx: StepContext, acc: RunAccumulator): number =>
  (ctx.resume?.base ?? 0) + (ctx.stepPosition ?? acc.steps.length)

/**
 * A step that does not run: a `webhook/response` step of a run no webhook
 * caller waits on is passed over; past the run's step ceiling the step is
 * recorded failed with why, and the run fails. `undefined` when the step may
 * run, and it is then counted against the ceiling.
 */
const passedOverOrRefused = (
  acc: RunAccumulator,
  rawAction: Readonly<Record<string, unknown>>,
  ctx: StepContext
): Effect.Effect<RunAccumulator | undefined> =>
  answersNoCaller(rawAction, ctx.triggerType)
    ? Effect.succeed(appendSkippedStep(acc, rawAction))
    : Effect.map(admitStep(ctx.stepBudget, readActionIdentity(rawAction).name), (outcome) =>
        outcome === undefined
          ? undefined
          : foldOutcome({ acc, rawAction, resolvedProps: {}, outcome, ctx, durationMs: 0 })
      )

/**
 * The step's handler, its outcome failing on the run's step ceiling when the
 * ceiling was reached while it ran (a refusal it caught still fails the step),
 * or on the output bound when it returned more than one step may keep.
 */
const ceilingSettledHandler =
  (ctx: StepContext, type: string, operator: string | undefined): ActionHandler =>
  (action, app, automation, runContext) =>
    Effect.flatMap(
      stoppedOnCancel(
        ctx.automation.runId,
        (ctx.handlers.get(actionKey(type, operator)) ?? missingActionHandler)(
          action,
          app,
          automation,
          runContext
        )
      ),
      (outcome) =>
        Effect.tap(settleStep(ctx.stepBudget, readActionIdentity(action).name, outcome), (done) =>
          // On a mail-started run, what the step wrote joins the chain's set before the next step.
          done.status === 'success'
            ? keepStepChainWrites(ctx.automation, action, done.output)
            : Effect.void
        )
    )

/** Run one action and fold its outcome, untimed: {@link executeStep} brackets it. */
const dispatchStep = (
  acc: RunAccumulator,
  rawAction: Readonly<Record<string, unknown>>,
  ctx: StepContext,
  buildAutomationInvoker: (ctx: StepContext, stepIndex: number) => AutomationInvoker
): Effect.Effect<RunAccumulator, never, StepRequirements> =>
  Effect.gen(function* () {
    const passed = yield* passedOverOrRefused(acc, rawAction, ctx)
    if (passed !== undefined) return passed
    const { authored, final, refusal, ...props } = fillStepProps(acc, rawAction, ctx)
    const fold = (outcome: ActionOutcome, durationMs: number) =>
      foldOutcome({ acc, rawAction, ...props, outcome, ctx, durationMs })
    const scope = stepScope(acc, rawAction, ctx, buildAutomationInvoker)
    const { tracker } = scope
    // An unregistered key FAILS the step rather than silently succeeding. Every
    // action AppSchema can declare has a handler — asserted by
    // `registry-schema-coverage.test.ts` — so no config an author can write
    // reaches the fallback. `ref` arrives here only from a cycle of templates:
    // `expandRefActions` rewrites every other one to its target before the run
    // loop starts, and leaves the repeated reference, which fails here.
    const { type, operator } = readActionIdentity(rawAction)
    const builtContext = {
      // Every earlier step's output, with how long it took and how it ended beneath it.
      previousSteps: withStepMetadata(acc.actions, acc.stepMetadata),
      triggerData: ctx.triggerData,
      rawAction,
      authoredProps: authored as Readonly<Record<string, unknown>>,
      ...(props.recordedProps === undefined ? {} : { recordedProps: props.recordedProps }),
      ...(final ? { propsFinal: true as const } : {}),
      ...runEnvironmentOf(ctx, acc),
      readsSoFar: scope.readsSoFar,
      // The 0-indexed position of the action about to run (after a resumed segment's first
      // index), once a jump back made it differ from the steps recorded. The approval records it.
      stepIndex: stepIndexOf(ctx, acc),
      // A resumed segment's first action is the loop or path it re-enters.
      ...(acc.steps.length === 0 && ctx.resume?.container !== undefined
        ? { resume: ctx.resume.container }
        : {}),
      invokeTemplate: buildTemplateInvoker(ctx, acc, new Set(), scope),
      invokeNativeAction: buildNativeActionInvoker(ctx, acc, new Set(), scope),
      runNestedStep: buildNestedStepInvoker(ctx, acc, new Set(), scope),
      invokeAutomation: scope.invokeAutomation,
      recordEvents: ctx.recordEvents,
    }
    const runContext = withExpandedTemplateVars(rawAction, builtContext)
    // A prop run data could not be placed in safely, or a destination the
    // received mail wrote: the step fails before anything is sent.
    const stopped = refusal ?? messageDestinationRefusal(ctx, rawAction, authored)
    if (stopped !== undefined) return fold({ status: 'failure', error: stopped }, 0)
    const { outcome, durationMs } = yield* timedDispatch({
      handler: ceilingSettledHandler(ctx, type, operator),
      action: { ...rawAction, props: props.resolvedProps },
      app: ctx.app,
      automation: ctx.automation,
      runContext,
      ...retryPolicyOf(rawAction, ctx),
    })
    return fold(withRecordedReads(outcome, rawAction, tracker), durationMs)
  })

/**
 * Build a `'skipped'` step record for an action that was never executed
 * because a previous step propagated a failure. Records the action's
 * identifying metadata (name/type/operator) but omits `props`/`output`/`error`
 * — the action never ran, so there is nothing to surface. Used by the
 * post-failure short-circuit in the run loop so callers can see every
 * action's terminal state, not just those that executed.
 *
 * "when action N fails actions before N show
 * completed and actions after N show skipped".
 */
const buildSkippedStep = (rawAction: Readonly<Record<string, unknown>>): ExecutedStep => ({
  ...readActionIdentity(rawAction),
  status: 'skipped',
})

/**
 * Append a `'skipped'` step record without executing the action. The run
 * accumulator's runStatus / actions map / lastOutput remain unchanged —
 * skipped steps contribute nothing to the run's data flow, they're recorded
 * purely for observability.
 */
export const appendSkippedStep = (
  acc: RunAccumulator,
  rawAction: Readonly<Record<string, unknown>>
): RunAccumulator => ({
  ...acc,
  steps: [...acc.steps, buildSkippedStep(rawAction)],
})
