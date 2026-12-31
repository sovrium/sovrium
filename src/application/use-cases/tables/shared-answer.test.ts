/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Duration, Effect, Exit, Fiber } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import {
  ForeignWrites,
  type ForeignWritesShape,
  type ForeignWritesVerdict,
} from '@/application/ports/services/foreign-writes'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { ReadSetCache, type ReadSetCacheShape } from '@/application/ports/services/read-set-cache'
import {
  ReadsInFlight,
  SharedReadBusy,
  SharedReadFailed,
  type HeldFor,
  type SharedAnswer,
  type SharedEnd,
} from '@/application/ports/services/reads-in-flight'
import { StatementStoppedError } from '@/domain/errors/statement-stopped-error'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { makeReadsInFlight } from '@/infrastructure/server/cache/reads-in-flight-live'
import {
  answersMayNameTheAccount,
  fingerprintNeedsOf,
  permissionFingerprintOf,
} from './permissions/permission-fingerprint'
import {
  answerShared,
  HELD_PROOF_WAIT,
  type SharedRead,
  type SharedReadAnswer,
} from './shared-answer'
import type { App } from '@/domain/models/app'

const APP = {
  name: 'chandlery',
  tables: [
    { name: 'accounts', fields: [{ name: 'name', type: 'single-line-text' }] },
    {
      name: 'orders',
      fields: [
        { name: 'item', type: 'single-line-text' },
        { name: 'margin', type: 'decimal' },
        { name: 'account', type: 'relationship', relatedTable: 'accounts' },
        { name: 'account_name', type: 'lookup', relationshipField: 'account' },
      ],
    },
  ],
}

const READ: SharedRead = {
  appName: 'chandlery',
  app: APP,
  readKey: '/api/tables/orders/records?sort=item%3Aasc',
  fingerprint: 'member',
  tables: ['orders'],
}

/**
 * A server a test moves: its reads in flight, its write generations, the
 * foreign-writes verdict, and how many computations ran. Each computation
 * waits on `gate` until the test opens it, so reads can arrive while it is on
 * its way.
 */
const serverOf = (keeps = true, { gatePerComputation = false } = {}) => {
  const inFlight = makeReadsInFlight()
  const generations = new Map<string, number>()
  const state = { verdict: 'current' as ForeignWritesVerdict, computed: 0 }
  const cache: ReadSetCacheShape = {
    ...ReadSetCache.defaultValue(),
    keeps,
    configChecksumOf: () => 'digest',
    generationOf: (_app, table) => generations.get(table) ?? 0,
  }
  // The gate of each computation, by its number (one for all unless asked): the first is `gate`.
  const gates = new Map<number, Deferred.Deferred<GateAnswer, SharedReadFailed>>()
  const gateOf = (n: number) => {
    const known = gates.get(n) ?? Deferred.makeUnsafe<GateAnswer, SharedReadFailed>()
    gates.set(n, known)
    return known
  }
  const gate = gateOf(1)
  const written = { texts: 0 }
  const compute = Effect.suspend(() => {
    state.computed += 1
    const n = state.computed
    return Effect.map(
      Deferred.await(gateOf(gatePerComputation ? n : 1)),
      ({ answer, left, ended }): SharedAnswer => ({
        left,
        ...(ended === undefined ? {} : { ended }),
        answer:
          answer === undefined
            ? undefined
            : () => {
                written.texts += 1
                return Promise.resolve(`${answer}#${String(n)}`)
              },
      })
    )
  })
  const provide = <A, E>(program: Effect.Effect<A, E>) =>
    program.pipe(
      Effect.provideService(ReadsInFlight, inFlight),
      Effect.provideService(ReadSetCache, cache),
      Effect.provideService(ForeignWrites, {
        ...ForeignWrites.defaultValue(),
        catchUp: Effect.sync(() => state.verdict),
      })
    )
  /** Start a read, and let it reach the store before the next one starts. */
  const joining = { waiting: 0 }
  const start = (read: SharedRead = READ, gone?: AbortSignal) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        provide(
          answerShared(read, compute, {
            gone,
            joining: (waiting) => {
              joining.waiting += waiting ? 1 : -1
            },
          })
        )
      )
      yield* Effect.yieldNow
      return fiber
    })
  const write = (table: string) => generations.set(table, (generations.get(table) ?? 0) + 1)
  return { state, gate, gateOf, start, write, inFlight, written, joining }
}

