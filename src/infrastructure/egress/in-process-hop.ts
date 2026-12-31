/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The hop of a guarded request that never leaves the process: one to the
 * app's own origin, answered by the handler this process serves.
 *
 * `guardedFetch` hands such a hop here instead of judging and sending it, and
 * applies the same redirect rules, hop cap and body cap to its answer as to a
 * network answer. What lives here is the one thing the network path gets from
 * `withFetchTimeout` and an in-process answer does not get for free: a
 * deadline. Past `timeoutMs` the hop rejects with a `TimeoutError` and the
 * request's signal is aborted. No route reads that signal today, so the
 * handler, and a run it started, goes on to completion after nobody waits
 * for it, as a remote server does when a network request times out; a read
 * or fetch handed the signal would stop.
 */

/** Where a request to the app's own origin is answered in this process. @public */
export interface InProcessOrigin {
  readonly isOwn: (url: URL) => boolean
  /**
   * Answer one hop. The deadline is applied around it, and `init.signal` is
   * aborted when it passes: the request handed to the handler carries it.
   */
  readonly send: (url: URL, init: RequestInit) => Promise<Response>
}

/**
 * An in-process answer under the hop's deadline: past it the hop rejects with
 * a `TimeoutError`, as a timed-out network hop does, and the request's signal
 * is aborted with that same error, for whatever in the handler reads it (no
 * route does today). An answer that arrives in time is never aborted afterwards: its
 * body is read under the body deadline, as a network answer's is.
 */
export const inProcessAnswer = (
  inProcess: InProcessOrigin,
  url: URL,
  init: Readonly<Omit<RequestInit, 'signal'>>,
  timeoutMs: number
): Promise<Response> => {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined = undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const timedOut = new DOMException('The operation timed out.', 'TimeoutError')
      // Settle the deadline FIRST: a handler that rejects the moment it sees
      // the abort must not replace the hop's `TimeoutError` with its own error.
      reject(timedOut)
      controller.abort(timedOut)
    }, timeoutMs)
  })
  return Promise.race([
    inProcess.send(url, { ...init, signal: controller.signal }),
    deadline,
  ]).finally(() => clearTimeout(timer))
}
