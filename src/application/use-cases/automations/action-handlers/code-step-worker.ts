/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The thread a `code/runTypescript` step runs on: one fresh Bun
 * `Worker` per step, terminated when the step ends, so a step that computes
 * for minutes never holds the server's own thread.
 *
 * It is created with the step's JavaScript (already transpiled by the server)
 * and the data half of its `context` as its `workerData` — never as a
 * message, so the message channel carries only answers to the step's own
 * calls and nothing posted to it can become code. It runs `execute(context)` in a `vm` context
 * with the same restricted globals as before, and talks back through
 * `code-step-protocol.ts`: `context.actions.*` calls and `context.log`
 * entries become messages, `console.*` output is forwarded to the server's
 * log, and the result ends the step. The database, the mailer and every
 * credential stay on the server's side; this thread opens no connection.
 *
 * Not a sandbox: the `vm` realm leaks the host realm to anyone trying. The
 * code is the operator's, as trusted as the configuration it sits in; the
 * thread protects the server's availability, not the host from the code.
 *
 * Listed as a second entrypoint of the compiled binary
 * (`scripts/build/build-binary.ts`): nothing imports this file.
 */

import vm from 'node:vm'
import { workerData } from 'node:worker_threads'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { callRejectionError, readCallRejection } from './call-rejection'
import { renderArgument } from './code-log-collector'
import { runSealed } from './code-step-sealed-realm'
import { sealWorkerScope } from './code-step-worker-seal'
import { describeError, errorText } from './unhandled-error'
import type {
  ActionTarget,
  CodeStepData,
  CodeStepStart,
  FromWorker,
  ToWorker,
} from './code-step-protocol'

/** The worker's side of the message channel. */
interface WorkerPort {
  readonly postMessage: (message: FromWorker) => void
  readonly addEventListener: {
    (type: 'message', listener: (event: Readonly<MessageEvent>) => void): void
    (type: 'error', listener: (event: Readonly<ErrorEvent>) => void): void
  }
}

// eslint-disable-next-line sovrium/no-double-assertion -- a worker's global scope is its message port; Bun types `globalThis` as the main thread's
const port = globalThis as unknown as WorkerPort

/** The `action` calls waiting for their answer, by id. */
const pending = new Map<
  string,
  {
    readonly resolve: (value: unknown) => void
    readonly reject: (error: Readonly<Error>) => void
  }
>()

/**
 * The call each error a script was answered with belongs to, by the error
 * object itself: a script that throws that object again ends with that call's
 * error, whatever it did to its text; one that throws an error of its own does
 * not, even when that error quotes the call's or carries it as its `cause`.
 */
const failedCalls = new WeakMap<object, string>()

/** How a step ended by `error` is told to the server: its text, and the call it is the error of. */
const failedWith = (error: unknown): Extract<FromWorker, { readonly type: 'done' }> => {
  const failedCall = error instanceof Error ? failedCalls.get(error) : undefined
  return {
    type: 'done',
    ok: false,
    error: errorText(error),
    ...(failedCall === undefined ? {} : { failedCall }),
  }
}

/** Ask the server to run an action; resolves with its output. */
const callAction = (
  target: ActionTarget,
  props: Readonly<Record<string, unknown>> | undefined
): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- the table of calls awaiting the server's answer
    pending.set(id, { resolve, reject })
    port.postMessage({ type: 'action', id, target, props })
  })

/** `context.actions`: `ref(name, vars)` for a template, `<type>.<operator>(props)` for the rest. */
const actionsProxy = (): Readonly<Record<string, unknown>> =>
  new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop === 'symbol') return undefined
        const name = String(prop)
        if (name === 'ref') {
          return (templateName: string, vars?: Readonly<Record<string, unknown>>) =>
            callAction({ kind: 'ref', name: templateName }, vars)
        }
        return new Proxy(
          {},
          {
            get(_sub, operatorProp) {
              if (typeof operatorProp === 'symbol') return undefined
              return (props?: Readonly<Record<string, unknown>>) =>
                callAction({ kind: 'native', type: name, operator: String(operatorProp) }, props)
            },
          }
        )
      },
    }
  )

/** `context.log`: each entry crosses to the server, rendered as text. */
const logFunctions = (): Readonly<Record<string, (...args: ReadonlyArray<unknown>) => void>> =>
  Object.fromEntries(
    (['debug', 'info', 'warn', 'error'] as const).map((level) => [
      level,
      (...args: ReadonlyArray<unknown>) => {
        port.postMessage({ type: 'log', level, args: [args.map(renderArgument).join(' ')] })
      },
    ])
  )

/** The server log level a `console` method writes at; any other method writes at `log`. */
const consoleLevel = (method: string): 'log' | 'info' | 'warn' | 'error' | 'debug' =>
  method === 'info' || method === 'warn' || method === 'error' || method === 'debug'
    ? method
    : 'log'

/**
 * `console.*` inside the step: every method (`log`, `table`, `trace`…) is
 * forwarded to the server's own log, not the run log.
 */
const consoleShim = (): Readonly<Record<string, (...args: ReadonlyArray<unknown>) => void>> =>
  new Proxy(
    {},
    {
      get: (_target, method) =>
        typeof method === 'symbol'
          ? undefined
          : (...args: ReadonlyArray<unknown>) => {
              port.postMessage({
                type: 'console',
                level: consoleLevel(method),
                text: args.map(renderArgument).join(' '),
              })
            },
    }
  )

/**
 * The step's result as plain data: a JSON round trip drops cross-realm
 * prototypes and anything a run record cannot hold; a list or a primitive is
 * wrapped as `{ value }`, nothing as `{}`.
 */
