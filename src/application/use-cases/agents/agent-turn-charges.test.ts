/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect, Fiber, Stream } from 'effect'
import { AgentGuard, type AgentGuardRefusal } from '@/application/ports/services/agent-guard'
import {
  AgentCallRefused,
  AiProviderError,
  AiService,
} from '@/application/ports/services/ai-service'
import { meterModelStep } from './agent-turn-charges'
import type { StepItem } from './agent-model-step'
import type {
  AiError,
  ChatMessage,
  ChatReply,
  ChatToolDefinition,
} from '@/application/ports/services/ai-service'

/**
 * The contract a member's allowance and an agent's daily budget rely on: one
 * model call of a turn is charged exactly once, whether its reply arrives or the
 * call is stopped, cut off, or fails, and a stopped call never counts as nothing.
 */

/** The fake guard admits every action. */
const admitted: AgentGuardRefusal | undefined = undefined

const QUESTION = 'Which drill kit is free on Friday?'
const sent: ReadonlyArray<ChatMessage> = [
  { role: 'system', content: 'You answer questions about the kit library and its loans.' },
  { role: 'user', content: QUESTION },
]
const delta = (text: string): StepItem => ({
  kind: 'event',
  event: { type: 'content', delta: text },
})
const reply: ChatReply = {
  content: 'Kit D-14 is free.',
  model: 'test-model',
  usage: { inputTokens: 1180, outputTokens: 62, totalTokens: 1242 },
}

interface Ledger {
  readonly member: number[]
  /** What each call settled at, once. */
  readonly agent: number[]
  /** Estimates reserved before each call. */
  readonly reserved: number[]
}

/** A guard over a fake day: each call's estimate is reserved, then settled at its cost. */
const fakeGuard = (ledger: Ledger, refuse = false) =>
  AgentGuard.of({
    admitAction: () => Effect.succeed(admitted),
    checkRateLimit: () => Effect.succeed({ limited: false, retryAfter: 0 }),
    checkActionWindow: () => Effect.succeed(false),
    acquireTaskSlot: () => Effect.succeed(true),
    releaseTaskSlot: () => Effect.void,
    reserveTokens: ({ agent, tokens }) =>
      refuse
        ? Effect.fail(
            new AgentCallRefused({
              agent,
              reason: 'budget-exhausted',
              message: `Daily token budget exhausted for agent '${agent}'.`,
            })
          )
        : Effect.sync(() => {
            ledger.reserved.push(tokens)
            return { agent, day: '2026-11-12', tokens }
          }),
    settleTokens: (_reservation, cost) => Effect.sync(() => ledger.agent.push(cost)),
  })

/** An AI adapter reporting the instance's AI_MAX_TOKENS and the default file bounds; never called. */
const adapterReporting = (maxTokens: number) =>
  AiService.of({
    chat: () => Effect.die('not called'),
    chatStream: () => Stream.die('not called'),
    embed: () => Effect.die('not called'),
    embeddingModel: () => 'none',
    isConfigured: () => true,
    callBounds: () => ({ maxTokens, files: { perFile: 20_000, perTurn: 50_000 } }),
  })

/** A turn metered as the runtime meters it: each reply settled as it is handled. */
const runMetered = (
  call: Stream.Stream<StepItem, AiError>,
  ledger: Ledger,
  { perMember }: { readonly perMember: boolean } = { perMember: true }
): Effect.Effect<void, AiError> =>
  Effect.gen(function* () {
    const meter = yield* meterModelStep(
      {
        agent: { name: 'kit-assistant' },
        chargeMember: perMember
          ? (tokens) => Effect.sync(() => ledger.member.push(tokens))
          : undefined,
      },
      sent
    )
    yield* Stream.runDrain(
      meter
        .track(call)
        .pipe(
          Stream.mapEffect((item) =>
            item.kind === 'reply' ? meter.settle(item.reply) : Effect.void
          )
        )
    )
  }).pipe(Effect.scoped, Effect.provideService(AgentGuard, fakeGuard(ledger)))

