/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isDbCostCounted } from '@/infrastructure/telemetry/db-query-counter'
import { enter, roomOf, type Room } from './own-write-room'
import { mayChangeKeptRows } from './own-write-statements'
import { abandonableStatement } from './statement-abandonment'
import type { SQL } from 'bun'

/**
 * The one door every write of a server passes before it leaves for PostgreSQL.
 *
 * A server that shares its database with others takes a write only while the
 * others know it is there (`server/cache/server-presence.ts`). That rule is
 * applied HERE, on the client every statement of the process is sent through,
 * and not in the code that writes: a request, a function endpoint, a schedule,
 * a background sweep and a write nobody has written yet all reach the database
 * through this client, so none of them can leave it out.
 *
 *  - A statement sent on its own that may change what a server keeps waits
 *    for the admission, then is sent.
 *  - A transaction is opened and run as written; when one of its statements
 *    may change what a server keeps, the admission is asked once its body has
 *    returned, **before the commit is sent**. A transaction that is refused
 *    is rolled back.
 *
 * While the server is speaking the admission answers at once and nothing here
 * sends a statement or waits. With no admission installed (SQLite, a command,
 * a unit test, a server before its runtime is built) the client behaves as the
 * driver's own.
 *
 * An admission is installed for the pool its server speaks through, and asks
 * only the writes sent over THAT pool. A client built over another pool is
 * not that server's: the boot of the next server in the same process (a
 * watcher restart, an in-process test harness) writes through its own fresh
 * pool while the outgoing server may still be stopping, and that outgoing
 * server, whose pool is retired, can never let a write leave. Its admission
 * gating the newcomer's boot would refuse every startup write once its words
 * had failed long enough (a seeded connection, the boot ledger, the boot
 * sweeps), so it does not: the newcomer's writes go out as any server's do
 * before its runtime is built, and are asked of its own admission once that
 * is installed.
 *
 * Which statements may change what a server keeps is told by
 * `own-write-statements.ts`.
 */

/** What the gate asks before a write leaves. Installed by a server's runtime. */
export interface OwnWriteAdmission {
  /** Whether a write may leave at this instant, with nothing to wait for. */
  readonly open: () => boolean
  /** Wait until a write may leave; `false` when it may not, and must not be sent. */
  readonly admit: () => Promise<boolean>
  /** A statement of a request or of a run reached the database: the server is being called. */
  readonly called: () => void
  /**
   * A write is on its way to the database: the server goes on saying it is
   * there until the function answered is called, however long the write takes.
   */
  readonly holding: () => () => void
  /**
   * A transaction is about to hold a connection: keep one for the server's
   * words until the function answered is called, so they never wait for a
   * connection a transaction holds. Resolves once one is kept, or to
   * `undefined` when the pool has none to spare. Absent: none is ever kept.
   */
  readonly keepVoice?: () => Promise<(() => void) | undefined>
}

/** An installed admission, and the pool whose writes it asks (every pool's when absent). */
interface Installed {
  readonly admission: OwnWriteAdmission
  readonly pool: object | undefined
}

const state: { installed: Installed | undefined } = { installed: undefined }

/**
 * Install the admission the writes sent over `pool` are asked from now on, and
 * answer the function that removes THAT admission. `pool` is the driver handle
 * {@link gateOwnWrites} was given; without one, the writes of every pool of the
 * process are asked of it.
 */
export const installOwnWriteAdmission = (
  admission: OwnWriteAdmission,
  pool?: object
): (() => void) => {
  const entry: Installed = { admission, pool }
  state.installed = entry
  return () => {
    if (state.installed === entry) state.installed = undefined
  }
}

/** The admission the writes sent over `pool` are asked, if any. */
const admissionOf = (pool: object): OwnWriteAdmission | undefined => {
  const { installed } = state
  if (installed === undefined) return undefined
  return installed.pool === undefined || installed.pool === pool ? installed.admission : undefined
}

/** One gated pool: the driver handle it was built over and its room. */
interface Pool {
  readonly root: object
  readonly room: Room
}

/** What a write that could not be taken is told. */
export const WRITE_NOT_TAKEN_MESSAGE =
  'The server is waiting on its database and cannot take a write yet. Try again shortly.'

/** A write this server could not take: its words did not go out in time. */
export class OwnWriteRefusedError extends Error {
  override readonly name = 'OwnWriteRefusedError'
  constructor() {
    super(WRITE_NOT_TAKEN_MESSAGE)
  }
}

/** What the statements of one transaction have said so far. */
interface TransactionScope {
  /** Whether a statement of it may change what a server keeps. */
  wrote: boolean
  /** Whether a statement of it changed a row, the engine's own included: nothing of it is cancelled after. */
  writing?: boolean
  /** Ends the hold its first such statement took on the server's speaking. */
  release?: (() => void) | undefined
}

