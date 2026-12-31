/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Duration, Effect, Exit, Scope } from 'effect'
import { makeServerPresence, whileAlone } from './server-presence'
import {
  ALONE_AFTER_MS,
  OWN_WORD_WITHIN_MS,
  PRESENCE_EVERY_MS,
  SERVERS_CHANNEL,
  WRITE_WAIT_CEILING_MS,
  WRITE_WAIT_LONGEST_MS,
  type ServerPresenceHandles,
} from './server-presence-state'
import { bumpWriteGenerations, currentWriteGeneration } from './write-generations'
import type { ForeignWritesVerdict } from '@/application/ports/services/foreign-writes'

/**
 * The presence of a server among the servers of its database, over a channel
 * held in memory: what one says, every listener of the channel hears.
 */

type Heard = (payload: string) => void
type Listen = NonNullable<ServerPresenceHandles['listener']>['listen']

/** A database's channel, and the clock every server of the test reads. */
const makeDatabase = () => {
  const listeners = new Set<{ readonly heard: Heard; readonly relisten: () => void }>()
  const clock = { now: 1000 }
  const said: string[] = []
  return {
    clock,
    said,
    /** Deliver `payload` to every listener, whoever said it. */
    deliver: (payload: string) => listeners.forEach((listener) => listener.heard(payload)),
    relistenAll: () => listeners.forEach((listener) => listener.relisten()),
    handlesOf: (id: string, options: { readonly listens: boolean }): ServerPresenceHandles => ({
      id,
      now: () => clock.now,
      wallNow: () => clock.now,
      pool: {
        notify: ((channel: string, payload: string) => {
          if (channel === SERVERS_CHANNEL) {
            said.push(payload)
            listeners.forEach((listener) => listener.heard(payload))
          }
          return Promise.resolve()
        }) as ServerPresenceHandles['pool']['notify'],
      },
      ...(options.listens
        ? {
            listener: {
              listen: ((_channel: string, heard: Heard, relisten: () => void) => {
                const listener = { heard, relisten }
                listeners.add(listener)
                relisten()
                return Promise.resolve({
                  unlisten: () => Promise.resolve(void listeners.delete(listener)),
                })
              }) as unknown as Listen,
            },
          }
        : {}),
    }),
  }
}

/** Start a server's presence in its own scope; `stop` closes it. */
const start = async (handles: ServerPresenceHandles) => {
  const scope = Scope.makeUnsafe()
  const presence = await Effect.runPromise(Scope.provide(makeServerPresence(handles), scope))
  return { presence, stop: () => Effect.runPromise(Scope.close(scope, Exit.void)) }
}

/** Let the presence's own timer run a few times. */
const aFewWords = () => Bun.sleep(600)

/**
 * Let `ms` pass on the test's clock one word at a time, the server saying its
 * words as it goes: a jump with no word in it would read as a server that
 * stopped speaking.
 */
const pass = async (database: { readonly clock: { now: number } }, ms: number) => {
  const steps = Math.ceil(ms / PRESENCE_EVERY_MS)
  const last = ms - (steps - 1) * PRESENCE_EVERY_MS
  await Array.from({ length: steps }, (_, index) => index).reduce(
    (before, index) =>
      before.then(async () => {
        database.clock.now += index === steps - 1 ? last : PRESENCE_EVERY_MS
        await Bun.sleep(PRESENCE_EVERY_MS + 30)
      }),
    Promise.resolve()
  )
}