const newLedger = (): Ledger => ({ member: [], agent: [], reserved: [] })

describe('meterModelStep', () => {
  test('a call whose reply arrives is charged its reported usage once', async () => {
    const ledger = newLedger()
    await Effect.runPromise(
      runMetered(
        Stream.make(delta('Kit D-14 '), delta('is free.'), { kind: 'reply', reply }),
        ledger
      )
    )
    expect(ledger.member).toEqual([1242])
    expect(ledger.agent).toEqual([1242])
  })

  test('a call stopped mid-stream is charged her message and what streamed, by estimate', async () => {
    const ledger = newLedger()
    const streamed = 'Kit D-14 holds a hammer drill and two batteries.'
    await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* Deferred.make<void>()
        const call = Stream.concat(
          Stream.make(delta(streamed)),
          Stream.fromEffect(Deferred.succeed(first, undefined)).pipe(
            Stream.flatMap(() => Stream.never)
          )
        )
        const fiber = yield* Effect.forkChild(runMetered(call, ledger))
        yield* Deferred.await(first)
        yield* Fiber.interrupt(fiber)
      })
    )
    expect(ledger.member).toEqual([Math.ceil((QUESTION.length + streamed.length) / 4)])
    expect(ledger.agent).toEqual([Math.ceil((QUESTION.length + streamed.length) / 4)])
  })

  test('without an allowance per member, or on a turn no member started, a stopped call still counts toward the agent', async () => {
    const ledger = newLedger()
    const streamed = 'Kit D-14 holds a hammer drill and two batteries.'
    await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* Deferred.make<void>()
        const call = Stream.concat(
          Stream.make(delta(streamed)),
          Stream.fromEffect(Deferred.succeed(first, undefined)).pipe(
            Stream.flatMap(() => Stream.never)
          )
        )
        const fiber = yield* Effect.forkChild(runMetered(call, ledger, { perMember: false }))
        yield* Deferred.await(first)
        yield* Fiber.interrupt(fiber)
      })
    )
    expect(ledger.member).toEqual([])
    expect(ledger.agent).toEqual([Math.ceil((QUESTION.length + streamed.length) / 4)])
  })

  test('a call stopped before its first token is charged her message, never nothing', async () => {
    const ledger = newLedger()
    await Effect.runPromise(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const call = Stream.fromEffect(Deferred.succeed(started, undefined)).pipe(
          Stream.flatMap(() => Stream.never)
        )
        const fiber = yield* Effect.forkChild(runMetered(call, ledger))
        yield* Deferred.await(started)
        yield* Fiber.interrupt(fiber)
      })
    )
    expect(ledger.member).toEqual([Math.ceil(QUESTION.length / 4)])
    expect(ledger.agent).toEqual([Math.ceil(QUESTION.length / 4)])
  })

  test('a call whose stream drops before the reply is charged by estimate', async () => {
    const ledger = newLedger()
    await Effect.runPromise(runMetered(Stream.make(delta('Kit D-14 is')), ledger))
    expect(ledger.member).toEqual([Math.ceil((QUESTION.length + 'Kit D-14 is'.length) / 4)])
    expect(ledger.agent).toEqual([Math.ceil((QUESTION.length + 'Kit D-14 is'.length) / 4)])
  })

  test('a call stopped after its reply arrived is charged that reply, once', async () => {
    const ledger = newLedger()
    await Effect.runPromise(
      Effect.gen(function* () {
        const arrived = yield* Deferred.make<void>()
        const call = Stream.concat(
          Stream.make<StepItem[]>({ kind: 'reply', reply }),
          Stream.fromEffect(Deferred.succeed(arrived, undefined)).pipe(
            Stream.flatMap(() => Stream.never)
          )
        )
        const fiber = yield* Effect.forkChild(runMetered(call, ledger))
        yield* Deferred.await(arrived)
        yield* Fiber.interrupt(fiber)
      })
    )
    expect(ledger.member).toEqual([1242])
    expect(ledger.agent).toEqual([1242])
  })

  test('a provider failure before any token charges nothing; after some, the estimate', async () => {
    const failure = new AiProviderError({
      statusCode: 502,
      message: 'The provider refused the call',
    })
    const before = newLedger()
    await Effect.runPromiseExit(runMetered(Stream.fail(failure), before))
    expect(before.member).toEqual([])
    // Its reservation is given back in full.
    expect(before.agent).toEqual([0])

    const after = newLedger()
    await Effect.runPromiseExit(
      runMetered(Stream.concat(Stream.make(delta('Kit D')), Stream.fail(failure)), after)
    )
    expect(after.member).toEqual([Math.ceil((QUESTION.length + 'Kit D'.length) / 4)])
    expect(after.agent).toEqual([Math.ceil((QUESTION.length + 'Kit D'.length) / 4)])
  })

  test('a reply whose provider reports no usage counts one token per four characters sent and received', async () => {
    const ledger = newLedger()
    const quiet: ChatReply = { content: 'Kit D-14 is free.', model: 'test-model' }
    await Effect.runPromise(runMetered(Stream.make({ kind: 'reply', reply: quiet }), ledger))
    const sentLength = sent.reduce((total, message) => total + String(message.content).length, 0)
    const expected = Math.ceil((sentLength + quiet.content.length) / 4)
    expect(ledger.agent).toEqual([expected])
    expect(ledger.member).toEqual([expected])
  })

  test('the estimate is reserved before the call: what it sends, one token per four characters, plus the 4,096-token answer cap', async () => {
    const ledger = newLedger()
    await Effect.runPromise(runMetered(Stream.make({ kind: 'reply', reply }), ledger))
    const sentLength = sent.reduce((total, message) => total + String(message.content).length, 0)
    expect(ledger.reserved).toEqual([Math.ceil(sentLength / 4) + 4096])
  })

  test("without the agent's maxTokens, the answer cap is the instance's AI_MAX_TOKENS the adapter reports", async () => {
    const ledger = newLedger()
    await Effect.runPromise(
      meterModelStep({ agent: { name: 'kit-assistant' } }, sent).pipe(
        Effect.scoped,
        Effect.provideService(AgentGuard, fakeGuard(ledger)),
        Effect.provideService(AiService, adapterReporting(500))
      )
    )
    const sentLength = sent.reduce((total, message) => total + String(message.content).length, 0)
    expect(ledger.reserved).toEqual([Math.ceil(sentLength / 4) + 500])
  })

  test('a day that cannot hold the call refuses it before the model is asked', async () => {
    const ledger = newLedger()
    const asked: string[] = []
    const call = Stream.fromEffect(Effect.sync(() => asked.push('model'))).pipe(
      Stream.map((): StepItem => ({ kind: 'reply', reply }))
    )
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const meter = yield* meterModelStep({ agent: { name: 'kit-assistant' } }, sent)
        yield* Stream.runDrain(meter.track(call))
      }).pipe(Effect.scoped, Effect.provideService(AgentGuard, fakeGuard(ledger, true)))
    )
    expect(JSON.stringify(exit)).toContain('AgentCallRefused')
    expect(asked).toEqual([])
    expect(ledger.agent).toEqual([])
  })

  test('a disabled agent is refused before its day is reserved and before the model is asked', async () => {
    const ledger = newLedger()
    const exit = await Effect.runPromiseExit(
      meterModelStep({ agent: { name: 'kit-retired', enabled: false } }, sent).pipe(
        Effect.scoped,
        Effect.provideService(AgentGuard, fakeGuard(ledger))
      )
    )
    expect(JSON.stringify(exit)).toContain(
      "Agent 'kit-retired' is disabled and cannot execute actions."
    )
    expect(ledger.reserved).toEqual([])
  })

  test('an interruption between the reservation and the call leaves nothing counted', async () => {
    const ledger = newLedger()
    const reserved = await Effect.runPromise(Deferred.make<void>())
    const fiber = Effect.runFork(
      Effect.gen(function* () {
        yield* meterModelStep({ agent: { name: 'kit-assistant' } }, sent)
        yield* Deferred.succeed(reserved, undefined)
        // The call is never run: interrupted after its reservation, before the model.
        return yield* Effect.never
      }).pipe(Effect.scoped, Effect.provideService(AgentGuard, fakeGuard(ledger)))
    )
    await Effect.runPromise(Deferred.await(reserved))
    await Effect.runPromise(Fiber.interrupt(fiber))
    expect(ledger.reserved).toHaveLength(1)
    expect(ledger.agent).toEqual([0])
  })

  test('a turn bound to no declared agent reserves nothing and settles nothing', async () => {
    const ledger = newLedger()
    await Effect.runPromise(
      Effect.gen(function* () {
        const meter = yield* meterModelStep({}, sent)
        yield* Stream.runDrain(
          meter
            .track(Stream.make<StepItem[]>({ kind: 'reply', reply }))
            .pipe(
              Stream.mapEffect((item) =>
                item.kind === 'reply' ? meter.settle(item.reply) : Effect.void
              )
            )
        )
      }).pipe(Effect.scoped, Effect.provideService(AgentGuard, fakeGuard(ledger)))
    )
    expect(ledger.reserved).toEqual([])
    expect(ledger.agent).toEqual([])
  })
})

