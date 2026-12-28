/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { logWarning } from '@/infrastructure/logging/logger'
import { authoredReferenceRoots } from '../authored-references'
import { buildAutomationContext, type TriggerData } from '../resolve-trigger-data'
import { redactString } from '../run/redacted-text'
import { resolveCodeInputData } from './code-input-resolution'
import { createCodeLogCollector } from './code-log-collector'
import { mailRunScriptDispatchers } from './code-mail-gate'
import { contextCloneRefusal, type CodeStepData } from './code-step-protocol'
import { runOnWorker } from './code-step-session'
import { authoredActionProps } from './run-context-resolution'
import { actionAttributes } from './shared'
import { unhandledErrorLog } from './unhandled-error'
import type { ActionHandler, ActionOutcome, ActionRunContext } from './shared'
import type Typescript from 'typescript'

/**
 * `code/runTypescript` handler — execute a named `execute(context)` function
 * from the action's `props.code` string on a worker thread of its own
 * ([internal ref], `code-step-worker.ts`).
 *
 * The server transpiles the operator's TypeScript, starts one fresh Bun
 * `Worker` for the step, created with the JavaScript and the data half of the
 * `context` (`inputData`, `env`, `run`, copied by structured clone) as its
 * `workerData`. The
 * step's `context.actions.*` calls come back as messages and run here,
 * through the same handler pipeline as any step — the database, the mailer
 * and every credential stay on this thread. `context.log` entries come back
 * the same way; `console.*` goes to the server's log.
 *
 * The step's `timeout` is real: the clock is on this thread, and when it
 * elapses the worker is terminated, whatever the code is doing, and the step
 * fails with `code action exceeded timeout of <n>ms`. The worker is a scoped
 * resource (E3): released — terminated — when the step ends, however it
 * ends, interruption included.
 *
 * Threat model: code is operator-authored (in app config), not user-uploaded.
 * The restricted globals block accidental access to `fs`, `http`,
 * `child_process`; they are NOT a defence against intentionally malicious
 * code (the `vm` realm leaks the host realm), and neither is the thread. The
 * code lives in the same trust boundary as the rest of the app config.
 */

const DEFAULT_TIMEOUT_MS = 30_000

// Code-action `inputData` template resolution (PURE_TEMPLATE detection +
// typed-primitive re-typing) lives in `code-input-resolution.ts` so this
// file stays under the lines-per-file lint budget.

/**
 * Build the substitution context used for `inputData` template
 * resolution. Includes `trigger.data` (flattened body view), `steps.X`,
 * `env.X` so `inputData: { name: '{{trigger.data.name}}' }` and similar
 * resolve before the sandbox sees them. This object is INTERNAL to the
 * resolution pipeline — it never reaches user code.
 *
 * `context.trigger` and `context.steps` are intentionally NOT exposed in
 * the sandbox context: every value the user code needs must flow through
 * the explicit `inputData` declaration. See `buildSandboxContext` below
 * for the user-facing shape.
 */
const buildResolutionContext = (input: {
  readonly triggerData: Readonly<Record<string, unknown>>
  readonly previousSteps: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly env: Readonly<Record<string, string>>
  readonly templateVars: Readonly<Record<string, unknown>> | undefined
  readonly inputData: Readonly<Record<string, unknown>>
  readonly actions: Readonly<Record<string, unknown>>
  readonly log: Readonly<Record<string, (...args: ReadonlyArray<unknown>) => void>>
}): Readonly<Record<string, unknown>> => {
  return {
    // Prior step outputs are spread at the root so `{{stepName.property}}`
    // resolves directly (the cross-cutting action-feature convention).
    // `steps.<name>.<property>` keeps working via the explicit `steps` key
    // below. Reserved keys (`trigger`, `steps`, `env`, …) are written AFTER
    // the spread so a step named `trigger`/`steps`/`env` cannot shadow them.
    ...input.previousSteps,
    // The same `trigger` a step's templates read: `data`, `user` and the
    // lifted keys (`input`, `record`, `caller`, …), so an `inputData`
    // reference resolves here exactly as it does in any other step.
    trigger: buildAutomationContext(input.triggerData as TriggerData)['trigger'],
    steps: input.previousSteps,
    env: input.env,
    inputData: input.inputData,
    actions: input.actions,
    log: input.log,
    // The values an authored `$env.X` / template `$name` reference inserts.
    ...authoredReferenceRoots({ envLookup: input.env, vars: input.templateVars }),
  }
}

/**
 * Transpile the operator's TypeScript to the JavaScript the worker runs.
 * The compiler is required here, on the first run, never at start (~9 MB),
 * and stays on this thread: the worker bundle carries no compiler.
 */
const transpile = (source: string): string => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred load, literal for the binary
  const ts = require('typescript') as typeof Typescript
  return ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      removeComments: false,
      isolatedModules: true,
    },
  }).outputText
}

const NOOP_INVOKE_TEMPLATE = (): Promise<unknown> =>
  Promise.reject(new Error('context.actions.ref(...) is not available outside the run loop'))

const NOOP_INVOKE_NATIVE = (): Promise<unknown> =>
  Promise.reject(
    new Error('context.actions.<type>.<operator>(...) is not available outside the run loop')
  )

/** Transpile the step's code, or the failure that ends it. */
export const transpileOrFailure = (
  code: string
): { readonly source: string } | { readonly failure: ActionOutcome } => {
  try {
    return { source: transpile(code) }
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown compile error'
    return { failure: { status: 'failure', error: `code action failed to compile: ${detail}` } }
  }
}

