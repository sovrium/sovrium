/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Duration, Effect, Exit, Fiber, Scope } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { DROPPED_WARNING_EVERY_MS, makePostgresForeignWrites } from './foreign-writes-postgres'
import { CONFIRMED_WITHIN_MS } from './foreign-writes-postgres-state'
import { makeServerPresence, whileAlone } from './server-presence'
import { WORD_GIVEN_UP_AFTER_MS } from './server-presence-state'
import { currentWriteGeneration } from './write-generations'
import { readNotificationKey, signedWriteNotice, WRITES_CHANNEL } from './write-notice'
import type { ForeignWritesShape } from '@/application/ports/services/foreign-writes'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * Writes from another process on PostgreSQL, against a real server: the
 * listener of this process hears the notices a CHILD `bun` process sends
 * through the command notifier, as `sovrium seed` does beside a server.
 */

const dockerReachable = postgresContainerGate(
  'foreign-writes-postgres',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const APP = 'pg-foreign-app'

/** The command notifier's module, resolved for the child process. */
const NOTIFIER = new URL('./command-write-notices.ts', import.meta.url).pathname
const GENERATIONS = new URL('./write-generations.ts', import.meta.url).pathname

/**
 * A child process that, as a writing command, "commits" to `tables` (the bump
 * a commit makes through the write generations port), then ends `outcome`.
 */
const commandProcess = (url: string, tables: readonly string[], outcome: 'success' | 'failure') =>
  Bun.spawn(
    [
      process.execPath,
      '-e',
      `import { Effect } from 'effect'
       import { commandWriteNotices } from '${NOTIFIER}'
       import { WriteGenerationsLive } from '${GENERATIONS}'
       import { WriteGenerations } from '@/application/ports/services/write-context'
       const program = Effect.scoped(Effect.gen(function* () {
         const notifying = yield* commandWriteNotices
         if (!notifying) return yield* Effect.die(new Error('the notifier did not start'))
         yield* (yield* WriteGenerations).bump('${APP}', ${JSON.stringify(tables)})
         if ('${outcome}' === 'failure') return yield* Effect.fail('refused')
       })).pipe(Effect.provide(WriteGenerationsLive))
       const exit = await Effect.runPromiseExit(program)
       process.exit(exit._tag === 'Success' ? 0 : 3)`,
    ],
    {
      cwd: new URL('../../../../', import.meta.url).pathname,
      env: { ...process.env, DATABASE_URL: url },
      stdout: 'inherit',
      stderr: 'inherit',
    }
  )

/**
 * A child process running a write phase as a writing command, which bumps
 * `tables` (one commit), says `ready`, then waits to be stopped between two
 * tables. It ends with the stop's exit code, or 0 when nothing stopped it.
 */
const stoppableCommand = (url: string, tables: readonly string[]) =>
  Bun.spawn(
    [
      process.execPath,
      '-e',
      `import { Effect } from 'effect'
       import { asWritingCommand } from '@/cli/commands/seed/writing-command'
       import { WriteGenerationsLive } from '${GENERATIONS}'
       import { WriteGenerations } from '@/application/ports/services/write-context'
       const bump = Effect.gen(function* () {
         yield* (yield* WriteGenerations).bump('${APP}', ${JSON.stringify(tables)})
       }).pipe(Effect.provide(WriteGenerationsLive))
       try {
         await asWritingCommand(async (stop) => {
           await Effect.runPromise(bump)
           console.log('ready')
           for (let table = 0; table < 100; table += 1) {
             stop.throwIfAborted()
             await Bun.sleep(50)
           }
         })
         console.log('done')
         process.exit(0)
       } catch (error) {
         process.exit(typeof error?.code === 'number' ? error.code : 1)
       }`,
    ],
    {
      cwd: new URL('../../../../', import.meta.url).pathname,
      env: { ...process.env, DATABASE_URL: url },
      stdout: 'pipe',
      stderr: 'inherit',
    }
  )

/** Wait until `condition` holds, polling every 10 ms; answers how long it took, or fails after `withinMs`. */
const within = async (withinMs: number, condition: () => boolean | Promise<boolean>) => {
  const started = performance.now()
  while (!(await condition())) {
    if (performance.now() - started > withinMs) throw new Error(`not within ${String(withinMs)} ms`)
    await Bun.sleep(10)
  }
  return performance.now() - started
}

const generation = (table: string) => currentWriteGeneration(APP, table)

const verdict = (foreign: Pick<ForeignWritesShape, 'catchUp'>) => Effect.runPromise(foreign.catchUp)

describe.skipIf(!dockerReachable)('foreign writes on PostgreSQL', () => {
  const state: {
    container?: StartedPostgreSqlContainer
    url: string
    pool?: SQL
    listener?: SQL
    scope?: Scope.Closeable
    foreign?: ForeignWritesShape
    /**
     * How the heartbeat's statements answer: `answering`; `paused`, as a paused
     * PostgreSQL does (held, then answered on its return); or `stuck`, as a
     * half-open connection does (never answered at all).
     */
    mode: 'answering' | 'paused' | 'stuck'
    /** The statements a pause holds, answered when it ends. */
    held: (() => void)[]
    /** How many statements the heartbeat has made, and which one got stuck. */
    notifies: number
    stuckAt?: number
    /** How many times the driver called `onlisten`, by channel: at each subscription and reconnection. */
    onlisten: Map<string, number>
  } = { url: '', mode: 'answering', held: [], notifies: 0, onlisten: new Map() }
  /** End a pause or a stuck spell: what a pause held is answered now; a stuck statement never is. */
  const resume = () => {
    state.mode = 'answering'
    const held = state.held
    state.held = []
    held.forEach((answer) => answer())
  }
  const foreign = (): ForeignWritesShape => {
    if (state.foreign === undefined) throw new Error('the listener is built')
    return state.foreign
  }
  const pool = (): SQL => {
    if (state.pool === undefined) throw new Error('the pool is open')
    return state.pool
  }
  beforeAll(async () => {
    state.container = await startPostgresTestContainer()
    state.url = state.container.getConnectionUri()
    state.pool = new SQL(state.url, { max: 2 })
    await state.pool.unsafe('CREATE SCHEMA IF NOT EXISTS system')
    state.listener = new SQL(state.url)
    const real = state.pool
    // The heartbeat goes through this pool; `mode` makes it stop answering.
    const notify = (channel: string, payload?: string): Promise<void> => {
      state.notifies += 1
      if (state.mode === 'answering') return real.notify(channel, payload)
      if (state.mode === 'stuck') {
        state.stuckAt ??= state.notifies
        return new Promise<void>(() => undefined)
      }
      return new Promise<void>((resolve, reject) => {
        state.held = [...state.held, () => void real.notify(channel, payload).then(resolve, reject)]
      })
    }
    const heartbeatPool = new Proxy(real, {
      get: (target, prop) => (prop === 'notify' ? notify : Reflect.get(target, prop)),
    })
    state.scope = Scope.makeUnsafe()
    const driver = state.listener
    // The real driver's `listen`, each `onlisten` it calls counted.
    const listener: Pick<SQL, 'listen'> = {
      listen: (channel, handler, onlisten) =>
        driver.listen(channel, handler, () => {
          state.onlisten.set(channel, (state.onlisten.get(channel) ?? 0) + 1)
          onlisten?.()
        }),
    }
    // As a server builds it: the listener, and the word that carries its heartbeat.
    state.foreign = await Effect.runPromise(
      Scope.provide(state.scope)(
        Effect.gen(function* () {
          const { writes, heartbeat } = yield* makePostgresForeignWrites({
            listener,
            pool: heartbeatPool,
          })
          const presence = yield* makeServerPresence({ listener, pool: heartbeatPool, heartbeat })
          return whileAlone(presence, writes)
        })
      )
    )
    await within(3000, async () => (await verdict(foreign())) === 'current')
  }, 120_000)

  afterAll(async () => {
    if (state.scope !== undefined) await Effect.runPromise(Scope.close(state.scope, Exit.void))
    await state.listener?.close()
    await state.pool?.close()
    await state.container?.stop()
  })

  test('a command in another process moves exactly the tables it wrote, within one second', async () => {
    const orders = generation('pg_orders')
    const other = generation('pg_untouched')
    const started = performance.now()
    const command = commandProcess(state.url, ['pg_orders'], 'success')
    expect(await command.exited).toBe(0)
    const tookMs = await within(1000, () => generation('pg_orders') > orders)
    expect(performance.now() - started).toBeGreaterThan(tookMs)
    // A second process's notices never moved a table it did not name.
    expect(generation('pg_untouched')).toBe(other)
    expect(await verdict(foreign())).toBe('current')
  }, 30_000)

  test('a command that failed closes with `all`: every table moves', async () => {
    const other = generation('pg_untouched_by_the_failure')
    const command = commandProcess(state.url, ['pg_failed'], 'failure')
    expect(await command.exited).toBe(3)
    await within(1000, () => generation('pg_untouched_by_the_failure') > other)
  }, 30_000)

  test('a command stopped by a signal it handles stops between tables, says every table moved, and exits with the signal', async () => {
    const other = generation('pg_untouched_by_the_stop')
    const command = stoppableCommand(state.url, ['pg_stopped'])
    const reader = command.stdout.getReader()
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toContain('ready')
    command.kill('SIGINT')
    expect(await command.exited).toBe(130)
    const rest = await new Response(
      new ReadableStream({
        start: async (controller) => {
          for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
            controller.enqueue(chunk.value)
          }
          controller.close()
        },
      })
    ).text()
    // No success line, and its closing notice moved every table.
    expect(rest).not.toContain('done')
    await within(1000, () => generation('pg_untouched_by_the_stop') > other)
  }, 30_000)

  test('an unsigned notice, or one signed under another key, moves nothing', async () => {
    const before = generation('pg_forged')
    const untouched = generation('pg_forged_canary')
    await pool().notify(WRITES_CHANNEL, JSON.stringify({ t: ['pg_forged'] }))
    await pool().notify(WRITES_CHANNEL, JSON.stringify({ all: true }))
    const { freshNotificationKey, notificationKeyOf } =
      await import('@/infrastructure/database/notification-signature')
    const otherKey = notificationKeyOf(freshNotificationKey())
    if (otherKey === undefined) throw new Error('a fresh key reads back')
    await pool().notify(WRITES_CHANNEL, signedWriteNotice(otherKey, ['pg_forged']) ?? '')
    // A signed notice sent after them is the marker that they were all delivered.
    const key = await Effect.runPromise(readNotificationKey(pool()))
    await pool().notify(WRITES_CHANNEL, signedWriteNotice(key, ['pg_forged_marker']) ?? '')
    await within(1000, () => generation('pg_forged_marker') > before)
    expect(generation('pg_forged')).toBe(before)
    expect(generation('pg_forged_canary')).toBe(untouched)
  }, 30_000)

  test('a listener whose backend was terminated reads live, then moves every table on its return', async () => {
    const untouched = generation('pg_after_reconnect')
    const listened = state.onlisten.get(WRITES_CHANNEL) ?? 0
    expect(listened).toBeGreaterThan(0)
    await pool().unsafe(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
        WHERE query ILIKE 'LISTEN%' AND pid <> pg_backend_pid()`
    )
    // Back within a second: re-subscribed, a heartbeat came back, every table moved once.
    await within(3000, () => generation('pg_after_reconnect') > untouched)
    await within(1000, async () => (await verdict(foreign())) === 'current')
    // The driver reported the new connection: a lost notice is never hidden by an upgrade
    // that stops calling `onlisten`, since a late heartbeat alone no longer moves anything.
    expect(state.onlisten.get(WRITES_CHANNEL) ?? 0).toBeGreaterThan(listened)
  }, 30_000)

  test('a server that stops answering: the heartbeat alone turns trust off within one second', async () => {
    expect(await verdict(foreign())).toBe('current')
    const untouched = generation('pg_after_pause')
    state.mode = 'paused'
    try {
      const tookMs = await within(1000, async () => (await verdict(foreign())) === 'unknown')
      expect(tookMs).toBeLessThanOrEqual(1000)
      expect(CONFIRMED_WITHIN_MS).toBeLessThan(1000)
    } finally {
      resume()
    }
    // On resume its held heartbeat comes back late, in order: nothing moves, and trust
    // returns with the first heartbeat sent within the window.
    await within(3000, async () => (await verdict(foreign())) === 'current')
    expect(generation('pg_after_pause')).toBe(untouched)
  }, 30_000)

  test('a word stuck on a half-open connection: trust goes off, never comes back while it is out, and returns once it is given up', async () => {
    await within(3000, async () => (await verdict(foreign())) === 'current')
    const untouched = generation('pg_after_stuck_word')
    state.stuckAt = undefined
    state.mode = 'stuck'
    try {
      // Off within one second, with a word stuck: not a passing gap between two words.
      const tookMs = await within(
        1000,
        async () => state.stuckAt !== undefined && (await verdict(foreign())) === 'unknown'
      )
      expect(tookMs).toBeLessThanOrEqual(1000)
    } finally {
      resume()
    }
    const stuckAt = state.stuckAt
    if (stuckAt === undefined) throw new Error('a word got stuck')
    // One word at a time: the next statement is made only once the stuck one is given up.
    const stillOut = () => state.notifies === stuckAt
    const samples = { whileOut: 0 }
    // Trusted again within two seconds of the word being given up, counted from the resume.
    await within(WORD_GIVEN_UP_AFTER_MS + 2000, async () => {
      const outBefore = stillOut()
      const answer = await verdict(foreign())
      if (outBefore && stillOut()) {
        samples.whileOut += 1
        expect(answer).not.toBe('current')
      }
      return answer === 'current'
    })
    expect(samples.whileOut).toBeGreaterThan(0)
    expect(generation('pg_after_stuck_word')).toBeGreaterThan(untouched)
  }, 30_000)
})

describe('a write listener that cannot open', () => {
  test('warns once without the URL, answers unknown, and retries at most once per pause', async () => {
    const failure = new Error(
      'too many connections for role "app" at postgres://app:s3cret@db.internal:5432/app'
    )
    const calls = { key: 0 }
    // The key read is the subscription's first statement: refused as the connection is.
    const pool = {
      unsafe: () => {
        calls.key += 1
        return Promise.reject(failure)
      },
      notify: () => Promise.resolve(),
    } as unknown as SQL
    const listener = { listen: () => Promise.reject(failure) } as unknown as Pick<SQL, 'listen'>
    const clock = { now: 0 }
    const warnings: string[] = []
    const scope = Scope.makeUnsafe()
    try {
      const listening = await Effect.runPromise(
        Scope.provide(scope)(
          makePostgresForeignWrites({
            listener,
            pool,
            now: () => clock.now,
            resubscribeAfterMs: 30_000,
            warn: (message) => warnings.push(message),
          })
        )
      )
      const beat = () => Effect.runPromise(listening.heartbeat.next)
      // Several heartbeats inside the pause: no second attempt, no second warning, no number.
      expect([await beat(), await beat(), await beat()]).toEqual([undefined, undefined, undefined])
      expect(calls.key).toBe(1)
      expect(await verdict(listening.writes)).toBe('unknown')
      expect(warnings).toEqual([
        'The connection that hears what other processes write could not open (too many connections for role "app" at <url>): this server reads every answer from the database until it does.',
      ])
      // Once the pause is over, the next heartbeat tries again; the warning is not repeated.
      clock.now = 30_001
      await beat()
      expect(calls.key).toBe(2)
      await beat()
      expect(calls.key).toBe(2)
      expect(warnings).toHaveLength(1)
      expect(await verdict(listening.writes)).toBe('unknown')
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void))
    }
  })

  test('a subscription given up on that lands late counts nothing toward the write channel being listened on', async () => {
    const { freshNotificationKey } =
      await import('@/infrastructure/database/notification-signature')
    const key = freshNotificationKey()
    const pool = { unsafe: () => Promise.resolve([key]) } as unknown as SQL
    const attempts = { count: 0 }
    // The first `LISTEN` answers past the second a subscription may take; the next at once.
    const listener = {
      listen: (_channel: string, _handler: (payload: string) => void, onlisten?: () => void) => {
        attempts.count += 1
        const landed = () => {
          onlisten?.()
          return { unlisten: () => Promise.resolve() }
        }
        return attempts.count === 1 ? Bun.sleep(1200).then(landed) : Promise.resolve(landed())
      },
    } as unknown as Pick<SQL, 'listen'>
    const clock = { now: 0 }
    const scope = Scope.makeUnsafe()
    try {
      const { writes, heartbeat } = await Effect.runPromise(
        Scope.provide(scope)(
          makePostgresForeignWrites({
            listener,
            pool,
            now: () => clock.now,
            wallNow: () => clock.now,
            resubscribeAfterMs: 0,
            warn: () => undefined,
          })
        )
      )
      // The server's word channel is listened on; the given-up subscription lands after.
      heartbeat.listened()
      await Bun.sleep(400)
      expect(attempts.count).toBe(1)
      // The next heartbeat subscribes again, and its proof is heard.
      const first = await Effect.runPromise(heartbeat.next)
      expect(first).toBe(1)
      heartbeat.returned(1)
      expect(await verdict(writes)).toBe('current')
      // A reconnection where only the word channel was listened on again: nothing is
      // trusted until the write notices' channel is too.
      heartbeat.listened()
      const second = await Effect.runPromise(heartbeat.next)
      expect(second).toBe(2)
      heartbeat.returned(2)
      expect(await verdict(writes)).toBe('unknown')
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void))
    }
  })
})

/**
 * A listener over hand-held handles: what it is told, when, and on which
 * clocks. Nothing reaches a database; the test delivers each notice itself.
 */
const handHeldListener = async () => {
  const { freshNotificationKey } = await import('@/infrastructure/database/notification-signature')
  const key = freshNotificationKey()
  const handlers = new Map<string, (payload: string) => void>()
  const onlistens = new Map<string, () => void>()
  const pool = { unsafe: () => Promise.resolve([key]) } as unknown as SQL
  // As `bun:sql` does: `onlisten` runs once the channel is listened on, and again at each reconnection.
  const listener = {
    listen: (channel: string, handler: (payload: string) => void, onlisten?: () => void) => {
      handlers.set(channel, handler)
      if (onlisten !== undefined) onlistens.set(channel, onlisten)
      onlisten?.()
      return Promise.resolve({ unlisten: () => Promise.resolve() })
    },
  } as unknown as Pick<SQL, 'listen'>
  const clock = { mono: 10_000, wall: 1_700_000_000_000 }
  const warnings: string[] = []
  const scope = Scope.makeUnsafe()
  const { writes, heartbeat } = await Effect.runPromise(
    Scope.provide(scope)(
      makePostgresForeignWrites({
        listener,
        pool,
        now: () => clock.mono,
        wallNow: () => clock.wall,
        warn: (message) => warnings.push(message),
      })
    )
  )
  return {
    foreign: writes,
    clock,
    warnings,
    /** Take the number the next word carries, as the server does before it says it. */
    send: () => Effect.runPromise(heartbeat.next),
    /** The word carrying `number` came back to the listener. */
    hear: (number: number) => heartbeat.returned(number),
    unsigned: (payload: string) => handlers.get(WRITES_CHANNEL)?.(payload),
    /** The channel the heartbeat rides was listened on (its subscription, or a reconnection). */
    heartbeatListened: () => heartbeat.listened(),
    /** The driver reconnected and listened on `channel` again. */
    relisten: (channel: string) => onlistens.get(channel)?.(),
    /** Both clocks move on by `ms`. */
    pass: (ms: number) => {
      clock.mono += ms
      clock.wall += ms
    },
    /** The verdict, waited for at most `ms` while only the proof is old, in a fiber of its own. */
    within: (ms: number) => Effect.runFork(writes.catchUpWithin(Duration.millis(ms))),
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  }
}

/** A table no write ever touches: only a move of every table moves it. */
const NEVER_WRITTEN = 'pg_never_written_by_anyone'

describe('what a heartbeat proves', () => {
  test('it confirms the listener from the moment it was SENT, not from when it came back', async () => {
    const held = await handHeldListener()
    try {
      expect(await held.send()).toBe(1)
      // Heartbeat 1 left at mono 10,000 and comes back 600 ms later.
      held.clock.mono += 600
      held.clock.wall += 600
      held.hear(1)
      expect(await verdict(held.foreign)).toBe('current')
      // 800 ms after it was SENT: the notices committed since may still be on their way.
      held.clock.mono += 200
      held.clock.wall += 200
      expect(await verdict(held.foreign)).toBe('unknown')
    } finally {
      await held.close()
    }
  })

  test('a machine that slept is not trusted on the monotonic clock alone', async () => {
    const held = await handHeldListener()
    try {
      await held.send()
      held.hear(1)
      expect(await verdict(held.foreign)).toBe('current')
      // The monotonic clock stood still while the machine slept; the wall clock did not.
      held.clock.wall += 60_000
      expect(await verdict(held.foreign)).toBe('unknown')
      // A wall clock set back is no proof of recency either.
      held.clock.wall -= 120_000
      expect(await verdict(held.foreign)).toBe('unknown')
    } finally {
      await held.close()
    }
  })

  test('a heartbeat that never came back while a later one did moves every table', async () => {
    const held = await handHeldListener()
    try {
      expect([await held.send(), await held.send(), await held.send()]).toEqual([1, 2, 3])
      held.hear(1)
      const before = currentWriteGeneration(APP, 'pg_never_written')
      held.hear(3)
      expect(currentWriteGeneration(APP, 'pg_never_written')).toBeGreaterThan(before)
      expect(await verdict(held.foreign)).toBe('current')
    } finally {
      await held.close()
    }
  })

  test('a late, in-order heartbeat moves nothing', async () => {
    const held = await handHeldListener()
    try {
      expect(await held.send()).toBe(1)
      held.hear(1)
      expect(await verdict(held.foreign)).toBe('current')
      const before = currentWriteGeneration(APP, NEVER_WRITTEN)
      // Heartbeat 2 leaves, then the process is not scheduled for 1.5 s: it comes back late.
      expect(await held.send()).toBe(2)
      held.pass(1500)
      expect(await verdict(held.foreign)).toBe('unknown')
      held.hear(2)
      expect(currentWriteGeneration(APP, NEVER_WRITTEN)).toBe(before)
      // Its proof is as old as its send: trust waits for one sent within the window.
      expect(await verdict(held.foreign)).toBe('unknown')
      expect(await held.send()).toBe(3)
      held.pass(5)
      held.hear(3)
      expect(await verdict(held.foreign)).toBe('current')
      expect(currentWriteGeneration(APP, NEVER_WRITTEN)).toBe(before)
    } finally {
      await held.close()
    }
  })

  test('a reconnection reported by onlisten, with nothing skipped and nothing late, moves every table', async () => {
    const held = await handHeldListener()
    try {
      await held.send()
      held.hear(1)
      expect(await held.send()).toBe(2)
      held.relisten(WRITES_CHANNEL)
      // A reconnection pending: nothing kept is trusted until the next heartbeat.
      expect(await verdict(held.foreign)).toBe('unknown')
      const before = currentWriteGeneration(APP, NEVER_WRITTEN)
      held.pass(5)
      held.hear(2)
      expect(currentWriteGeneration(APP, NEVER_WRITTEN)).toBeGreaterThan(before)
      expect(await verdict(held.foreign)).toBe('current')
    } finally {
      await held.close()
    }
  })

  test('a heartbeat heard on a channel listened on again proves nothing until the write notices’ channel is too', async () => {
    const held = await handHeldListener()
    try {
      // As a server starts: both channels listened on once, a heartbeat back.
      held.heartbeatListened()
      await held.send()
      held.hear(1)
      expect(await verdict(held.foreign)).toBe('current')
      // A reconnection where the heartbeat's channel was listened on again and the
      // write notices' was not (its LISTEN failed, retried later by the driver).
      held.heartbeatListened()
      await held.send()
      held.pass(5)
      held.hear(2)
      expect(await verdict(held.foreign)).toBe('unknown')
      expect(await Effect.runPromise(Fiber.join(held.within(5000)))).toBe('unknown')
      // The driver's retry listens on the write notices' channel: every table moves
      // with the next heartbeat, then the listener is trusted again.
      held.relisten(WRITES_CHANNEL)
      const before = currentWriteGeneration(APP, NEVER_WRITTEN)
      await held.send()
      held.hear(3)
      expect(currentWriteGeneration(APP, NEVER_WRITTEN)).toBeGreaterThan(before)
      expect(await verdict(held.foreign)).toBe('current')
    } finally {
      await held.close()
    }
  })

  test('the first proof after the subscription moves every table: what was committed before it was not heard', async () => {
    const held = await handHeldListener()
    try {
      const before = currentWriteGeneration(APP, NEVER_WRITTEN)
      await held.send()
      held.hear(1)
      expect(currentWriteGeneration(APP, NEVER_WRITTEN)).toBeGreaterThan(before)
    } finally {
      await held.close()
    }
  })

  test('waiting for a verdict: answered current once a heartbeat sent within the window comes back', async () => {
    const held = await handHeldListener()
    try {
      await held.send()
      held.hear(1)
      held.pass(1500)
      const waiting = held.within(1000)
      await Bun.sleep(5)
      // A heartbeat that is itself old ends no wait.
      expect(await held.send()).toBe(2)
      held.pass(800)
      held.hear(2)
      await Bun.sleep(5)
      expect(await held.send()).toBe(3)
      held.hear(3)
      expect(await Effect.runPromise(Fiber.join(waiting))).toBe('current')
    } finally {
      await held.close()
    }
  })

  test('waiting for a verdict ends at its bound, unknown, and leaves nothing waiting behind', async () => {
    const held = await handHeldListener()
    try {
      await held.send()
      held.hear(1)
      held.pass(1500)
      const started = performance.now()
      expect(await Effect.runPromise(Fiber.join(held.within(60)))).toBe('unknown')
      expect(performance.now() - started).toBeLessThan(1000)
      // A heartbeat after the wait gave up wakes nothing, and trust returns as always.
      await held.send()
      held.hear(2)
      expect(await verdict(held.foreign)).toBe('current')
    } finally {
      await held.close()
    }
  })

  test('nothing waits for any other unknown: a reconnection pending, or no proof yet', async () => {
    const held = await handHeldListener()
    try {
      // Never confirmed: answered at once.
      const started = performance.now()
      expect(await Effect.runPromise(Fiber.join(held.within(5000)))).toBe('unknown')
      await held.send()
      held.hear(1)
      held.pass(1500)
      held.relisten(WRITES_CHANNEL)
      expect(await Effect.runPromise(Fiber.join(held.within(5000)))).toBe('unknown')
      expect(performance.now() - started).toBeLessThan(1000)
    } finally {
      await held.close()
    }
  })

  test('a number this process never sent confirms nothing', async () => {
    const held = await handHeldListener()
    try {
      await held.send()
      held.hear(1_000_000)
      held.hear(0)
      expect(await verdict(held.foreign)).toBe('unknown')
    } finally {
      await held.close()
    }
  })

  test('unsigned notices are counted, and told at most once a minute', async () => {
    const held = await handHeldListener()
    try {
      Array.from({ length: 50 }, () => held.unsigned('{"all":true}'))
      expect(held.warnings).toHaveLength(1)
      expect(held.warnings[0]).toContain('dropped 1 notice(s)')
      held.clock.mono += DROPPED_WARNING_EVERY_MS
      held.unsigned('{"all":true}')
      expect(held.warnings).toHaveLength(2)
      expect(held.warnings[1]).toContain('dropped 50 notice(s)')
    } finally {
      await held.close()
    }
  })
})