/** What the test's computation answers: the text it is written as, if any. */
interface GateAnswer {
  readonly answer: string | undefined
  readonly left: boolean
  readonly ended?: SharedEnd
}

const answerOf = async (answer: SharedReadAnswer): Promise<string | undefined> =>
  answer.from === 'joined' ? answer.answer : await answer.computed.answer?.()

describe('answerShared', () => {
  test('identical reads on their way cost one computation, and each is answered by it', async () => {
    const server = serverOf()
    const answers = await Effect.runPromise(
      Effect.gen(function* () {
        const fibers = [yield* server.start(), yield* server.start(), yield* server.start()]
        yield* Deferred.succeed(server.gate, { answer: 'rows', left: false })
        return yield* Effect.forEach(fibers, Fiber.join)
      })
    )
    expect(server.state.computed).toBe(1)
    // The text is asked for by the two who joined only, never by the reader who computed it
    // (the route writes it once for both: `handler-answer-text.ts`, `answerTextOf`).
    expect(server.written.texts).toBe(2)
    expect(await Promise.all(answers.map(answerOf))).toEqual(['rows#1', 'rows#1', 'rows#1'])
    expect(answers.map((answer) => answer.from)).toEqual(['own', 'joined', 'joined'])
  })

  test('no text is written for a computation nobody joined', async () => {
    const server = serverOf()
    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* server.start()
        yield* Deferred.succeed(server.gate, { answer: 'rows', left: false })
        return yield* Fiber.join(fiber)
      })
    )
    expect(server.written.texts).toBe(0)
  })

  test('readers who joined a failed computation gather once behind a new one, and take its end as it is', async () => {
    const server = serverOf(true, { gatePerComputation: true })
    const cause = new Error('canceling statement due to statement timeout')
    const outcomes = await Effect.runPromise(
      Effect.gen(function* () {
        const fibers = [yield* server.start(), yield* server.start(), yield* server.start()]
        // The first computation failed (the database cancelled its statement).
        yield* Deferred.succeed(server.gate, {
          answer: undefined,
          left: false,
          ended: { kind: 'failed', cause },
        })
        // The second, the regrouped one, fails the same way: its end is theirs, no third round.
        yield* Deferred.succeed(server.gateOf(2), {
          answer: undefined,
          left: false,
          ended: { kind: 'failed', cause },
        })
        return yield* Effect.forEach(fibers, (fiber) => Effect.result(Fiber.join(fiber)))
      })
    )
    expect(server.state.computed).toBe(2)
    const failures = outcomes.flatMap((outcome) =>
      outcome._tag === 'Failure' ? [outcome.failure] : []
    )
    // The one who regrouped first computed the second round herself; the other was handed its end.
    expect(failures).toHaveLength(1)
    const [failure] = failures
    expect(failure instanceof SharedReadFailed ? failure.cause : failure).toBe(cause)
    expect(server.joining.waiting).toBe(0)
  })

  test('readers who regrouped are handed the new answer as it is, a server error included', async () => {
    const server = serverOf(true, { gatePerComputation: true })
    const answers = await Effect.runPromise(
      Effect.gen(function* () {
        const fibers = [yield* server.start(), yield* server.start(), yield* server.start()]
        yield* Deferred.succeed(server.gate, {
          answer: undefined,
          left: false,
          ended: { kind: 'budget' },
        })
        yield* Deferred.succeed(server.gateOf(2), {
          answer: undefined,
          left: false,
          ended: { kind: 'failed', answer: () => Promise.resolve('server error#2') },
        })
        return yield* Effect.forEach(fibers, Fiber.join)
      })
    )
    expect(server.state.computed).toBe(2)
    expect(answers.map((answer) => answer.from)).toEqual(['own', 'own', 'joined'])
    expect(await answerOf(answers[2]!)).toBe('server error#2')
  })

  test('readers who joined a computation stopped at its deadline are answered busy, and nothing starts again', async () => {
    const server = serverOf()
    const outcomes = await Effect.runPromise(
      Effect.gen(function* () {
        const fibers = [yield* server.start(), yield* server.start(), yield* server.start()]
        expect(server.joining.waiting).toBe(2)
        yield* Deferred.succeed(server.gate, {
          answer: undefined,
          left: false,
          ended: { kind: 'deadline' },
        })
        return yield* Effect.forEach(fibers, (fiber) => Effect.result(Fiber.join(fiber)))
      })
    )
    expect(server.state.computed).toBe(1)
    expect(outcomes[0]?._tag).toBe('Success')
    const busy = outcomes
      .slice(1)
      .map((outcome) => (outcome._tag === 'Failure' ? outcome.failure : undefined))
    expect(busy.every((failure) => failure instanceof SharedReadBusy)).toBe(true)
    expect(server.joining.waiting).toBe(0)
  })

  test('a reader who joined and leaves stops waiting at once, as a statement stopped for her', async () => {
    const server = serverOf()
    const gone = new AbortController()
    const [left, leader] = await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* server.start()
        const joiner = yield* server.start(READ, gone.signal)
        gone.abort()
        // Her wait ended before the computation she joined settled.
        const failure = yield* Effect.flip(Fiber.join(joiner))
        yield* Deferred.succeed(server.gate, { answer: 'rows', left: false })
        return [failure, yield* Fiber.join(first)] as const
      })
    )
    expect(left.cause).toBeInstanceOf(StatementStoppedError)
    expect((left.cause as StatementStoppedError).reason).toBe('left')
    expect(leader.from).toBe('own')
    expect(server.state.computed).toBe(1)
  })

  test('two readers of different permission fingerprints never share, even on the same read', async () => {
    const server = serverOf()
    const answers = await Effect.runPromise(
      Effect.gen(function* () {
        const member = yield* server.start({ ...READ, fingerprint: 'member' })
        const admin = yield* server.start({ ...READ, fingerprint: 'admin' })
        yield* Deferred.succeed(server.gate, { answer: 'rows', left: false })
        return [yield* Fiber.join(member), yield* Fiber.join(admin)]
      })
    )
    expect(server.state.computed).toBe(2)
    expect(answers.map((answer) => answer.from)).toEqual(['own', 'own'])
  })

  test('a read sent after a write to a table its lookup reads computes on its own', async () => {
    const server = serverOf()
    await Effect.runPromise(
      Effect.gen(function* () {
        const before = yield* server.start()
        server.write('accounts')
        const after = yield* server.start()
        // Those arriving after the write join the newer computation, never the older one.
        const later = yield* server.start()
        yield* Deferred.succeed(server.gate, { answer: 'rows', left: false })
        expect((yield* Fiber.join(before)).from).toBe('own')
        expect((yield* Fiber.join(after)).from).toBe('own')
        const joined = yield* Fiber.join(later)
        expect(yield* Effect.promise(() => answerOf(joined))).toBe('rows#2')
      })
    )
    expect(server.state.computed).toBe(2)
  })

  test('a read that cannot vouch for what other processes wrote computes on its own', async () => {
    const server = serverOf()
    await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* server.start()
        server.state.verdict = 'unknown'
        const second = yield* server.start()
        yield* Deferred.succeed(server.gate, { answer: 'rows', left: false })
        yield* Fiber.join(first)
        expect((yield* Fiber.join(second)).from).toBe('own')
      })
    )
    expect(server.state.computed).toBe(2)
  })

  test('a process that keeps no answer (one reading from replicas) shares none', async () => {
    const server = serverOf(false)
    const answers = await Effect.runPromise(
      Effect.gen(function* () {
        const fibers = [yield* server.start(), yield* server.start()]
        yield* Deferred.succeed(server.gate, { answer: 'rows', left: false })
        return yield* Effect.forEach(fibers, Fiber.join)
      })
    )
    expect(server.state.computed).toBe(2)
    expect(answers.map((answer) => answer.from)).toEqual(['own', 'own'])
  })

  test('a computation that fails sends the one who joined it to compute once more, never more', async () => {
    const server = serverOf(true, { gatePerComputation: true })
    const cause = new Error('connection reset')
    const exits = await Effect.runPromise(
      Effect.gen(function* () {
        const fibers = [yield* server.start(), yield* server.start()]
        yield* Deferred.fail(server.gate, new SharedReadFailed({ cause }))
        yield* Deferred.fail(server.gateOf(2), new SharedReadFailed({ cause }))
        return yield* Effect.forEach(fibers, (fiber) => Effect.flip(Fiber.join(fiber)))
      })
    )
    expect(
      exits.map((failure) => (failure instanceof SharedReadFailed ? failure.cause : failure))
    ).toEqual([cause, cause])
    expect(server.state.computed).toBe(2)
  })

  test('readers who joined a reader who left read again, and nothing stays in flight once it settles', async () => {
    const server = serverOf()
    await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* server.start()
        const second = yield* server.start()
        yield* Deferred.succeed(server.gate, { answer: 'rows', left: true })
        expect((yield* Fiber.join(first)).from).toBe('own')
        const answer = yield* Fiber.join(second)
        expect(yield* Effect.promise(() => answerOf(answer))).toBe('rows#2')
      })
    )
    expect(server.state.computed).toBe(2)
    expect(server.inFlight.find('anything')).toBeUndefined()
  })

  test('a reader waiting on a computation that is interrupted computes for herself', async () => {
    const server = serverOf()
    await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* server.start()
        const second = yield* server.start()
        yield* Fiber.interrupt(first)
        yield* Deferred.succeed(server.gate, { answer: 'rows', left: false })
        const answer = yield* Fiber.join(second)
        expect(yield* Effect.promise(() => answerOf(answer))).toBe('rows#2')
      })
    )
    expect(server.state.computed).toBe(2)
  })
})