describe('makeServerPresence', () => {
  test('a server counts as alone once it has heard no other for the whole wait, not before', async () => {
    const database = makeDatabase()
    const server = await start(database.handlesOf('a', { listens: true }))

    expect(server.presence.alone()).toBe(false)
    database.clock.now += ALONE_AFTER_MS - 1
    expect(server.presence.alone()).toBe(false)
    database.clock.now += 1
    await aFewWords()
    // Its own word is not another server's.
    expect(server.presence.alone()).toBe(true)
    await server.stop()
  })

  test('while another server speaks neither is alone, and every table moves when one is heard', async () => {
    const database = makeDatabase()
    const first = await start(database.handlesOf('a', { listens: true }))
    database.clock.now += ALONE_AFTER_MS
    expect(first.presence.alone()).toBe(true)
    const before = currentWriteGeneration('presence-app', 'orders')

    const second = await start(database.handlesOf('b', { listens: true }))
    await aFewWords()
    database.clock.now += ALONE_AFTER_MS
    await aFewWords()

    expect(first.presence.alone()).toBe(false)
    expect(second.presence.alone()).toBe(false)
    expect(currentWriteGeneration('presence-app', 'orders')).toBeGreaterThan(before)

    // The other one gone: alone again after the whole wait, counted from its last word.
    await second.stop()
    expect(first.presence.alone()).toBe(false)
    database.clock.now += ALONE_AFTER_MS
    expect(first.presence.alone()).toBe(true)
    await first.stop()
  })

  test('a server that cannot listen still says it is there, and is never alone', async () => {
    const database = makeDatabase()
    const listening = await start(database.handlesOf('a', { listens: true }))
    database.clock.now += ALONE_AFTER_MS
    expect(listening.presence.alone()).toBe(true)

    const mute = await start(database.handlesOf('b', { listens: false }))
    await aFewWords()

    expect(listening.presence.alone()).toBe(false)
    database.clock.now += 10 * ALONE_AFTER_MS
    expect(mute.presence.alone()).toBe(false)
    await mute.stop()
    await listening.stop()
  })

  test('a listener that reconnects starts the wait over', async () => {
    const database = makeDatabase()
    const server = await start(database.handlesOf('a', { listens: true }))
    database.clock.now += ALONE_AFTER_MS
    expect(server.presence.alone()).toBe(true)

    database.relistenAll()

    expect(server.presence.alone()).toBe(false)
    database.clock.now += ALONE_AFTER_MS
    expect(server.presence.alone()).toBe(true)
    await server.stop()
  })

  test('a clock that went back is not a wait that passed', async () => {
    const database = makeDatabase()
    const wall = { now: 50_000 }
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      wallNow: () => wall.now,
    })

    database.clock.now += ALONE_AFTER_MS
    wall.now -= 10_000
    expect(server.presence.alone()).toBe(false)
    wall.now = 50_000 + ALONE_AFTER_MS
    expect(server.presence.alone()).toBe(true)
    await server.stop()
  })
})

/** What `whileAlone` answers over a listener's verdict and whether the server is alone. */
const verdictOf = (inner: ForeignWritesVerdict, alone: boolean) =>
  Effect.runSync(
    whileAlone(
      { alone: () => alone, asked: () => undefined, admitWrite: Effect.succeed(true) },
      { catchUp: Effect.succeed(inner), catchUpWithin: () => Effect.succeed(inner) }
    ).catchUp
  )

describe('whileAlone', () => {
  test('trusts what is kept only when the listener hears and the server is alone', () => {
    expect(verdictOf('current', true)).toBe('current')
    expect(verdictOf('current', false)).toBe('unknown')
    expect(verdictOf('unknown', true)).toBe('unknown')
    expect(verdictOf('unknown', false)).toBe('unknown')
  })

  test('never waits for the listener while another server is heard: that unknown is no old proof', () => {
    const asks = { within: 0 }
    const verdictWithin = (alone: boolean) =>
      Effect.runSync(
        whileAlone(
          { alone: () => alone, asked: () => undefined, admitWrite: Effect.succeed(true) },
          {
            catchUp: Effect.succeed('current'),
            catchUpWithin: () => {
              asks.within += 1
              return Effect.succeed('current')
            },
          }
        ).catchUpWithin(Duration.seconds(1))
      )
    expect(verdictWithin(false)).toBe('unknown')
    expect(asks.within).toBe(0)
    expect(verdictWithin(true)).toBe('current')
    expect(asks.within).toBe(1)
  })
})

/** Whether `admitWrite` has answered yet, and what. */
const asked = (presence: { readonly admitWrite: Effect.Effect<boolean> }) => {
  const state: { answer?: boolean } = {}
  void Effect.runPromise(presence.admitWrite).then((answer) => {
    state.answer = answer
  })
  return state
}
/** Long enough for a waiting write to look again: it does at the server's next turn at the latest. */
const aLook = () => Bun.sleep(PRESENCE_EVERY_MS + 50)