/** Where a handle's statements go: its pool, and its transaction when it is one. */
interface Gate {
  readonly pool: Pool
  readonly scope?: TransactionScope | undefined
}

/** A transaction of a pool of one that reached its connection after the admission shut: it ends unbegun. */
class NotYetAdmitted extends Error {
  override readonly name = 'NotYetAdmitted'
}

/**
 * Wait for the admission, and refuse the write when it may not leave; answer
 * the admission that let it, if any. A server whose admission is withdrawn
 * while the write waited (it stopped, and another may have started in the
 * same process) does not refuse it: the write asks the one installed now.
 */
const admitted = async (
  admission: OwnWriteAdmission | undefined,
  pool: Pool
): Promise<OwnWriteAdmission | undefined> => {
  if (admission === undefined || admission.open()) return admission
  if (await admission.admit()) return admission
  const now = admissionOf(pool.root)
  if (now !== admission) return admitted(now, pool)
  throw new OwnWriteRefusedError()
}

/** A driver query: a lazy promise whose rows may be asked as arrays. */
interface RunnableQuery extends PromiseLike<unknown> {
  readonly values: () => PromiseLike<unknown>
}

/**
 * `run`'s query, sent only once the admission has let it leave, the server
 * speaking until it has answered. Lazy like a driver query: nothing is asked
 * or sent until it is first awaited.
 */
const afterAdmission = (admission: OwnWriteAdmission, run: () => RunnableQuery, pool: Pool) => {
  const memo: { rows?: Promise<unknown>; values?: Promise<unknown> } = {}
  const held = async <A>(send: () => PromiseLike<A>): Promise<A> => {
    const release = (await admitted(admission, pool))?.holding() ?? (() => undefined)
    try {
      return await send()
    } finally {
      release()
    }
  }
  const rows = (): Promise<unknown> => (memo.rows ??= held(() => run()))
  return {
    values: () => (memo.values ??= held(() => run().values())),
    then: <A, B>(
      onFulfilled?: ((value: unknown) => A | PromiseLike<A>) | null,
      onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null
    ) => rows().then(onFulfilled, onRejected),
    catch: <B>(onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null) =>
      rows().catch(onRejected),
    finally: (onFinally?: (() => void) | null) => rows().finally(onFinally),
  }
}

/**
 * Send one statement: at once when it cannot change what is kept or when it
 * is part of a transaction (asked before its commit); after the admission
 * otherwise, which answers at once while the server is speaking.
 */
const sendStatement = (statement: string, build: () => RunnableQuery, gate: Gate): unknown => {
  const { pool, scope } = gate
  // Under its request's statement scope: a read of a request nobody waits for is stopped.
  const run = abandonableStatement(statement, build, scope)
  const admission = admissionOf(pool.root)
  if (admission === undefined) return run()
  if (isDbCostCounted()) admission.called()
  if (scope?.wrote === true) return run()
  if (!mayChangeKeptRows(statement)) return run()
  if (scope !== undefined) {
    scope.wrote = true
    scope.release = admission.holding()
    return run()
  }
  return afterAdmission(admission, run, pool)
}

type Callable = (...args: unknown[]) => unknown

/** `args` with their last function replaced by `wrap` of it. */
const withBody = (args: readonly unknown[], wrap: (body: Callable) => Callable): unknown[] => {
  const index = args.findLastIndex((arg) => typeof arg === 'function')
  return args.map((arg, position) => (position === index ? wrap(arg as Callable) : arg))
}

/**
 * Whether a transaction holding the only connection of its pool may commit:
 * the admission is open now. No word can go out while it holds that
 * connection, so it is not waited for.
 */
const admittedAtOnce = (admission: OwnWriteAdmission | undefined): void => {
  if (admission !== undefined && !admission.open()) throw new OwnWriteRefusedError()
}

/** The access mode a driver `begin` was given: `begin('read only', body)`. */
const READ_ONLY_MODE = /\bread\s+only\b/i

/**
 * Whether a `begin` was asked for a read-only transaction. Such a transaction
 * can change no row, so it never asks the admission: it holds no place in the
 * room and keeps no connection for the server's words, however long it runs.
 */
const beginsReadOnly = (args: readonly unknown[]): boolean =>
  typeof args[0] === 'string' && READ_ONLY_MODE.test(args[0])

/**
 * Open a transaction whose body runs on a gated handle once the pool's room
 * has a connection for it, and ask the admission once the body has returned,
 * before the driver sends the commit. A read-only one runs as written.
 */