const appWith = (extra: object = {}) =>
  ({
    name: 'chandlery',
    tables: [
      {
        id: 2,
        name: 'orders',
        fields: [{ id: 1, name: 'margin', type: 'decimal' }],
        permissions: { read: ['admin', 'member'], fields: [{ field: 'margin', read: ['admin'] }] },
      },
    ],
    ...extra,
  }) as unknown as App
const fingerprintIn = (who: { userId: string; role: string }, config: App, readKey = '/r') => {
  const needs = fingerprintNeedsOf(config)
  return Effect.runPromise(
    permissionFingerprintOf({ ...who, groups: [] }, needs, {
      account: answersMayNameTheAccount(needs, readKey),
    }).pipe(
      // The config reads nothing about a caller: neither repository is asked anything.
      Effect.provideService(AuthRepository, {} as unknown as AuthRepository['Service']),
      Effect.provideService(DataSourceRepository, {} as unknown as DataSourceRepository['Service']),
      withinReach(NEUTRAL_REACH)
    )
  )
}

describe('the fingerprint a shared read is keyed by', () => {
  test('a member and an admin never read under one fingerprint; two members do', async () => {
    const config = appWith()
    const marta = await fingerprintIn({ userId: 'u1', role: 'member' }, config)
    const noor = await fingerprintIn({ userId: 'u2', role: 'member' }, config)
    const jonas = await fingerprintIn({ userId: 'u3', role: 'admin' }, config)
    expect(marta).toBe(noor)
    expect(marta).not.toBe(jonas)
  })

  test('two members read apart once anything may name the reader', async () => {
    const named = appWith({ pages: [{ name: 'mine', filter: '$currentUser.id' }] })
    expect(await fingerprintIn({ userId: 'u1', role: 'member' }, named)).not.toBe(
      await fingerprintIn({ userId: 'u2', role: 'member' }, named)
    )
    const asked = '/r?filter=%24currentUser.id'
    expect(await fingerprintIn({ userId: 'u1', role: 'member' }, appWith(), asked)).not.toBe(
      await fingerprintIn({ userId: 'u2', role: 'member' }, appWith(), asked)
    )
    const withBucket = appWith({ buckets: [{ name: 'receipts' }] })
    expect(await fingerprintIn({ userId: 'u1', role: 'member' }, withBucket)).not.toBe(
      await fingerprintIn({ userId: 'u2', role: 'member' }, withBucket)
    )
  })
})

