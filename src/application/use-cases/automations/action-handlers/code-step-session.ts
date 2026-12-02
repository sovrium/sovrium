/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One conversation with the worker a piece of operator code runs on
 *: the worker started fresh, its action calls answered through the
 * caller's dispatchers (or refused outright, ending the run), its log
 * forwarded, its clock kept on this thread, and the worker terminated when the
 * run ends, however it ends. A code step (`code.ts`) and a read model's code
 * (`read-only-bridge.ts`) both talk to the worker through here.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { Effect } from 'effect'
import { logDebug, logError, logInfo, logWarning } from '@/infrastructure/logging/logger'
import {
  actionResult,
  decodeFromWorker,
  timeoutMessage,
  type ActionTarget,
  type CodeStepData,
  type CodeStepStart,
  type FromWorker,
  type ToWorker,
} from './code-step-protocol'
import type { createCodeLogCollector } from './code-log-collector'
import type { ActionOutcome } from './shared'

/**
 * The two ways a step's `context.actions` reaches the run loop: a template by
 * name (`context.actions.ref(name, vars)`), or any registered action by type
 * and operator (`context.actions.email.send({...})`). Templates named `ref`
 * are refused at validation, so `ref` is always the template call.
 */
export interface ActionsProxyDispatchers {
  readonly invokeTemplate: (
    name: string,
    vars?: Readonly<Record<string, unknown>>
  ) => Promise<unknown>
  readonly invokeNativeAction: (
    type: string,
    operator: string,
    props?: Readonly<Record<string, unknown>>
  ) => Promise<unknown>
}

/**
 * Where the worker script is. From source it sits beside this file; in the
 * compiled binary this module is bundled into the CLI's chunk, so
 * `import.meta.url` is the binary's root and the worker is embedded under its
 * path from `src/` (`scripts/build/build-binary.ts`, `compileEntryRoot`).
 */
const workerUrl = (): Readonly<URL> =>
  /\/\$bunfs\/|\/~BUN\//.test(import.meta.url)
    ? new URL(
        './application/use-cases/automations/action-handlers/code-step-worker.ts',
        import.meta.url
      )
    : new URL('./code-step-worker.ts', import.meta.url)

/** The `console.*` level a worker forwarded, written to the server's log. */
const SERVER_LOG: Readonly<Record<string, (message: string) => void>> = {
  log: logInfo,
  info: logInfo,
  warn: logWarning,
  error: logError,
  debug: logDebug,
}

/** Run one `context.actions` call the worker asked for, through the run loop. */
const dispatchAction = (
  dispatchers: ActionsProxyDispatchers,
  target: ActionTarget,
  props: Readonly<Record<string, unknown>> | undefined
): Promise<unknown> =>
  target.kind === 'ref'
    ? dispatchers.invokeTemplate(target.name, props)
    : dispatchers.invokeNativeAction(target.type, target.operator, props)

/** What one worker conversation needs from the step. */
export interface WorkerSession {
  readonly source: string
  readonly data: CodeStepData
  readonly dispatchers: ActionsProxyDispatchers
  readonly log: ReturnType<typeof createCodeLogCollector>['log']
  readonly timeoutMs: number
  /** A confidential automation's step writes nothing it prints to the server's log. */
  readonly quiet?: boolean
  /** Run in the sealed realm a read model's code runs in (`code-step-sealed-realm.ts`). */
  readonly sealed?: boolean
  /**
   * Why an action call is refused outright, ending the run then, whatever the
   * code would do with the refusal; `undefined` lets it run. A read model's
   * bridge refuses everything but its record reads this way.
   */
  readonly refuse?: (
    target: ActionTarget,
    props: Readonly<Record<string, unknown>> | undefined
  ) => string | undefined
}

/** Post to a worker that may already be gone (a late action answer after a stop). */
const postTo = (worker: Readonly<Worker>, message: ToWorker): void => {
  try {
    worker.postMessage(message)
  } catch {
    // The step already ended and its worker was terminated: the answer is dropped.
  }
}