describe('a starting server’s first write', () => {
  test('waits until its first word has been out for longer than the wait, then is taken', async () => {
    const database = makeDatabase()
    const server = await start(database.handlesOf('a', { listens: true }))
    await aLook()
    const write = asked(server.presence)
    await aLook()
    expect(write.answer).toBeUndefined()
    await pass(database, ALONE_AFTER_MS)
    // Out for exactly the wait is not yet longer than it.
    expect(write.answer).toBeUndefined()
    database.clock.now += 1
    await aLook()
    expect(write.answer).toBe(true)
    // Every later write is taken at once.
    expect(server.presence.takesWritesNow()).toBe(true)
    expect(await Effect.runPromise(server.presence.admitWrite)).toBe(true)
    await server.stop()
  })

  test('a server with no room to listen waits the same', async () => {
    const database = makeDatabase()
    const server = await start(database.handlesOf('a', { listens: false }))
    await aLook()
    const write = asked(server.presence)
    await aLook()
    expect(write.answer).toBeUndefined()
    await pass(database, ALONE_AFTER_MS + 1)
    expect(write.answer).toBe(true)
    await server.stop()
  })

  test('a listening server that had heard no other for the whole wait takes it once its own word is back', async () => {
    const database = makeDatabase()
    const handles = database.handlesOf('a', { listens: true })
    const pool = { down: true }
    const server = await start({
      ...handles,
      pool: {
        notify: ((channel: string, payload: string) =>
          pool.down
            ? Promise.reject(new Error('no connection'))
            : handles.pool.notify(channel, payload)) as ServerPresenceHandles['pool']['notify'],
      },
    })
    const write = asked(server.presence)
    database.clock.now += ALONE_AFTER_MS
    await aLook()
    // Listening for the whole wait, but its word is not out yet.
    expect(write.answer).toBeUndefined()
    pool.down = false
    await aFewWords()
    expect(write.answer).toBe(true)
    await server.stop()
  })

  test('with another server heard, it waits for the whole wait after its own word, back or not', async () => {
    const database = makeDatabase()
    const first = await start(database.handlesOf('a', { listens: true }))
    database.clock.now += 10 * ALONE_AFTER_MS
    await aFewWords()
    const second = await start(database.handlesOf('b', { listens: true }))
    await aFewWords()
    const write = asked(second.presence)
    await aLook()
    expect(write.answer).toBeUndefined()
    // Word by word: a jump with no word in it would be a silence, which starts the wait over.
    await pass(database, ALONE_AFTER_MS)
    expect(write.answer).toBeUndefined()
    await pass(database, 1)
    expect(write.answer).toBe(true)
    await second.stop()
    await first.stop()
  })

  test('a write is refused once the word could not go out for the longest wait', async () => {
    const database = makeDatabase()
    const handles = database.handlesOf('a', { listens: true })
    const server = await start({
      ...handles,
      pool: {
        notify: (() =>
          Promise.reject(new Error('no connection'))) as ServerPresenceHandles['pool']['notify'],
      },
    })
    const write = asked(server.presence)
    await aLook()
    expect(write.answer).toBeUndefined()
    database.clock.now += WRITE_WAIT_CEILING_MS
    await aLook()
    expect(write.answer).toBe(false)
    await server.stop()
  })
})