/**
 * A server that holds a page's late answers: each computation answers once
 * its `gate` opens (at once when none is given), and says `heldFor` when it is
 * a page's read its page stopped waiting for. `everyTable` moves every table
 * at once, as a server that may have missed another process's notice does.
 */
const lateServerOf = (verdict: ForeignWritesVerdict = 'current') => {
  const inFlight = makeReadsInFlight()
  const generations = new Map<string, number>()
  const epoch = { value: 0 }
  const state = { computed: 0 }
  /**
   * The listener: its verdict, whether it is `unknown` only because its last
   * proof is old, the next proof (opened by the test), and every wait asked of it.
   */
  const listener = {
    verdict,
    proofIsOld: false,
    proof: Deferred.makeUnsafe<void>(),
    waits: [] as Duration.Duration[],
  }
  const foreignWrites: ForeignWritesShape = {
    ...ForeignWrites.defaultValue(),
    catchUp: Effect.sync(() => listener.verdict),
    catchUpWithin: (within) =>
      Effect.suspend(() => {
        listener.waits = [...listener.waits, within]
        const told = Effect.sync(() => listener.verdict)
        return listener.proofIsOld
          ? Deferred.await(listener.proof).pipe(Effect.timeoutOption(within), Effect.andThen(told))
          : told
      }),
  }
  const cache: ReadSetCacheShape = {
    ...ReadSetCache.defaultValue(),
    keeps: true,
    configChecksumOf: () => 'digest',
    generationOf: (_app, table) => Math.max(generations.get(table) ?? 0, epoch.value),
  }
  const computeAs = (heldFor: HeldFor | undefined, gate: Deferred.Deferred<void> | undefined) =>
    Effect.andThen(
      gate === undefined ? Effect.void : Deferred.await(gate),
      Effect.sync((): SharedAnswer => {
        state.computed += 1
        const n = state.computed
        return {
          answer: () => Promise.resolve(`rows#${String(n)}`),
          left: false,
          ...(heldFor === undefined ? {} : { heldFor }),
        }
      })
    )
  const read = (
    shared: SharedRead,
    heldFor?: HeldFor,
    gate?: Deferred.Deferred<void>,
    gone?: AbortSignal
  ) =>
    Effect.runPromise(
      answerShared(shared, computeAs(heldFor, gate), { gone }).pipe(
        Effect.provideService(ReadsInFlight, inFlight),
        Effect.provideService(ReadSetCache, cache),
        Effect.provideService(ForeignWrites, foreignWrites)
      )
    ).then(async (answer) => ({ from: answer.from, text: await answerOf(answer) }))
  return {
    state,
    listener,
    read,
    write: (table: string) => generations.set(table, (generations.get(table) ?? 0) + 1),
    everyTable: () => {
      epoch.value = Math.max(epoch.value, ...generations.values()) + 1
    },
  }
}

