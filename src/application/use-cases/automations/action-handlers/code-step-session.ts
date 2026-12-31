/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One conversation with the worker a piece of operator code runs on
 * (ADR-050): the worker started fresh, its action calls answered through the
 * caller's dispatchers (or refused outright, ending the run), its log
 * forwarded, its clock kept on this thread, and the worker terminated when the
 * run ends, however it ends. A code step (`code.ts`) and a read model's code
 * (`read-only-bridge.ts`) both talk to the worker through here.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { Effect, MutableRef } from 'effect'
import { workerScriptUrl } from '@/domain/kernel/url/worker-script-url'
import { logDebug, logError, logInfo, logWarning } from '@/infrastructure/logging/logger'
import { countedCodeStepWorker } from '@/infrastructure/telemetry/automation-work-metrics'
import { isTakenValueError } from './call-rejection'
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
import { withoutSourceLines } from './unhandled-error'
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

/** Where the worker script is: beside this module, or embedded in the compiled binary. */
const workerUrl = (): Readonly<URL> =>
  workerScriptUrl(
    import.meta.url,
    new URL('./code-step-worker.ts', import.meta.url),
    'application/use-cases/automations/action-handlers/code-step-worker.ts'
  )

/** The `console.*` level a worker forwarded, written to the server's log. */
const SERVER_LOG: Readonly<Record<string, (message: string) => void>> = {
  log: logInfo,
  info: logInfo,
  warn: logWarning,
  error: logError,
  debug: logDebug,
}

/**
 * Run one `context.actions` call the worker asked for, through the run loop.
 * It starts at once, and one that fails as it starts is a rejection like any
 * other: the script reads it as a failed call.
 */
const dispatchAction = (
  dispatchers: ActionsProxyDispatchers,
  target: ActionTarget,
  props: Readonly<Record<string, unknown>> | undefined
): Promise<unknown> => {
  try {
    return target.kind === 'ref'
      ? dispatchers.invokeTemplate(target.name, props)
      : dispatchers.invokeNativeAction(target.type, target.operator, props)
  } catch (error) {
    return Promise.reject(error)
  }
}

/** What one worker conversation needs from the step. */
export interface WorkerSession {
  readonly source: string
  readonly data: CodeStepData
  readonly dispatchers: ActionsProxyDispatchers
  readonly log: ReturnType<typeof createCodeLogCollector>['log']
  readonly timeoutMs: number
  /** A confidential automation's step writes nothing it prints to the server's log. */
  readonly quiet?: boolean
  /**
   * Writes the detail of an error the script never handled to the server's
   * log. Absent, nothing is written: the outcome says only the error's message.
   */
  readonly reportUnhandled?: (detail: readonly string[]) => void
  /** Run in the sealed realm a read model's code runs in (`code-step-sealed-realm.ts`). */
  readonly sealed?: boolean
  /** The code only computes: it is given no `actions`, and a call it makes anyway ends the step. */
  readonly computesOnly?: boolean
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

/** What a script reads of a call whose own answer could not be copied to it. */
const ANSWER_NOT_PASSED = 'the action ended, but its answer cannot be passed to the code'

/**
 * Post a call's answer. One that cannot be copied to the worker is answered as
 * a failed call, so the script does not wait for it until its clock.
 */
const postAnswer = (
  worker: Readonly<Worker>,
  id: string,
  settled: Parameters<typeof actionResult>[1]
): void => {
  try {
    worker.postMessage(actionResult(id, settled))
  } catch {
    postTo(worker, actionResult(id, { ok: false, error: ANSWER_NOT_PASSED }))
  }
}

/** One session while it runs: its worker, how it is ended, and what this side keeps of its calls. */
interface Conversation {
  readonly worker: Readonly<Worker>
  readonly session: WorkerSession
  readonly settle: (outcome: ActionOutcome) => void
  /**
   * The calls whose write was refused because another record holds the value,
   * by id. Kept on this side alone: the script is not told, and an id this
   * side did not put here means nothing.
   */
  readonly takenValueCalls: Set<string>
}

/** Answer one action call: refused outright (ending the run), or run and its answer posted back. */
const answerAction = (
  { worker, session, settle, takenValueCalls }: Conversation,
  message: Extract<FromWorker, { readonly type: 'action' }>
): void => {
  const refusal = session.refuse?.(message.target, message.props)
  if (refusal !== undefined) {
    settle({ status: 'failure', error: refusal })
    return
  }
  dispatchAction(session.dispatchers, message.target, message.props).then(
    (value) => postAnswer(worker, message.id, { ok: true, value }),
    (error: unknown) => {
      // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- the session's own note of the call, made before the script is answered
      if (isTakenValueError(error)) takenValueCalls.add(message.id)
      postAnswer(worker, message.id, { ok: false, error })
    }
  )
}

/**
 * How the step ended. A step ended by the error of a call whose write was
 * refused for a taken value is that refusal, as a record step's own would be:
 * without the column, which is the call's to know.
 */
const doneOutcome = (
  message: Extract<FromWorker, { readonly type: 'done' }>,
  takenValueCalls: ReadonlySet<string>
): ActionOutcome => {
  if (message.ok) return { status: 'success', output: message.output ?? {} }
  const error = message.error ?? 'code action failed'
  return message.failedCall !== undefined && takenValueCalls.has(message.failedCall)
    ? { status: 'failure', error, refusedWrite: { unique: true } }
    : { status: 'failure', error }
}

/** What kind of error `error` is, for the server's log: never its message, which may quote a value. */
const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'unknown')