const openTransaction = async (
  target: object,
  begin: Callable,
  args: readonly unknown[],
  pool: Pool
): Promise<unknown> => {
  if (beginsReadOnly(args)) {
    // Its statements are sent at once: the database refuses any that writes.
    const unasked: TransactionScope = { wrote: true }
    return begin.apply(
      target,
      withBody(
        args,
        (body) =>
          (tx, ...rest) =>
            body(gated(tx as SQL, pool, unasked), ...rest)
      )
    )
  }
  const place = await enter(pool.room, admissionOf(pool.root))
  const scope: TransactionScope = { wrote: false }
  try {
    return await begin.apply(
      target,
      withBody(args, (body) => async (tx, ...rest) => {
        const admission = admissionOf(pool.root)
        // Nothing of it ran yet: it ends, and begins again once a word went out.
        if (place.alone && admission !== undefined && !admission.open()) {
          throw new NotYetAdmitted()
        }
        const result = await body(gated(tx as SQL, pool, scope), ...rest)
        if (!scope.wrote) return result
        if (place.alone) admittedAtOnce(admissionOf(pool.root))
        else await admitted(admissionOf(pool.root), pool)
        return result
      })
    )
  } catch (cause) {
    if (!(cause instanceof NotYetAdmitted)) throw cause
    place.leave()
    await admitted(admissionOf(pool.root), pool)
    return openTransaction(target, begin, args, pool)
  } finally {
    scope.release?.()
    place.leave()
  }
}

/** The handle's members that send nothing, or nothing that may change a row. */
export const PASSES_THROUGH: ReadonlySet<PropertyKey> = new Set([
  'options',
  'array',
  'json',
  'listen',
  'notify',
  'close',
  'end',
  'flush',
  'release',
  'connect',
  'then',
  'name',
  'length',
])

/** The handle's members the gate sends itself. */
export const SENDS_GATED: ReadonlySet<PropertyKey> = new Set([
  'unsafe',
  'begin',
  'transaction',
  'savepoint',
  'reserve',
])

const gatedHandles = new WeakSet<object>()

/** Whether `client` is a handle this module gates. */
export const ownWritesAreGated = (client: unknown): boolean =>
  (typeof client === 'object' || typeof client === 'function') &&
  client !== null &&
  gatedHandles.has(client)

/** The text of a tagged-template call, its values left out. */
const taggedText = (args: readonly unknown[]): string | undefined => {
  const [strings] = args
  return Array.isArray(strings) && 'raw' in strings ? strings.join(' $ ') : undefined
}

const gatedMember = (target: SQL, property: PropertyKey, value: Callable, gate: Gate): unknown => {
  const { pool, scope } = gate
  if (PASSES_THROUGH.has(property) || typeof property === 'symbol') return value.bind(target)
  if (property === 'unsafe') {
    return (statement: string, parameters?: unknown[]) =>
      sendStatement(statement, () => target.unsafe(statement, parameters), gate)
  }
  if (property === 'begin' || property === 'transaction') {
    return (...args: unknown[]) => openTransaction(target, value, args, pool)
  }
  if (property === 'savepoint') {
    // Part of the transaction around it: its statements are that transaction's.
    return (...args: unknown[]) =>
      value.apply(
        target,
        withBody(
          args,
          (body) =>
            (sp, ...rest) =>
              body(gated(sp as SQL, pool, scope), ...rest)
        )
      )
  }
  if (property === 'reserve') {
    return async (...args: unknown[]) => gated((await value.apply(target, args)) as SQL, pool)
  }
  // A member the gate does not know may send anything: it is asked first.
  return async (...args: unknown[]) => {
    await admitted(admissionOf(pool.root), pool)
    return value.apply(target, args)
  }
}

const gated = (client: SQL, pool: Pool, scope?: TransactionScope): SQL => {
  const gate: Gate = { pool, scope }
  const proxy = new Proxy(client, {
    get(target, property): unknown {
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function'
        ? gatedMember(target, property, value as Callable, gate)
        : value
    },
    apply(target, _self, args: unknown[]): unknown {
      const call = (): RunnableQuery => Reflect.apply(target, target, args) as RunnableQuery
      const text = taggedText(args)
      // A helper call (`sql(values)`) builds a fragment and sends nothing.
      return text === undefined ? call() : sendStatement(text, call, gate)
    },
  })
  gatedHandles.add(proxy)
  return proxy
}

/**
 * `client`, every write sent through it asked first of the admission installed
 * for it (or for every pool): the client a server's statements are built over.
 * `connections` is the size of its pool.
 */
export const gateOwnWrites = (client: SQL, connections = Number.POSITIVE_INFINITY): SQL =>
  gated(client, { root: client, room: roomOf(connections) })