/** Marta's read of the orders, as her page sent it and as her island sends it. */
const MARTAS: SharedRead = { ...READ, owner: 'marta' }

/** A page's wait, open until the test ends it. */
const pageWait = () => new AbortController()

/** Let every read started so far reach the store. */
const settleTurns = () => Bun.sleep(5)

describe("answerShared: a page's late answer, handed to its island", () => {
  test('is taken once by the same reader, under the same read key and fingerprint, with no computation', async () => {
    const server = lateServerOf()
    const wait = pageWait()
    await server.read(MARTAS, { owner: 'marta', until: wait.signal })
    expect(await server.read(MARTAS)).toEqual({ from: 'joined', text: 'rows#1' })
    expect(server.state.computed).toBe(1)
    // Taken once: the next identical read computes.
    expect(await server.read(MARTAS)).toEqual({ from: 'own', text: 'rows#2' })
  })

  test('is not taken while what other processes wrote cannot be told: she computes her own, as a joiner would', async () => {
    const server = lateServerOf('unknown')
    await server.read(MARTAS, { owner: 'marta', until: pageWait().signal })
    expect(await server.read(MARTAS)).toEqual({ from: 'own', text: 'rows#2' })
    // Let go once found: it is not offered again.
    expect(await server.read(MARTAS)).toEqual({ from: 'own', text: 'rows#3' })
  })

  test('holds nothing for a read in time', async () => {
    const server = lateServerOf()
    await server.read(MARTAS)
    expect(await server.read(MARTAS)).toEqual({ from: 'own', text: 'rows#2' })
  })

  test('is voided by a write to a table it read, a lookup’s table included', async () => {
    const server = lateServerOf()
    await server.read(MARTAS, { owner: 'marta', until: pageWait().signal })
    server.write('accounts')
    expect(await server.read(MARTAS)).toEqual({ from: 'own', text: 'rows#2' })
  })

  test('is voided by a move of every table', async () => {
    const server = lateServerOf()
    await server.read(MARTAS, { owner: 'marta', until: pageWait().signal })
    server.everyTable()
    expect(await server.read(MARTAS)).toEqual({ from: 'own', text: 'rows#2' })
  })

  test("is dropped once its page's wait ends", async () => {
    const server = lateServerOf()
    const wait = pageWait()
    await server.read(MARTAS, { owner: 'marta', until: wait.signal })
    wait.abort()
    expect(await server.read(MARTAS)).toEqual({ from: 'own', text: 'rows#2' })
  })

  test('is a miss for another fingerprint, and is left in place for another reader of the same one', async () => {
    const server = lateServerOf()
    await server.read(MARTAS, { owner: 'marta', until: pageWait().signal })
    expect((await server.read({ ...MARTAS, fingerprint: 'admin', owner: 'jonas' })).from).toBe(
      'own'
    )
    expect((await server.read({ ...MARTAS, owner: 'noor' })).from).toBe('own')
    expect(await server.read(MARTAS)).toEqual({ from: 'joined', text: 'rows#1' })
    expect(server.state.computed).toBe(3)
  })

  test('never stops two other readers of the same fingerprint from sharing one computation', async () => {
    const server = lateServerOf()
    await server.read(MARTAS, { owner: 'marta', until: pageWait().signal })
    const gate = Deferred.makeUnsafe<void>()
    const noor = server.read({ ...MARTAS, owner: 'noor' }, undefined, gate)
    await settleTurns()
    const pia = server.read({ ...MARTAS, owner: 'pia' })
    await settleTurns()
    Deferred.doneUnsafe(gate, Exit.void)
    expect(await noor).toEqual({ from: 'own', text: 'rows#2' })
    expect(await pia).toEqual({ from: 'joined', text: 'rows#2' })
    // Hers is still there for her.
    expect(await server.read(MARTAS)).toEqual({ from: 'joined', text: 'rows#1' })
    expect(server.state.computed).toBe(2)
  })

  test('is let go once its reader was answered by joining the computation it came from', async () => {
    const server = lateServerOf()
    const gate = Deferred.makeUnsafe<void>()
    const page = server.read(MARTAS, { owner: 'marta', until: pageWait().signal }, gate)
    await settleTurns()
    const island = server.read(MARTAS)
    await settleTurns()
    Deferred.doneUnsafe(gate, Exit.void)
    expect(await island).toEqual({ from: 'joined', text: 'rows#1' })
    expect(await page).toEqual({ from: 'own', text: 'rows#1' })
    // Nothing is left held for her: her next identical read computes.
    expect(await server.read(MARTAS)).toEqual({ from: 'own', text: 'rows#2' })
  })

  test('is never held for a read whose answer no write generation follows', async () => {
    const server = lateServerOf()
    const clockRead: SharedRead = {
      ...MARTAS,
      readKey: '/api/tables/orders/records?filter=created_at%3Agt%3A2026-12-11',
    }
    await server.read(clockRead, { owner: 'marta', until: pageWait().signal })
    expect((await server.read(clockRead)).from).toBe('own')
    const unknownTable: SharedRead = { ...MARTAS, tables: ['moorings'] }
    await server.read(unknownTable, { owner: 'marta', until: pageWait().signal })
    expect((await server.read(unknownTable)).from).toBe('own')
  })
})