/** Everything a step's run needs once its props are read. */
interface RunCodeActionInput {
  readonly code: string
  readonly rawInputData: Readonly<Record<string, unknown>>
  readonly runContext: NonNullable<Parameters<ActionHandler>[3]>
  readonly timeoutMs: number
  readonly quiet: boolean
  readonly computesOnly: boolean
  readonly reportUnhandled: ((detail: readonly string[]) => void) | undefined
}

/**
 * Resolve `inputData`, transpile, check the data context can be copied, then
 * run on a worker. The step's log leaves on the outcome whether the code
 * succeeded, threw or was stopped — a failing step's log is the one an
 * operator most needs to read.
 */
const runCodeAction = (input: RunCodeActionInput): Effect.Effect<ActionOutcome> =>
  Effect.gen(function* () {
    const { runContext } = input
    // INTERNAL substitution context for `inputData`; it never reaches user code.
    const resolutionContext = buildResolutionContext({
      triggerData: runContext.triggerData,
      previousSteps: runContext.previousSteps,
      env: runContext.envLookup,
      templateVars: runContext.templateVars,
      inputData: {},
      actions: {},
      log: {},
    })
    // Final props (a code action another step dispatched with values) arrive as given.
    const inputData =
      runContext.propsFinal === true
        ? input.rawInputData
        : resolveCodeInputData(input.rawInputData, resolutionContext, runContext.templates)
    const data: CodeStepData = {
      inputData,
      env: runContext.envLookup,
      run: { attempt: runContext.attempt ?? 1 },
    }
    const refusal = contextCloneRefusal(data)
    if (refusal !== undefined) return { status: 'failure', error: refusal } as const
    const compiled = transpileOrFailure(input.code)
    if ('failure' in compiled) return compiled.failure
    const collector = createCodeLogCollector()
    const outcome = yield* runOnWorker({
      source: compiled.source,
      data,
      dispatchers: {
        invokeTemplate: runContext.invokeTemplate ?? NOOP_INVOKE_TEMPLATE,
        invokeNativeAction: runContext.invokeNativeAction ?? NOOP_INVOKE_NATIVE,
      },
      log: collector.log,
      timeoutMs: input.timeoutMs,
      quiet: input.quiet,
      ...(input.computesOnly
        ? { computesOnly: true, refuse: () => 'this step only computes: it has no actions' }
        : {}),
      ...(input.reportUnhandled === undefined ? {} : { reportUnhandled: input.reportUnhandled }),
    })
    const logs = collector.entries()
    return logs.length > 0 ? { ...outcome, logs } : outcome
  })

/**
 * Whether the code only computes on its input: behind a customer's act it is
 * given no `actions`, so it reaches no record; only a job of the whole app may.
 */
const onlyComputes = Effect.map(
  OrganizationBoundary,
  ({ kind }) => kind !== 'neutral' && kind !== 'job'
)

/**
 * Writes an error the script never handled to the server's log, whole, for
 * whoever operates the instance: configured secrets and the run's own masked,
 * and nothing at all for a confidential automation.
 */
const unhandledReporter = (
  automation: Parameters<ActionHandler>[2],
  app: Parameters<ActionHandler>[1],
  env: ProcessEnvShape,
  hide: ActionRunContext['maskForReaders'] = (value) => value
): RunCodeActionInput['reportUnhandled'] =>
  automation.confidential === true
    ? undefined
    : (detail) =>
        logWarning(
          unhandledErrorLog(automation.name, hide(detail), (text) => redactString(text, app, env))
        )

export const handleCodeRun: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    if (runContext === undefined) {
      // Should never happen — the runtime always provides one.
      return { status: 'failure', error: 'code action requires run context' } as const
    }
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const code = typeof props['code'] === 'string' ? props['code'] : ''
    if (code === '') {
      return {
        status: 'failure',
        error: 'code.runTypescript requires a non-empty code string',
      } as const
    }
    const timeoutMs =
      typeof props['timeout'] === 'number' && Number.isFinite(props['timeout'])
        ? (props['timeout'] as number)
        : DEFAULT_TIMEOUT_MS

    // Resolve `inputData` against the code-specific context. We use the
    // pre-template inputData (the authored props, `$env.X` already resolved in
    // the text as written) because the global engine cannot see `steps.<name>`
    // and uses a different `trigger.data` shape. A value the templates then
    // bring in is never read for `$env.`.
    const rawProps = authoredActionProps(runContext)
    const rawInputData = (rawProps['inputData'] as Record<string, unknown> | undefined) ?? {}
    const quiet = automation.confidential === true
    // On a run received mail started, the script's calls that leave the app are refused.
    const dispatchers = mailRunScriptDispatchers(automation, app, {
      invokeTemplate: runContext.invokeTemplate ?? NOOP_INVOKE_TEMPLATE,
      invokeNativeAction: runContext.invokeNativeAction ?? NOOP_INVOKE_NATIVE,
    })
    const gated = { ...runContext, ...dispatchers }
    const computesOnly = yield* onlyComputes
    const env = yield* ProcessEnv
    const reportUnhandled = unhandledReporter(automation, app, env, runContext.maskForReaders)
    return yield* runCodeAction({
      code,
      rawInputData,
      runContext: gated,
      timeoutMs,
      quiet,
      computesOnly,
      reportUnhandled,
    })
  }).pipe(Effect.withSpan('automations.handle-code-run', { attributes: actionAttributes(action) }))