/** Reserve one call of an agent bounding its answers at 200 tokens; answer the estimate. */
const reserveFor = async (
  messages: ReadonlyArray<ChatMessage>,
  tools?: ReadonlyArray<ChatToolDefinition>
): Promise<number | undefined> => {
  const ledger = newLedger()
  await Effect.runPromise(
    meterModelStep({ agent: { name: 'kit-assistant', maxTokens: 200 } }, messages, tools).pipe(
      Effect.scoped,
      Effect.provideService(AgentGuard, fakeGuard(ledger))
    )
  )
  return ledger.reserved[0]
}

/**
 * What the estimate counts besides the text: the tool definitions the call
 * offers, an image it sends and a file it quotes are part of what it sends.
 */
describe('meterModelStep, the estimate of what a call sends', () => {
  test('an image the call sends counts 1,600 tokens', async () => {
    const reserved = await reserveFor([
      {
        role: 'user',
        content: [
          { type: 'text', text: QUESTION },
          { type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' },
        ],
      },
    ])
    expect(reserved).toBe(Math.ceil(QUESTION.length / 4) + 1600 + 200)
  })

  test('a file the call quotes counts what may be quoted of it, 20,000 characters by default', async () => {
    const reserved = await reserveFor([
      {
        role: 'user',
        content: [
          { type: 'text', text: QUESTION },
          {
            type: 'file',
            bucket: 'loans',
            key: 'kits/d-14-manual.pdf',
            mediaType: 'application/pdf',
            name: 'd-14-manual.pdf',
          },
        ],
      },
    ])
    expect(reserved).toBe(Math.ceil(QUESTION.length / 4) + 20_000 / 4 + 200)
  })
  test('the tool definitions a call offers raise its estimate by one token per four characters of their serialised form', async () => {
    const tools: ReadonlyArray<ChatToolDefinition> = [
      {
        type: 'function',
        function: {
          name: 'query_kits',
          description: 'Read records from the "kits" table. Read-only.',
          parameters: { type: 'object', properties: { code: { type: 'string' } } },
        },
      },
    ]
    const serialised = JSON.stringify({
      name: 'query_kits',
      description: 'Read records from the "kits" table. Read-only.',
      parameters: { type: 'object', properties: { code: { type: 'string' } } },
    })
    const question: ReadonlyArray<ChatMessage> = [{ role: 'user', content: QUESTION }]
    expect(await reserveFor(question)).toBe(Math.ceil(QUESTION.length / 4) + 200)
    expect(await reserveFor(question, tools)).toBe(
      Math.ceil((QUESTION.length + serialised.length) / 4) + 200
    )
  })
})
