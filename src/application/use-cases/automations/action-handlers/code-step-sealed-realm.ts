/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import vm from 'node:vm'
import { parseJsonText } from '@/domain/kernel/format/json-text'

/**
 * The SEALED realm a read model's code runs in, inside its worker
 * (`code-step-worker.ts`): a `vm` context created as an ordinary global of
 * its own (`DONT_CONTEXTIFY`), holding the language's own built-ins and
 * nothing of the host's.
 *
 * Where a code step's realm is handed host objects (the console, timers,
 * `Buffer`, `crypto`, the host's `JSON` and constructors), any of which leads
 * back to the host's `Function` and from there to `fetch`, `Bun`, `process`
 * or a dynamic `import`, this one is handed nothing: no host object, function,
 * error or promise ever enters it. A contextified sandbox would not do: its
 * global object answers lookups from a host object, whose `constructor` is the
 * host's. The realm's one way out is the host function a bootstrap keeps in a
 * closure the code cannot see, which takes TEXT (JSON) and answers TEXT by
 * calling back a function of the realm's own, never by returning or throwing:
 * every value the code holds was made by this realm. `ShadowRealm`, which
 * would open a realm of the host's, is removed before the code runs; so is
 * the console. No timer exists, so nothing the code starts outlives its run,
 * and the worker is terminated when the run ends in any case.
 */

/** The longest answer the realm hands over, in characters of its JSON: 4 MB at least. */
export const SEALED_MAX_ANSWER_LENGTH = 4 * 1024 * 1024

/** Why a run whose answer is longer fails, as the kept run names it to the operator. */
export const SEALED_SIZE_LIMIT = 'the read model answered more than 4 MB'

/** The host's side of the bridge: an action call as JSON in, its outcome as JSON out. */
export type SealedBridge = (target: string, props: string) => Promise<string>

/** How a sealed run ended, as the realm reports it: rows as JSON, or the reason. */
export type SealedOutcome =
  { readonly ok: true; readonly json: string } | { readonly ok: false; readonly error: string }

/**
 * Evaluated in the realm before the code, as plain text: a function of the
 * realm's own that takes the host's bridge, keeps it in its closure, removes
 * the realm's escapes from the global object, and answers a runner that
 * executes `execute(context)` and reports its outcome as JSON text, whatever
 * the code threw. Each call waits on a promise of the realm's own, which the
 * host settles by calling back the realm's `resolve` with text.
 */
const BOOTSTRAP = `(function (hostCall) {
  'use strict'
  delete globalThis.ShadowRealm
  delete globalThis.console
  const RealmPromise = Promise
  // Kept before the code runs, so code replacing them cannot change what crosses.
  const stringify = JSON.stringify
  const parse = JSON.parse
  const RealmError = Error
  const RealmTypeError = TypeError
  const ask = (target, props) => new RealmPromise((resolve) => { hostCall(target, props, resolve) })
  const call = async (type, operator, props) => {
    const text = stringify(props === undefined ? {} : props)
    if (typeof text !== 'string') throw new RealmTypeError('an action takes its props as a JSON object')
    const answer = parse(await ask(stringify({ type, operator }), text))
    if (answer.ok) return answer.value
    throw new RealmError(String(answer.error))
  }
  // Every action is asked of the host by name, which answers the three
  // record reads and refuses the rest, naming it.
  const actions = new Proxy({}, {
    get(_target, type) {
      if (typeof type !== 'string') return undefined
      return new Proxy({}, {
        get(_sub, operator) {
          return typeof operator === 'string' ? (props) => call(type, operator, props) : undefined
        },
      })
    },
  })
  const finish = (outcome) => { hostCall('done', stringify(outcome), undefined) }
  return function run(paramsJson) {
    const settle = async () => {
      if (typeof execute !== 'function') throw new RealmError('a read model must define a function named "execute"')
      const context = Object.freeze({ params: Object.freeze(parse(paramsJson)), actions })
      const value = await execute(context)
      const json = stringify(value === undefined ? null : value)
      return typeof json === 'string' ? json : 'null'
    }
    settle().then(
      // An answer past the size limit is refused here, before it is copied across.
      (json) => finish(json.length > ${String(SEALED_MAX_ANSWER_LENGTH)}
        ? { ok: false, error: ${JSON.stringify(SEALED_SIZE_LIMIT)} }
        : { ok: true, json }),
      (error) => {
        let message = 'the read model failed'
        try { message = String(error instanceof Error ? error.message : error) } catch {}
        finish({ ok: false, error: message })
      }
    )
  }
})`