describe('a server nobody calls', () => {
  test('stops speaking after its quiet time, and speaks again when asked', async () => {
    const database = makeDatabase()
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      quietAfterMs: 2000,
    })
    await aFewWords()
    expect(database.said.length).toBeGreaterThan(0)
    database.clock.now += 2000
    await aFewWords()
    const whileQuiet = database.said.length
    await aFewWords()
    expect(database.said.length).toBe(whileQuiet)
    server.presence.asked()
    await aFewWords()
    expect(database.said.length).toBeGreaterThan(whileQuiet)
    await server.stop()
  })

  test('does not stop speaking while a write of its own is on its way', async () => {
    const database = makeDatabase()
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      quietAfterMs: 2000,
    })
    const release = server.presence.holding()
    database.clock.now += 5000
    await aFewWords()
    const during = database.said.length
    await aFewWords()
    expect(database.said.length).toBeGreaterThan(during)
    release()
    release()
    database.clock.now += 2000
    await aFewWords()
    const after = database.said.length
    await aFewWords()
    expect(database.said.length).toBe(after)
    await server.stop()
  })

  test('a server that only speaks never stops: it has no other way to be known', async () => {
    const database = makeDatabase()
    const server = await start({
      ...database.handlesOf('a', { listens: false }),
      quietAfterMs: 2000,
    })
    database.clock.now += 10_000
    await aFewWords()
    const before = database.said.length
    await aFewWords()
    expect(database.said.length).toBeGreaterThan(before)
    await server.stop()
  })

  test('its first write after the silence is taken as soon as its word is back, when it heard nobody', async () => {
    const database = makeDatabase()
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      quietAfterMs: 2000,
    })
    database.clock.now += ALONE_AFTER_MS + 1
    await aFewWords()
    expect(await Effect.runPromise(server.presence.admitWrite)).toBe(true)
    database.clock.now += 5000
    await aFewWords()
    const whileQuiet = database.said.length
    // The write says the word itself, and is taken when it has come back.
    expect(await Effect.runPromise(server.presence.admitWrite)).toBe(true)
    expect(database.said.length).toBe(whileQuiet + 1)
    await server.stop()
  })

  test('its first write after the silence waits the whole wait when another server was heard meanwhile', async () => {
    const database = makeDatabase()
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      quietAfterMs: 2000,
    })
    database.clock.now += 5000
    await aFewWords()
    database.deliver('another:word')
    database.clock.now += ALONE_AFTER_MS - 1
    const write = asked(server.presence)
    await aLook()
    expect(write.answer).toBeUndefined()
    database.clock.now += ALONE_AFTER_MS + 1
    await aLook()
    expect(write.answer).toBe(true)
    await server.stop()
  })

  test('a write of its own makes it speak again', async () => {
    const database = makeDatabase()
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      quietAfterMs: 2000,
    })
    database.clock.now += 5000
    await aFewWords()
    const whileQuiet = database.said.length
    bumpWriteGenerations('presence-app', ['orders'])
    await aFewWords()
    expect(database.said.length).toBeGreaterThan(whileQuiet)
    await server.stop()
  })
})

type Notify = ServerPresenceHandles['pool']['notify']