const plainOutput = (value: unknown): Readonly<Record<string, unknown>> => {
  if (value === undefined || value === null) return {}
  const json = jsonTextOf(value)
  if (json === UNSERIALISABLE) return { value: String(value) }
  if (json === undefined) return {}
  // Text `JSON.stringify` wrote always parses back.
  const parsed = parseJsonText(json)
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : { value: parsed }
}

/** Marks a value `JSON.stringify` throws on (a cycle, a BigInt, a throwing `toJSON`). */
const UNSERIALISABLE = Symbol('unserialisable')

/** The JSON text of `value`, `undefined` when it has none, or the mark of one that throws. */
const jsonTextOf = (value: unknown): string | undefined | typeof UNSERIALISABLE => {
  try {
    return JSON.stringify(value)
  } catch {
    return UNSERIALISABLE
  }
}

/** Run the operator's `execute(context)` in a restricted `vm` context. */
const execute = async ({ source, data, computesOnly }: CodeStepStart): Promise<unknown> => {
  const wrapper = `${source}\n; if (typeof execute !== 'function') { throw new Error('code action must define a function named "execute"') } execute;`
  const script = new vm.Script(wrapper, { filename: 'code-action.js' })
  const context = {
    ...data,
    ...(computesOnly === true ? {} : { actions: actionsProxy() }),
    log: logFunctions(),
  }
  // Limited globals, as before the move to a thread: no `require`, no
  // `import`, no `process`, `fs` or network module.
  const sandbox: Readonly<Record<string, unknown>> = {
    console: consoleShim(),
    JSON,
    Math,
    Date,
    Promise,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
    RegExp,
    Map,
    Set,
    Symbol,
    Buffer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    // WebCrypto (`globalThis.crypto`), not `node:crypto`: the prelude declares
    // the `Crypto` shape. Shorthand, so the sandbox-globals drift check reads it.
    crypto,
    Intl,
    context,
  }
  const fn = script.runInContext(vm.createContext(sandbox)) as (ctx: unknown) => unknown
  // An async function adopts the thenable the `vm` realm returns (its
  // `Promise` is not the host's), so its rejection is caught by the caller.
  return fn(context)
}

/** Settle the call the server answered. */
const settleCall = (message: ToWorker): void => {
  const waiting = pending.get(message.id)
  if (waiting === undefined) return
  // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- the table of calls awaiting the server's answer
  pending.delete(message.id)
  if (message.ok) return waiting.resolve(message.value)
  // The fields of a failed request (`code`, `status`, `headers`) ride on the
  // `Error` the script catches, read back through the same shape check.
  const error = callRejectionError(
    message.error ?? 'action failed',
    readCallRejection(message.rejection)
  )
  // eslint-disable-next-line functional/no-expression-statements -- which call the error is the answer of, kept beside it so the script never sees it
  failedCalls.set(error, message.id)
  return waiting.reject(error)
}

/** The start the server created this worker with, or `undefined` when it is not one. */
const startOf = (value: unknown): CodeStepStart | undefined => {
  if (value === null || typeof value !== 'object') return undefined
  const { source, data, sealed, computesOnly } = value as Readonly<Record<string, unknown>>
  return typeof source === 'string' && data !== null && typeof data === 'object'
    ? {
        source,
        data: data as CodeStepData,
        sealed: sealed === true,
        computesOnly: computesOnly === true,
      }
    : undefined
}

/** The sealed realm's bridge: an action call as text, asked of the server, answered as text. */
const sealedCall = (target: string, props: string): Promise<string> => {
  const { type, operator } = JSON.parse(target) as {
    readonly type: string
    readonly operator: string
  }
  return callAction(
    { kind: 'native', type, operator },
    JSON.parse(props) as Record<string, unknown>
  ).then(
    (value) => JSON.stringify({ ok: true, value: value ?? null }),
    (error: unknown) =>
      JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) })
  )
}

/** Run a read model's code in the sealed realm, and post how it ended (its rows as JSON text). */
const runSealedStep = (start: CodeStepStart): void => {
  const params = JSON.stringify(start.data.params ?? {})
  // The worker loses its network, files, processes, timers and modules before the code runs.
  // eslint-disable-next-line sovrium/no-double-assertion, functional/no-expression-statements -- a worker's global scope, emptied by name
  sealWorkerScope(globalThis as unknown as Record<string, unknown>)
  runSealed(start.source, params, sealedCall).then((outcome) => {
    port.postMessage(
      outcome.ok
        ? { type: 'done', ok: true, output: { json: outcome.json } }
        : { type: 'done', ok: false, error: outcome.error }
    )
  })
}

/** Run the step this worker was created for, and post how it ended. */
const runStep = (start: CodeStepStart | undefined): void => {
  if (start === undefined) {
    port.postMessage({ type: 'done', ok: false, error: 'code action received no code to run' })
    return
  }
  if (start.sealed === true) {
    runSealedStep(start)
    return
  }
  // A call the script started and never awaited, or an error it threw from a
  // timer, ends the thread outside `execute`: told before the thread goes, as
  // the same error awaited would be, with its detail for the server's log.
  port.addEventListener('error', (event) => {
    const { error }: { readonly error?: unknown } = event
    // No error came with the event: the thread's own trouble, unless the script threw `undefined`.
    if (error === undefined && event.message !== 'undefined') return
    port.postMessage({ ...failedWith(error), unhandled: describeError(error) })
  })
  execute(start).then(
    (value) => {
      port.postMessage({ type: 'done', ok: true, output: plainOutput(value) })
    },
    (error: unknown) => {
      port.postMessage(failedWith(error))
    }
  )
}

// The channel only ever answers the step's own `action` calls; anything else is ignored.
port.addEventListener('message', (event) => {
  const message = event.data as ToWorker | undefined
  if (message?.type === 'action-result') settleCall(message)
})

runStep(startOf(workerData))
