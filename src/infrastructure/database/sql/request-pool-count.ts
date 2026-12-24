/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { SQL } from 'bun'

/**
 * The statements in flight on a server's PostgreSQL request pool
 * (`drizzle/db-bun.ts` builds it), counted so `db_pool_waiting` can say how
 * many are sent beyond its connections. Counting changes nothing about where
 * a statement goes or when: the pool is the driver's own, and its statements
 * wait for a connection in the order they arrive, saves among them.
 */

type Callable = (...args: unknown[]) => unknown

/** Whether a call on the client is a tagged-template statement; a helper call (`sql(values)`) is not. */
const isTaggedStatement = (args: readonly unknown[]): boolean => {
  const [strings] = args
  return Array.isArray(strings) && 'raw' in strings
}

/** A driver query: lazy until awaited, its rows askable as arrays, cancellable. */
interface DriverQuery extends PromiseLike<unknown> {
  readonly values: () => PromiseLike<unknown>
  readonly cancel?: () => unknown
}

/**
 * The query `build` makes, or, when the driver throws as it builds it, a
 * query that refuses with that error once sent: a throw never escapes
 * synchronously into the caller's bookkeeping (the request's statement scope,
 * its database time), which would then never close.
 */
const builtOrRefused = (build: () => DriverQuery): DriverQuery => {
  try {
    return build()
  } catch (cause) {
    const refused = (): Promise<never> => Promise.reject(cause)
    return {
      then: (onFulfilled, onRejected) => refused().then(onFulfilled, onRejected),
      values: refused,
    }
  }
}

/** `connection`, uncounted from `flights` once, when it is released. */
const releasedOnce = (connection: object, flights: { count: number }): object => {
  const released = { done: false }
  return new Proxy(connection, {
    get(target, property): unknown {
      const value: unknown = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      if (property !== 'release') return (value as Callable).bind(target)
      return (...args: unknown[]) => {
        if (!released.done) flights.count -= 1
        released.done = true
        return (value as Callable).apply(target, args)
      }
    },
  })
}

/** A connection `reserving` asks for: busy from the ask until it is released. */
const held = (reserving: unknown, flights: { count: number }): Promise<unknown> => {
  flights.count += 1
  return Promise.resolve(reserving).then(
    (connection) => releasedOnce(connection as object, flights),
    (cause: unknown) => {
      flights.count -= 1
      throw cause
    }
  )
}

/** A pool, and how many of its statements and transactions are in flight now. */
export interface CountedPool {
  readonly client: SQL
  /** Statements sent and not yet answered, and transactions begun and not yet ended. */
  readonly inFlight: () => number
}

/**
 * `client`, counting what is in flight on it: a statement from when it is
 * sent (first awaited) until it has answered, a transaction from its `BEGIN`
 * until it has ended. A driver that throws as it builds or sends never leaves
 * one counted, and its throw arrives as the statement's refusal. A connection
 * held by `reserve` (the one the server keeps for its words) counts from the
 * ask until it is released.
 */
export const countInFlight = (client: SQL): CountedPool => {
  const flights = { count: 0 }
  const settle = (sent: () => PromiseLike<unknown>): Promise<unknown> => {
    flights.count += 1
    try {
      return Promise.resolve(sent()).finally(() => {
        flights.count -= 1
      })
    } catch (cause) {
      flights.count -= 1
      return Promise.reject(cause)
    }
  }
  const counted = (query: DriverQuery): DriverQuery => {
    const memo: { rows?: Promise<unknown>; values?: Promise<unknown> } = {}
    const rows = (): Promise<unknown> => (memo.rows ??= settle(() => query))
    return {
      then: (onFulfilled, onRejected) => rows().then(onFulfilled, onRejected),
      values: () => (memo.values ??= settle(() => query.values())),
      cancel: () => query.cancel?.(),
    }
  }
  const proxy = new Proxy(client, {
    get(target, property): unknown {
      const value: unknown = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      const member = value as Callable
      if (property === 'unsafe') {
        return (statement: string, parameters?: unknown[]) =>
          counted(builtOrRefused(() => target.unsafe(statement, parameters) as DriverQuery))
      }
      if (property === 'begin' || property === 'transaction') {
        return (...args: unknown[]) => settle(() => member.apply(target, args) as Promise<unknown>)
      }
      if (property === 'reserve')
        return (...args: unknown[]) => held(member.apply(target, args), flights)
      return member.bind(target)
    },
    apply(target, _self, args: unknown[]): unknown {
      const call = (): DriverQuery => Reflect.apply(target, target, args) as DriverQuery
      // A helper call (`sql(values)`) builds a fragment and sends nothing.
      return isTaggedStatement(args) ? counted(builtOrRefused(call)) : call()
    },
  })
  return { client: proxy, inFlight: () => flights.count }
}