describe('a write and the server’s own last word', () => {
  test('a write is taken only while a word of this server went out just now', async () => {
    const database = makeDatabase()
    const handles = database.handlesOf('a', { listens: true })
    const pool = { down: false }
    const server = await start({
      ...handles,
      complain: () => undefined,
      pool: {
        notify: ((channel: string, payload: string) =>
          pool.down
            ? Promise.reject(new Error('no connection'))
            : handles.pool.notify(channel, payload)) as Notify,
      },
    })
    database.clock.now += ALONE_AFTER_MS + 1
    await aFewWords()
    expect(server.presence.takesWritesNow()).toBe(true)

    // Its words stop going out: once the last one is too old, a write waits.
    pool.down = true
    database.clock.now += OWN_WORD_WITHIN_MS
    expect(server.presence.takesWritesNow()).toBe(true)
    database.clock.now += 1
    expect(server.presence.takesWritesNow()).toBe(false)
    const write = asked(server.presence)
    await aLook()
    expect(write.answer).toBeUndefined()

    // They go out again: the write is taken once one has come back.
    pool.down = false
    await aFewWords()
    expect(write.answer).toBe(true)
    await server.stop()
  })

  test('with another server heard, words that stopped for a while start the whole wait over', async () => {
    const database = makeDatabase()
    const handles = database.handlesOf('a', { listens: true })
    const pool = { down: false }
    const server = await start({
      ...handles,
      complain: () => undefined,
      pool: {
        notify: ((channel: string, payload: string) =>
          pool.down
            ? Promise.reject(new Error('no connection'))
            : handles.pool.notify(channel, payload)) as Notify,
      },
    })
    await aLook()
    await pass(database, ALONE_AFTER_MS + 1)
    expect(server.presence.takesWritesNow()).toBe(true)

    // The other server speaks while this one's words do not go out.
    pool.down = true
    database.clock.now += OWN_WORD_WITHIN_MS + 1
    database.deliver('another:word')
    pool.down = false
    const write = asked(server.presence)
    await aFewWords()
    // Speaking again is not enough: the other may have stopped hearing it meanwhile.
    expect(write.answer).toBeUndefined()
    await pass(database, ALONE_AFTER_MS + 1)
    expect(write.answer).toBe(true)
    await server.stop()
  })

  test('a word that takes long to answer is still out, and no other is said meanwhile', async () => {
    const database = makeDatabase()
    const handles = database.handlesOf('a', { listens: true })
    const held: (() => void)[] = []
    const slow = { on: true }
    const server = await start({
      ...handles,
      pool: {
        notify: ((channel: string, payload: string) =>
          slow.on
            ? new Promise<void>((resolve) => {
                held.push(() => {
                  void handles.pool.notify(channel, payload)
                  resolve()
                })
              })
            : handles.pool.notify(channel, payload)) as Notify,
      },
    })
    const write = asked(server.presence)
    await aFewWords()
    // One word is on its way, however many turns pass.
    expect(held).toHaveLength(1)
    database.clock.now += 5000
    await aFewWords()
    expect(held).toHaveLength(1)
    expect(write.answer).toBeUndefined()

    slow.on = false
    held[0]?.()
    await aFewWords()
    expect(write.answer).toBe(true)
    await server.stop()
  })

  test('a write still waiting after the longest wait is refused, though no word failed', async () => {
    const database = makeDatabase()
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      pool: { notify: (() => new Promise<void>(() => undefined)) as Notify },
    })
    const write = asked(server.presence)
    database.clock.now += WRITE_WAIT_LONGEST_MS - 1
    await aLook()
    expect(write.answer).toBeUndefined()
    database.clock.now += 1
    await aLook()
    expect(write.answer).toBe(false)
    await server.stop()
  })
})

describe('what the words go through', () => {
  test('is given back when the server stops speaking, and when it stops', async () => {
    const database = makeDatabase()
    const rests = { count: 0 }
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      quietAfterMs: 2000,
      rest: () => {
        rests.count += 1
        return Promise.resolve()
      },
    })
    await aFewWords()
    expect(rests.count).toBe(0)
    database.clock.now += 2000
    await aFewWords()
    expect(rests.count).toBe(1)
    await aFewWords()
    expect(rests.count).toBe(1)
    await server.stop()
    expect(rests.count).toBe(2)
  })
})

/** A server whose every word fails, and what it told. */
const failing = (stopping: boolean) => {
  const database = makeDatabase()
  const told: string[] = []
  return {
    told,
    handles: {
      ...database.handlesOf('a', { listens: true }),
      complain: (message: string) => void told.push(message),
      stopping: () => stopping,
      pool: { notify: (() => Promise.reject(new Error('Connection closed'))) as Notify },
    } satisfies ServerPresenceHandles,
  }
}

describe('a word that could not be said', () => {
  test('is told once, however many fail in a row', async () => {
    const { told, handles } = failing(false)
    const server = await start(handles)
    await aFewWords()
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('could not say it is there (Connection closed)')
    await server.stop()
  })

  test('is not told by a server that is stopping', async () => {
    const { told, handles } = failing(true)
    const server = await start(handles)
    await aFewWords()
    await server.stop()
    expect(told).toEqual([])
  })
})

describe('a refused write', () => {
  test('is told once per streak, with how long the words failed and why', async () => {
    const database = makeDatabase()
    const told: string[] = []
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      complain: (message: string) => void told.push(message),
      pool: { notify: (() => Promise.reject(new Error('Connection closed'))) as Notify },
    })
    const first = asked(server.presence)
    const second = asked(server.presence)
    await aLook()
    database.clock.now += WRITE_WAIT_CEILING_MS
    await aLook()
    expect([first.answer, second.answer]).toEqual([false, false])
    const refusals = told.filter((message) => message.includes('a write was refused'))
    expect(refusals).toEqual([
      '[server-presence] a write was refused: this server could not say it is there for 10 s (Connection closed)',
    ])
    await server.stop()
  })
})

