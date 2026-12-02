/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one "answered" signal of a request: aborted the moment something other
 * than its handler answers it.
 *
 * Every deadline that answers in the handler's place sets it: the `/api/*`
 * `504` and a route row's own `504` (`request-guards.ts`), the listener
 * guard's `503` the deadline claims or the guard sends on its own, and the two
 * limits of an upload, its stall and its ceiling (`upload-deadline.ts`). The
 * handler is not interrupted: it runs on, and its writes read the signal
 * through the write context (`WriteContext.answered`). A record write checks
 * it just before its commit and rolls back; a file road checks it before it
 * stores. So a caller told the request failed never finds it done afterwards,
 * but for a cut that lands while the database is committing.
 *
 * Kept per request, keyed by the request itself, like the upload's deadline.
 */

import { loggedRequestPath } from '@/infrastructure/logging/request-log-path'
import type { AnsweredWatch } from '@/application/ports/services/write-context'
import type { AnsweredInstead } from '@/domain/errors/answered-before-commit-error'
import type { Context } from 'hono'

/** One request's signal, what answered it, and whether a write was stopped for it. */
interface AnsweredState {
  readonly controller: AbortController
  readonly watch: AnsweredWatch
}

const states = new WeakMap<Request, AnsweredState>()

/** The listener guard's own cut, handed to the app as `idleCut` (`request-phase-owners.ts`). */
const idleCutOf = (c: Context): AbortSignal | undefined => {
  const env = c.env as { readonly idleCut?: unknown } | undefined
  return env?.idleCut instanceof AbortSignal ? env.idleCut : undefined
}

const newState = (c: Context): AnsweredState => {
  const controller = new AbortController()
  // The two mutable facts of the request: what answered it, and how many writes stopped for it.
  const facts: { instead: AnsweredInstead | undefined; stops: number } = {
    instead: undefined,
    stops: 0,
  }
  controller.signal.addEventListener(
    'abort',
    () => {
      facts.instead = controller.signal.reason as AnsweredInstead
    },
    { once: true }
  )
  const state: AnsweredState = {
    controller,
    watch: {
      instead: () => facts.instead,
      noteStopped: () => {
        facts.stops += 1
        return facts.stops === 1
      },
      stopped: () => facts.stops > 0,
    },
  }
  // The guard's own 503, sent when the handler stayed silent, answers in its place too.
  const idleCut = idleCutOf(c)
  if (idleCut !== undefined) {
    const onCut = (): void => markAnswered(c, 503)
    if (idleCut.aborted) queueMicrotask(onCut)
    else idleCut.addEventListener('abort', onCut, { once: true })
  }
  return state
}

const stateOf = (c: Context): AnsweredState => {
  const found = states.get(c.req.raw)
  if (found !== undefined) return found
  const made = newState(c)
  states.set(c.req.raw, made)
  return made
}

/** Mark the request answered with `status` in its handler's place. Only the first answer counts. */
export const markAnswered = (c: Context, status: number): void => {
  const { controller } = stateOf(c)
  if (controller.signal.aborted) return
  const answered: AnsweredInstead = {
    method: c.req.method,
    route: loggedRequestPath(c.req.raw, c.req.path),
    status,
  }
  controller.abort(answered)
}

/** The request's answered signal: aborted once a deadline answered it in its handler's place. */
export const answeredSignalOf = (c: Context): AbortSignal => stateOf(c).controller.signal

/** The request's answered signal as its writes read it (`WriteContext.answered`). */
export const answeredWatchOf = (c: Context): AnsweredWatch => stateOf(c).watch