/**
 * Hand the detail of an error the script never handled to whoever writes it,
 * when there is one. A report that cannot be written says only that in the
 * server's log: the step ends as the script's own error either way.
 */
const reportUnhandled = (session: WorkerSession, detail: readonly string[] | undefined): void => {
  const { reportUnhandled: write } = session
  if (detail === undefined || write === undefined) return
  try {
    write(detail)
  } catch (error) {
    logWarning(
      `[code step] the report of an error the code did not handle could not be written (${errorName(error)})`
    )
  }
}

/** Answer one message from the worker; `done` settles the step. */
const onWorkerMessage = (conversation: Conversation, message: FromWorker): void => {
  const { session, settle, takenValueCalls } = conversation
  switch (message.type) {
    case 'action':
      answerAction(conversation, message)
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
      reportUnhandled(session, message.unhandled)
      settle(doneOutcome(message, takenValueCalls))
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
    const settled = MutableRef.make(false)
    const settle = (outcome: ActionOutcome): void => {
      clearTimeout(clock)
      // eslint-disable-next-line functional/no-expression-statements -- the session's own note that the step has ended
      MutableRef.set(settled, true)
      resume(Effect.succeed(outcome))
    }
    const clock = setTimeout(() => {
      settle({ status: 'failure', error: timeoutMessage(session.timeoutMs) })
    }, session.timeoutMs)
    const conversation: Conversation = { worker, session, settle, takenValueCalls: new Set() }
    /** Handle one event of the worker's: one that cannot be handled ends this step as failed. */
    const handling = (handle: () => void): void => {
      try {
        handle()
      } catch (error) {
        logWarning(`[code step] a message of the code could not be handled (${errorName(error)})`)
        if (!MutableRef.get(settled)) settle({ status: 'failure', error: 'code action failed' })
      }
    }
    worker.addEventListener('message', (event: Readonly<MessageEvent>) =>
      handling(() => {
        const message = decodeFromWorker(event.data)
        if (message !== undefined) inStep(() => onWorkerMessage(conversation, message))
      })
    )
    worker.addEventListener('error', (event: Readonly<ErrorEvent>) =>
      handling(() => {
        // The worker told how the step ended before it stopped; what reaches here
        // untold is its own trouble, whose text quotes the script's source.
        if (MutableRef.get(settled)) return
        inStep(() => reportUnhandled(session, [withoutSourceLines(event.message)]))
        settle({ status: 'failure', error: 'code action failed' })
      })
    )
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
    ...(session.computesOnly === true ? { computesOnly: true } : {}),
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
  ).pipe(
    // Counted while it lives (`automation.code_step.workers`).
    countedCodeStepWorker,
    Effect.withSpan('automations.run-code-on-worker')
  )