/** A host failure as the bridge's text answer. */
const failureText = (error: unknown): string =>
  JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) })

/**
 * The host function the bootstrap keeps: it takes text, answers by calling
 * the realm's own `resolve` back with text, and never returns a value or
 * throws into the realm, so no host promise or error reaches the code.
 */
const hostCallOf =
  (bridge: SealedBridge, done: (report: string) => void) =>
  (target: unknown, props: unknown, answer: unknown): void => {
    try {
      if (target === 'done') {
        done(typeof props === 'string' ? props : '')
        return
      }
      if (typeof answer !== 'function') return
      const resolveInRealm = answer as (text: string) => void
      const reply = (text: string): void => {
        try {
          resolveInRealm(text)
        } catch {
          // The realm's own resolve cannot fail; nothing reaches back either way.
        }
      }
      if (typeof target !== 'string' || typeof props !== 'string') {
        reply(failureText(new Error('an action takes its props as a JSON object')))
        return
      }
      // Asked on the next turn, so a bridge that throws rather than rejecting answers the same way.
      return void Promise.resolve()
        .then(() => bridge(target, props))
        .then(reply, (error: unknown) => reply(failureText(error)))
    } catch {
      // Nothing the host does here may throw into the realm.
    }
  }

/** Read the realm's report: text, or nothing a run could have meant. */
const readOutcome = (report: string): SealedOutcome => {
  const parsed = parseJsonText(report)
  // `null` reads as text that is not JSON, as it did when reading its fields threw.
  if (parsed === undefined || parsed === null) {
    return { ok: false, error: 'the read model answered something that is not JSON' }
  }
  const fields: Readonly<Record<string, unknown>> =
    typeof parsed === 'object' ? (parsed as Readonly<Record<string, unknown>>) : {}
  const { ok, json, error } = fields
  return ok === true && typeof json === 'string'
    ? { ok: true, json }
    : { ok: false, error: typeof error === 'string' ? error : 'the read model failed' }
}

/**
 * Run `source` (JavaScript defining `execute`) in a fresh sealed realm, with
 * `paramsJson` as its `context.params` and `bridge` its only way out. The
 * realm reports how the run ended through the bridge too, as text: the host
 * never awaits a promise of the realm's, whose `then` the code could replace
 * to be handed a host function.
 */
export const runSealed = (
  source: string,
  paramsJson: string,
  bridge: SealedBridge
): Promise<SealedOutcome> =>
  new Promise<SealedOutcome>((resolve) => {
    try {
      const realm = vm.createContext(vm.constants.DONT_CONTEXTIFY)
      // The bootstrap runs first: the bridge sits in its closure, never on
      // the global object, and the code's top level can only define.
      const install = vm.runInContext(BOOTSTRAP, realm) as (
        hostCall: ReturnType<typeof hostCallOf>
      ) => (params: string) => void
      const run = install(hostCallOf(bridge, (report) => resolve(readOutcome(report))))
      // eslint-disable-next-line functional/no-expression-statements -- defining the code's `execute` in its realm IS the step
      new vm.Script(`${source}\n;undefined`, { filename: 'read-model.js' }).runInContext(realm)

      run(paramsJson)
    } catch (error) {
      resolve({ ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  })
