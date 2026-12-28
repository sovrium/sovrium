/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Code-sandbox action invokers for the automation run loop.
 *
 * Extracted from `run-automation.ts` (P1.2 decomposition). These build the
 * `context.actions.ref(...)` (template) and `context.actions.<type>.<op>(...)`
 * (native) proxy methods threaded into the code action's sandbox runtime
 * context. They are mutually recursive (a dispatched action's own sandbox
 * gets fresh invokers) and share one cycle-detection `invocationStack`.
 */

import { Duration, Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { announceRecordWrites } from '@/application/use-cases/tables/record-change-announcement'
import { actionKey, missingActionHandler } from '../action-handlers'
import { failedCallError } from '../action-handlers/call-rejection'
import { tallyStepFileInputs } from '../action-handlers/step-file-inputs'
import { dispatchRefusal } from '../disabled-action-kinds'
import { fillNamedAction } from '../named-action'
import { answersNoCaller, readActionIdentity } from './action-identity'
import { nestedStepRefusal } from './nested-step-refusal'
import { findTemplate } from './prop-substitution'
import { recordedViewOf } from './recorded-view'
import { selfFilledPropsFor } from './render-action-props'
import { withinStepBudget } from './step-budget'
import { unlessStoppedBeforeStep } from './step-cancellation'
import { withStepMetadata } from './step-metadata'
import { settledRecordOf, readerMaskOf, readerMaskValuesOf } from './step-record'
import { unkeptRefusal } from './unkept-values'
import type { ActionHandler, ActionRunContext, NestedStepInvoker } from '../action-handlers/shared'
import type { ReadTracker } from './read-tracker'
import type { AutomationInvoker, RunAccumulator, StepContext } from './types'

/**
 * Shared "dispatch one action via the handler registry, return its outcome.output as a
 * Promise" helper. Used by BOTH the template invoker (`context.actions.ref(...)`) AND the
 * native-action invoker (`context.actions.<type>.<op>(...)`). Threads the same
 * `invocationStack` through both invokers in the sub-runContext so cross-cutting cycle
 * detection works regardless of whether each level is template- or native-flavoured.
 */
interface DispatchActionInput {
  readonly action: Readonly<Record<string, unknown>>
  readonly resolvedProps: Readonly<Record<string, unknown>>
  /** The props as authored, for a handler that renders its own; for final props, the props. */
  readonly authoredProps: Readonly<Record<string, unknown>>
  /** A named template's variables, read by its `{{$vars.name}}` references. */
  readonly templateVars?: Readonly<Record<string, unknown>>
  /** The props are values a step handed over: never rendered again. */
  readonly propsFinal: boolean
  readonly ctx: StepContext
  readonly acc: RunAccumulator
  readonly invocationStack: ReadonlySet<string>
  readonly failureLabel: string
  readonly scope: DispatchScope
}

/**
 * What every dispatch made on one step's behalf shares with that step: where
 * it records what it read, and the step's `automation:call` invoker — so a
 * call a loop, a path or a script makes runs under the same depth limit and
 * cycle guard, and is recorded against the same step, as the step's own.
 */
export interface DispatchScope {
  readonly tracker: ReadTracker
  readonly invokeAutomation: AutomationInvoker
  /** The step's own name: what a request refused on its behalf is logged against. */
  readonly stepName?: string
  /** What the earlier actions of its path or loop item answered: masked like the run's outputs. */
  readonly priorOutputs?: RunAccumulator['actions']
  readonly readsSoFar: NonNullable<ActionRunContext['readsSoFar']> // handed to a run it starts
  /** Code built the action, so every action nested in it, at any depth: none is the configuration's. */
  readonly builtByCode?: boolean
  /** Code asked for the action, built or named, so for every action nested in it (`nested-step-refusal.ts`). */
  readonly calledFromCode?: true
}

/**
 * What every action dispatched on a step's behalf (by a script, a path or a
 * loop) runs with besides its own props: the env, the invokers — sharing the
 * step's cycle-detection stack and read tracker — and the record-event
 * channel, so a record it writes starts the record automations of its table
 * under the run's depth limit, exactly as a top-level step's write does.
 */
const dispatchedContext = (
  ctx: StepContext,
  acc: RunAccumulator,
  invocationStack: ReadonlySet<string>,
  scope: DispatchScope
): Pick<
  ActionRunContext,
  | 'envLookup'
  | 'env'
  | 'templates'
  | 'invokeTemplate'
  | 'invokeNativeAction'
  | 'runNestedStep'
  | 'invokeAutomation'
  | 'recordEvents'
  | 'writeJournal'
  | 'callingStep'
  | 'callDepth'
  | 'recordEventDepth'
  | 'maskForReaders'
  | 'readerMaskValues'
  | 'readsSoFar'
  | 'recordedView'
  | 'holdsUnkept'
> => ({
  ...(scope.stepName === undefined ? {} : { callingStep: scope.stepName }),
  callDepth: ctx.callDepth,
  recordEventDepth: ctx.recordEventDepth,
  envLookup: ctx.envLookup,
  env: ctx.processEnv,
  templates: ctx.templates,
  invokeTemplate: buildTemplateInvoker(ctx, acc, invocationStack, scope),
  invokeNativeAction: buildNativeActionInvoker(ctx, acc, invocationStack, scope),
  runNestedStep: buildNestedStepInvoker(ctx, acc, invocationStack, scope),
  invokeAutomation: scope.invokeAutomation,
  recordEvents: ctx.recordEvents,
  ...(ctx.writeJournal === undefined ? {} : { writeJournal: ctx.writeJournal }),
  maskForReaders: readerMaskOf(acc, ctx, scope.priorOutputs),
  readerMaskValues: () => readerMaskValuesOf(acc, ctx, scope.priorOutputs),
  readsSoFar: scope.readsSoFar,
  recordedView: recordedViewOf(acc, ctx, scope.priorOutputs),
  holdsUnkept: ctx.holdsUnkept,
})

/** `program` with the run's environment, its secret store values included, as every step reads it. */
const inRunEnvironment = <A, E, R>(ctx: StepContext, program: Effect.Effect<A, E, R>) =>
  Effect.provideService(program, ProcessEnv, ctx.processEnv)

const dispatchActionAsPromise = (input: DispatchActionInput): Promise<unknown> => {
  const { action, resolvedProps, ctx, acc, invocationStack, failureLabel, scope } = input
  const handlerKey = actionKey(
    String(action['type'] ?? ''),
    action['operator'] as string | undefined
  )
  // `buildNativeActionInvoker` already rejects an unregistered key before it
  // gets here; the template path (`buildTemplateInvoker`) does not, so this
  // fallback is what stops a template referencing a bad type/operator from
  // silently reporting success. Failure here surfaces as a rejected promise
  // (see below), which the calling handler records as its own failure.
  // A kind the operator turned off never runs, however the script reached it.
  const turnedOff = dispatchRefusal(
    ctx.processEnv,
    String(action['type'] ?? ''),
    action['operator'] as string | undefined
  )
  if (turnedOff !== undefined) return Promise.reject(new Error(turnedOff))
  ctx.calledActions?.note(handlerKey) // eslint-disable-line functional/no-expression-statements -- the run's cell of what its scripts called
  const handler = ctx.handlers.get(handlerKey) ?? missingActionHandler
  // Final props are what code wrote; a named action's are the configuration's, wherever it is called.
  const called = { ...scope, builtByCode: input.propsFinal, calledFromCode: true as const }
  const subRunContext = {
    previousSteps: withStepMetadata(acc.actions, acc.stepMetadata),
    triggerData: ctx.triggerData,
    rawAction: action,
    authoredProps: input.authoredProps,
    ...(input.templateVars === undefined ? {} : { templateVars: input.templateVars }),
    ...(input.propsFinal ? { propsFinal: true as const } : {}),
    ...dispatchedContext(ctx, acc, invocationStack, called),
  }
  // Its own announcing scope: this program runs detached from the calling
  // step's fiber, so the rows it writes are announced as one write of its own.
  const program = announceRecordWrites(ctx.app)(
    tallyStepFileInputs(
      withinStepBudget(
        ctx.stepBudget,
        String(action['name'] ?? ''),
        handler({ ...action, props: resolvedProps }, ctx.app, ctx.automation, subRunContext)
      )
    )
  )
  return ctx.runProgram(inRunEnvironment(ctx, program)).then((outcome) => {
    // What it read is recorded whatever the outcome: a failed read may still
    // carry what it read in its error.
    scope.tracker.dispatched(ctx.app, { ...action, props: resolvedProps }, outcome.output)
    if (outcome.status === 'failure') {
      // A failed request carries why in fields (`code`, `status`, `headers`)
      // beside its unchanged message, for the script to read on the rejection.
      // eslint-disable-next-line functional/no-throw-statements -- inside .then; throw-as-rejection is the unicorn-preferred form
      throw failedCallError(outcome, failureLabel)
    }
    return outcome.output
  })
}

/**
 * Build a template-invocation dispatcher for the code sandbox's
 * `context.actions.ref('<name>', vars)` proxy method. Looks up the
 * named template in `app.actions[]`, applies caller-supplied `vars`
 * over declared `variables` defaults, dispatches the resulting concrete
 * action through the shared {@link dispatchActionAsPromise} helper,
 * and resolves with the handler's `outcome.output`.
 *
 * The proxy semantics intentionally do NOT reach sibling steps: prior
 * step outputs flow into `code` actions only via the explicit
 * `inputData` template-resolution surface (`{{steps.X.Y}}` → resolved
 * before the sandbox sees it). This keeps the code action a pure
 * function of its declared inputs.
 *
 * Cycle detection: an `invocationStack` tracks templates currently
 * mid-invocation; calling a template already on the stack rejects with
 * a path-listing error so transitive recursion (template A's code
 * calls B which calls A) cannot run away.
 */
export const buildTemplateInvoker = (
  ctx: StepContext,
  acc: RunAccumulator,
  invocationStack: ReadonlySet<string>,
  scope: DispatchScope
): ((name: string, vars?: Readonly<Record<string, unknown>>) => Promise<unknown>) => {
  return (templateName, vars) => {
    if (invocationStack.has(templateName)) {
      const path = [...invocationStack, templateName].join(' → ')
      return Promise.reject(new Error(`action template cycle detected: ${path}`))
    }
    const template = findTemplate(ctx.app, templateName)
    if (template === undefined) {
      return Promise.reject(
        new Error(
          `action template '${templateName}' is not defined in app.actions[]. Declare it at the schema root before calling context.actions.ref('${templateName}', ...).`
        )
      )
    }
    // The template is authored config: its body is rendered ONCE, with the
    // caller's `vars` and the env values inserted as values the template pass
    // never parses (`{{$vars.name}}`, `{{$env.NAME}}`), its program written apart.
    const {
      action,
      authored,
      vars: values,
      context,
      rendered,
    } = fillNamedAction(template, {
      envLookup: ctx.envLookup,
      passed: vars ?? {},
      context: ctx.templateContext,
      templates: ctx.templates,
      kept: selfFilledPropsFor(String(template.action['type'] ?? '')),
    })
    const stopped = unkeptRefusal(ctx, authored, context) ?? rendered.refusal
    if (stopped !== undefined) return Promise.reject(new Error(stopped))
    const newStack = new Set([...invocationStack, templateName])
    return dispatchActionAsPromise({
      action,
      resolvedProps: rendered.props,
      authoredProps: (authored['props'] ?? {}) as Readonly<Record<string, unknown>>,
      templateVars: values,
      propsFinal: false,
      ctx,
      acc,
      invocationStack: newStack,
      failureLabel: `template '${templateName}'`,
      scope,
    })
  }
}

/**
 * Build a native-action dispatcher for the code sandbox's
 * `context.actions.<actionType>.<operator>(props)` proxy. Synthesises
 * a concrete action object on the fly (no template required) and
 * dispatches it with its props as given — never rendered — through the shared
 * {@link dispatchActionAsPromise} helper.
 *
 * Native dispatch never grows the cycle-detection stack on its own —
 * a native call is a single handler invocation that does not recurse
 * into the template registry. The stack is still THREADED through so
 * if a native action's handler is itself a `code` action whose body
 * invokes a template, the outer invocation stack remains visible to
 * the template invoker.
 */
export const buildNativeActionInvoker = (
  ctx: StepContext,
  acc: RunAccumulator,
  invocationStack: ReadonlySet<string>,
  scope: DispatchScope
): ((
  type: string,
  operator: string,
  props?: Readonly<Record<string, unknown>>
) => Promise<unknown>) => {
  return (type, operator, props) => {
    const handlerKey = actionKey(type, operator)
    if (!ctx.handlers.has(handlerKey)) {
      return Promise.reject(
        new Error(
          `native action '${type}.${operator}' is not registered. Declare a template at app.actions[] referencing the desired action, or check the type/operator spelling.`
        )
      )
    }
    const synthetic: Readonly<Record<string, unknown>> = {
      name: `inline:${type}.${operator}`,
      type,
      operator,
      props: props ?? {},
    }
    // The props are values the calling step built (a code action's call, an
    // item a loop filled in, a branch's resolved action): final, so neither
    // this dispatch nor the handler renders them again.
    const finalProps = props ?? {}
    return dispatchActionAsPromise({
      action: synthetic,
      resolvedProps: finalProps,
      authoredProps: finalProps,
      propsFinal: true,
      ctx,
      acc,
      invocationStack,
      failureLabel: `native action '${type}.${operator}'`,
      scope,
    })
  }
}

/** What a nested action's run context carries of how its path or loop filled it in. */
const nestedFillOf = (input: Parameters<NestedStepInvoker>[0]): Partial<ActionRunContext> => ({
  // The props as its record keeps them, rendered from listed values already `***`.
  ...(input.recordedProps === undefined ? {} : { recordedProps: input.recordedProps }),
  // A loop or a path nested in a loop or a path gets its configuration as
  // written and fills in its own body; every other nested action's props are final.
  ...(input.authored === true ? {} : { propsFinal: true as const }),
  // Its `steps` / `credentials` were kept as written: the browser handler fills them when reached.
  ...(input.handlerFills === true ? { handlerFills: true as const } : {}),
  // A named template called from the path or the loop: its inline text reads these.
  ...(input.templateVars === undefined ? {} : { templateVars: input.templateVars }),
  // A loop or a path the run resumes inside re-enters where it parked.
  ...(input.resume === undefined ? {} : { resume: input.resume }),
  // The loops it sits in, which its templates read as `{{loop.*}}` / `{{loops.<name>.*}}`.
  ...(input.loopScopes === undefined ? {} : { loopScopes: input.loopScopes }),
})

/**
 * Build the dispatcher a `path` or a `loop` runs each nested action through
 * (`ActionRunContext.runNestedStep`). Unlike {@link buildNativeActionInvoker},
 * which hands a script only the `output`, it resolves with the WHOLE outcome
 * and the nested step's record: the branch or loop decides what a failure, a
 * `flow/stop` (`returnData`), a stopping filter or a pause does to the rest of
 * its actions and to the run. Each is checked as a top-level step is (a server
 * that stalled past its hold starts none of a run it lost), keeps its own name
 * and runs with the outputs the caller passes as `previousSteps` (the run's, plus
 * what earlier nested actions of the same path or item produced).
 */
export const buildNestedStepInvoker = (
  ctx: StepContext,
  acc: RunAccumulator,
  invocationStack: ReadonlySet<string>,
  scope: DispatchScope
): NestedStepInvoker => {
  return (input) => {
    const { action, props, previousSteps, recordedProps } = input
    // A `webhook/response` with no webhook caller waiting is passed over, as at the top level.
    if (answersNoCaller(action, ctx.triggerType)) {
      const skipped = { ...readActionIdentity(action), status: 'skipped' as const }
      return Promise.resolve({ outcome: { status: 'success' as const }, step: skipped })
    }
    const { type, operator, name } = readActionIdentity(action)
    const found = ctx.handlers.get(actionKey(type, operator)) ?? missingActionHandler
    // Refused, the action fails without running, recorded like any other failed nested step.
    const stopped = nestedStepRefusal(ctx, input, scope)
    const handler: ActionHandler =
      stopped === undefined ? found : () => Effect.succeed({ status: 'failure', ...stopped })
    // `$configuredProps`: the props as the path or loop declares them, before
    // this item filled them in — what a file reference's or an argument's origin is judged by.
    // None in a loop or a path code built, whatever its code wrote there: a direct call has none.
    const configured = scope.builtByCode === true ? undefined : (action['props'] ?? {})
    const rawAction = { ...action, props, $configuredProps: configured }
    const subRunContext: ActionRunContext = {
      previousSteps,
      triggerData: ctx.triggerData,
      rawAction,
      authoredProps: props,
      ...nestedFillOf(input),
      ...dispatchedContext(ctx, acc, invocationStack, { ...scope, priorOutputs: previousSteps }),
    }
    const ran = inRunEnvironment(ctx, handler(rawAction, ctx.app, ctx.automation, subRunContext))
    const budgeted = tallyStepFileInputs(withinStepBudget(ctx.stepBudget, name, ran))
    const program = announceRecordWrites(ctx.app)(budgeted)
    const checked = unlessStoppedBeforeStep(ctx.automation.runId, program)
    return ctx.runProgram(Effect.timed(checked)).then(([elapsed, outcome]) => {
      scope.tracker.dispatched(ctx.app, rawAction, outcome.output)
      // Recorded, and masked, exactly as a top-level step is — timed from
      // dispatch to settle, which the steps after it in its path or item read.
      const durationMs = Math.round(Duration.toMillis(elapsed))
      const recorded = { resolved: props, recorded: recordedProps }
      const settled = { rawAction, props: recorded, outcome, durationMs }
      return { outcome, step: settledRecordOf({ ...settled, ctx, acc, previousSteps }) }
    })
  }
}
