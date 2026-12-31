/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The request Bun received, behind the one the app is handed.
 *
 * The listener hands the app a rebuilt request in two cases: one that sent no
 * `Host` is rebuilt on the listener's address (`bun-listener.ts`), and one
 * with a body has it passed through the idle guard's watch
 * (`request-body-watch.ts`). Bun knows only the request it created: its
 * `requestIP`, `timeout` and `upgrade` answer nothing, or do nothing, for a
 * rebuilt one. So every rebuild is recorded here against its source, and the
 * server the app is handed ({@link serverAnsweringOriginals}) answers those
 * three for the request Bun received: a request with a body keeps its
 * client address, and a route's own connection time reaches its socket.
 */

const sources = new WeakMap<Request, Request>()

/** Record that `rebuilt` stands for `source`; `rebuilt` is returned as is. */
export const recordRebuiltRequest = (rebuilt: Request, source: Request): Request => {
  if (rebuilt !== source) sources.set(rebuilt, source)
  return rebuilt
}

/** The request Bun received behind `request`, through every rebuild. */
export const originalRequestOf = (request: Request): Request => {
  const source = sources.get(request)
  return source === undefined ? request : originalRequestOf(source)
}

/** The methods of a Bun server that take the request Bun received. */
const REQUEST_METHODS = new Set<PropertyKey>(['requestIP', 'timeout', 'upgrade'])

const answering = new WeakMap<object, object>()

/**
 * `server`, answering `requestIP`, `timeout` and `upgrade` for the request Bun
 * received behind the one they are given; everything else is the server's
 * own. One per server, so a request costs no new object.
 */
export const serverAnsweringOriginals = (server: unknown): unknown => {
  if (typeof server !== 'object' || server === null) return server
  const known = answering.get(server)
  if (known !== undefined) return known
  const proxy = new Proxy(server, {
    get: (target, property) => {
      const value: unknown = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      const method = value as (...args: readonly unknown[]) => unknown
      if (!REQUEST_METHODS.has(property)) return method.bind(target)
      return (request: unknown, ...rest: readonly unknown[]) =>
        method.call(
          target,
          request instanceof Request ? originalRequestOf(request) : request,
          ...rest
        )
    },
  })
  answering.set(server, proxy)
  return proxy
}