/**
 * The listener's last proof is old (a busy host, a server just resumed): the
 * verdict is `unknown` until its next heartbeat comes back.
 */
const proofOld = () => {
  const server = lateServerOf('unknown')
  server.listener.proofIsOld = true
  /** The next heartbeat comes back within the window: the verdict is `current` again. */
  const proven = () => {
    server.listener.verdict = 'current'
    Deferred.doneUnsafe(server.listener.proof, Exit.void)
  }
  return { ...server, proven }
}

describe("answerShared: a page's late answer waits for the listener's next proof", () => {
  test('waits while only the proof is old, then is taken under the same generations', async () => {
    const server = proofOld()
    await server.read(MARTAS, { owner: 'marta', until: pageWait().signal })
    const island = server.read(MARTAS)
    await settleTurns()
    server.proven()
    expect(await island).toEqual({ from: 'joined', text: 'rows#1' })
    expect(server.state.computed).toBe(1)
    expect(server.listener.waits).toEqual([HELD_PROOF_WAIT])
    expect(Duration.toMillis(HELD_PROOF_WAIT)).toBe(1000)
  })

  test('is voided, after the wait, by a move the proof brought', async () => {
    const server = proofOld()
    await server.read(MARTAS, { owner: 'marta', until: pageWait().signal })
    const island = server.read(MARTAS)
    await settleTurns()
    // The proof came with a lost notice: every table moved before it was told.
    server.everyTable()
    server.proven()
    expect(await island).toEqual({ from: 'own', text: 'rows#2' })
  })

  test('is dropped when no proof comes within the wait: she computes her own', async () => {
    const server = proofOld()
    await server.read(MARTAS, { owner: 'marta', until: pageWait().signal })
    const started = performance.now()
    expect(await server.read(MARTAS)).toEqual({ from: 'own', text: 'rows#2' })
    expect(performance.now() - started).toBeGreaterThanOrEqual(900)
  })

  test("never waits past the held answer's life", async () => {
    const server = proofOld()
    const wait = pageWait()
    await server.read(MARTAS, { owner: 'marta', until: wait.signal })
    const started = performance.now()
    const island = server.read(MARTAS)
    await settleTurns()
    wait.abort()
    expect(await island).toEqual({ from: 'own', text: 'rows#2' })
    // Ended by the answer's life, not by the one-second wait.
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('a reader who leaves stops waiting at once, as a statement stopped for her', async () => {
    const server = proofOld()
    await server.read(MARTAS, { owner: 'marta', until: pageWait().signal })
    const left = new AbortController()
    const island = server.read(MARTAS, undefined, undefined, left.signal)
    await settleTurns()
    left.abort()
    const failure = await island.then(
      () => undefined,
      (error: unknown) => error
    )
    expect(failure).toBeInstanceOf(SharedReadFailed)
    const { cause } = failure as SharedReadFailed
    expect(cause).toBeInstanceOf(StatementStoppedError)
    expect((cause as StatementStoppedError).reason).toBe('left')
    expect(server.state.computed).toBe(1)
  })

  test('does not wait for any other unknown, nor does a joiner of a computation', async () => {
    // Any other unknown (another server heard, a reconnection pending): answered at once.
    const other = lateServerOf('unknown')
    await other.read(MARTAS, { owner: 'marta', until: pageWait().signal })
    expect(await other.read(MARTAS)).toEqual({ from: 'own', text: 'rows#2' })
    // A joiner reads the verdict as it is: she never waits for a proof.
    const server = proofOld()
    const gate = Deferred.makeUnsafe<void>()
    const noor = server.read({ ...MARTAS, owner: 'noor' }, undefined, gate)
    await settleTurns()
    const pia = server.read({ ...MARTAS, owner: 'pia' })
    await settleTurns()
    Deferred.doneUnsafe(gate, Exit.void)
    expect((await noor).from).toBe('own')
    expect((await pia).from).toBe('own')
    expect(server.listener.waits).toEqual([])
  })
})