/** Answer one action call: refused outright (ending the run), or run and its answer posted back. */
const answerAction = (
  worker: Readonly<Worker>,
  session: WorkerSession,
  message: Extract<FromWorker, { readonly type: 'action' }>,
  settle: (outcome: ActionOutcome) => void
): void => {
  const refusal = session.refuse?.(message.target, message.props)
  if (refusal !== undefined) {
    settle({ status: 'failure', error: refusal })
    return
  }
  dispatchAction(session.dispatchers, message.target, message.props).then(
    (value) => postTo(worker, actionResult(message.id, { ok: true, value })),
    (error: unknown) => postTo(worker, actionResult(message.id, { ok: false, error }))
  )
}

/** Answer one message from the worker; `done` settles the step. */
const onWorkerMessage = (
  worker: Readonly<Worker>,
  session: WorkerSession,
  message: FromWorker,
  settle: (outcome: ActionOutcome) => void
): void => {
  switch (message.type) {
    case 'action':
      answerAction(worker, session, message, settle)
      return
    case 'log':
      session.log[message.level](...message.args)
      return
    case 'console': {
      if (session.quiet === true) return
      const write = SERVER_LOG[message.level] ?? logInfo
      write(`[code step] ${message.text}`)
      return
    }
    case 'done':
      settle(
        message.ok
          ? { status: 'success', output: message.output ?? {} }
          : { status: 'failure', error: message.error ?? 'code action failed' }
      )
  }
}

/**
 * Talk to one started worker until the step ends: its `done`, its crash, or
 * the step's own clock — which stops the code wherever it is.
 */
const converse = (worker: Readonly<Worker>, session: WorkerSession): Effect.Effect<ActionOutcome> =>
  Effect.callback<ActionOutcome>((resume) => {
    // Calls arrive outside the step's async context: answered inside it, a request counts them.
    const inStep = AsyncLocalStorage.snapshot()
    const settle = (outcome: ActionOutcome): void => {
      clearTimeout(clock)
      resume(Effect.succeed(outcome))
    }
    const clock = setTimeout(() => {
      settle({ status: 'failure', error: timeoutMessage(session.timeoutMs) })
    }, session.timeoutMs)
    worker.addEventListener('message', (event: Readonly<MessageEvent>) => {
      const message = decodeFromWorker(event.data)
      if (message !== undefined) inStep(() => onWorkerMessage(worker, session, message, settle))
    })
    worker.addEventListener('error', (event: Readonly<ErrorEvent>) => {
      settle({ status: 'failure', error: event.message || 'code action failed' })
    })
    return Effect.sync(() => clearTimeout(clock))
  })

/**
 * The worker's options: the step's code and data context travel as its
 * `workerData` (structured clone), never as a message — Bun's `Worker` takes
 * the option though its typings do not name it.
 *
 * `env` is the thread's `process.env`: only the variables the config declares,
 * the values `context.env` holds. Without it the thread starts with a copy of
 * the server's whole environment — its database address and secrets — which
 * code reaching past its context could read.
 */
const workerOptions = (
  session: WorkerSession
): Readonly<Bun.WorkerOptions & { readonly workerData: CodeStepStart }> => ({
  smol: true,
  ref: false,
  env: { ...session.data.env },
  workerData: {
    source: session.source,
    data: session.data,
    ...(session.sealed === true ? { sealed: true } : {}),
  },
})

/**
 * Run the step on a worker of its own. The worker is acquired and released
 * as a scoped resource (E3): terminated when the step ends, however it ends.
 * It never holds the process open (`unref`).
 */
export const runOnWorker = (session: WorkerSession): Effect.Effect<ActionOutcome> =>
  Effect.scoped(
    Effect.gen(function* () {
      const worker = yield* Effect.acquireRelease(
        Effect.sync(() => new Worker(workerUrl(), workerOptions(session))),
        (started) => Effect.sync(() => started.terminate())
      )
      return yield* converse(worker, session)
    })
  ).pipe(Effect.withSpan('automations.run-code-on-worker'))