describe('a presence whose pool was retired', () => {
  test('holds no write back, however long its words have failed, and says so once', async () => {
    const database = makeDatabase()
    const retired = { now: false }
    const lines: string[] = []
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      complain: () => undefined,
      tell: (message) => void lines.push(message),
      stopping: () => retired.now,
      retired: () => retired.now,
      pool: { notify: (() => Promise.reject(new Error('Connection closed'))) as Notify },
    })
    await aLook()
    retired.now = true
    database.clock.now += WRITE_WAIT_CEILING_MS
    const first = asked(server.presence)
    const second = asked(server.presence)
    await aLook()
    expect([first.answer, second.answer]).toEqual([true, true])
    expect(lines.filter((line) => line.includes('was replaced'))).toHaveLength(1)
    await server.stop()
  })

  test('lets a write already waiting go once its pool is retired', async () => {
    const database = makeDatabase()
    const retired = { now: false }
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      complain: () => undefined,
      tell: () => undefined,
      retired: () => retired.now,
      pool: { notify: (() => new Promise<void>(() => undefined)) as Notify },
    })
    const write = asked(server.presence)
    await aLook()
    expect(write.answer).toBeUndefined()
    retired.now = true
    await aLook()
    expect(write.answer).toBe(true)
    await server.stop()
  })
})

describe('the word a server says', () => {
  test('carries its listener’s heartbeat: each number is told back when its word returns', async () => {
    const database = makeDatabase()
    const beats = { next: 0, returned: [] as number[], listened: 0 }
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      heartbeat: {
        next: Effect.sync(() => {
          beats.next += 1
          return beats.next
        }),
        returned: (number) => {
          beats.returned.push(number)
        },
        listened: () => {
          beats.listened += 1
        },
      },
    })
    await aFewWords()
    expect(beats.returned.length).toBeGreaterThan(0)
    expect(beats.returned).toEqual(beats.returned.map((_, index) => index + 1))
    // One word per heartbeat: nothing else is said.
    expect(database.said.length).toBe(beats.next)
    // The listener is told each time the words' channel is listened on: at the
    // subscription, and again at each reconnection.
    expect(beats.listened).toBe(1)
    database.relistenAll()
    expect(beats.listened).toBe(2)
    await server.stop()
  })

  test('a word naming this server with a value it did not draw confirms nothing, and counts as another server', async () => {
    const database = makeDatabase()
    const returned: number[] = []
    const server = await start({
      ...database.handlesOf('a', { listens: true }),
      heartbeat: {
        next: Effect.undefined,
        returned: (number) => returned.push(number),
        listened: () => undefined,
      },
    })
    database.clock.now += ALONE_AFTER_MS
    expect(server.presence.alone()).toBe(true)
    database.deliver('a:0123456789abcdef')
    database.deliver('a')
    expect(returned).toEqual([])
    expect(server.presence.alone()).toBe(false)
    // A word already back is not heard twice as its own.
    const [first] = database.said
    database.clock.now += ALONE_AFTER_MS
    expect(server.presence.alone()).toBe(true)
    database.deliver(first ?? '')
    expect(server.presence.alone()).toBe(false)
    await server.stop()
  })
})

describe('what a server says in its log', () => {
  test('once when it stops keeping because it hears another, once when it is alone again', async () => {
    const database = makeDatabase()
    const told: string[] = []
    const first = await start({
      ...database.handlesOf('a', { listens: true }),
      tell: (message) => told.push(message),
    })
    database.clock.now += ALONE_AFTER_MS
    await aFewWords()
    // Alone since its start: nothing to say.
    expect(told).toEqual([])

    const second = await start(database.handlesOf('b', { listens: true }))
    await aFewWords()
    await aFewWords()
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('another server of this database is heard')

    await second.stop()
    database.clock.now += ALONE_AFTER_MS
    await aFewWords()
    expect(told).toHaveLength(2)
    expect(told[1]).toContain('no other server of this database is heard')
    await aFewWords()
    expect(told).toHaveLength(2)
    await first.stop()
  })
})
