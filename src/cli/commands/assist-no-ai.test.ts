/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AiProviderError } from '@/application/ports/services/ai-service'
import { endedOnFailure } from './assist-no-ai'
import { createAssistSession, type AssistSessionContext, type OutFrame } from './assist-session'
import { freshRequest, type ChosenProvider, type Core } from './assist-session-core'
import type { BuilderInboundFrame } from '@/domain/models/api/config/builder-channel'

/**
 * A request still waiting before it runs, on its AI's check or on the save
 * made before it, when the desktop says no AI may be used now: it ends
 * `no-provider`, never unanswered. Each test holds one wait
 * open, lands `provider: null` while it is held, then lets it go.
 */

/** A promise and the hand that settles it. */
const held = <T>(): { readonly promise: Promise<T>; readonly release: (value: T) => void } => {
  const hand: { release: (value: T) => void } = { release: () => undefined }
  const promise = new Promise<T>((resolve) => {
    hand.release = resolve
  })
  return { promise, release: (value: T) => hand.release(value) }
}

/** A window's session whose reading of the app before a request ends when `noteNames` says. */
const sessionWith = (noteNames: () => Promise<void>) => {
  const sent: OutFrame[] = []
  const waiting: { readonly match: (out: OutFrame) => boolean; readonly go: () => void }[] = []
  /** Settles once the session sends a frame `match` accepts, or has sent one. */
  const sentOne = async (match: (out: OutFrame) => boolean): Promise<void> =>
    new Promise<void>((go) => {
      if (sent.some(match)) go()
      else waiting.push({ match, go })
    })
  const context = {
    tools: {},
    last: { before: undefined, app: undefined },
    history: { noteNames, namesAsOf: () => undefined },
    locale: 'en',
    identity: { name: 'Atelier Lune', logo: null },
    readIdentity: async () => ({ name: 'Atelier Lune', logo: null }),
    transcript: { append: async () => undefined, lines: async () => [] },
    send: (frame: OutFrame) => {
      sent.push(frame)
      waiting.filter((wait) => wait.match(frame)).forEach((wait) => wait.go())
    },
    replay: undefined,
  } as unknown as AssistSessionContext
  return { session: createAssistSession(context), sent, sentOne }
}

const frame = (body: Readonly<Record<string, unknown>>): BuilderInboundFrame =>
  ({ v: 1, ...body }) as unknown as BuilderInboundFrame

const ACCOUNT: ChosenProvider = { kind: 'anthropic', model: 'any-model', apiKey: 'test-key' }

const NO_AI = frame({ type: 'provider', provider: null })
const MESSAGE = frame({ type: 'message', id: 'turn-1', text: 'Add a due date to the invoices' })

/** The frames that answered `turnId`. */
const answersTo = (sent: readonly OutFrame[], turnId: string): readonly OutFrame[] =>
  sent.filter((out) => out['turnId'] === turnId)

const isReady = (out: OutFrame): boolean => out['type'] === 'ready'
const isNoAiReady = (out: OutFrame): boolean => isReady(out) && out['provider'] === null
const answersTurn = (out: OutFrame): boolean => out['turnId'] === 'turn-1'

describe('a request waiting before it runs, when no AI may be used now', () => {
  test('ends no-provider when the "no AI" frame lands while the app is read', async () => {
    const reading = held<undefined>()
    const started = held<undefined>()
    const { session, sent, sentOne } = sessionWith(async () => {
      started.release(undefined)
      return reading.promise
    })
    session.handle(
      frame({
        type: 'provider',
        provider: { kind: 'anthropic', model: 'claude-sonnet-4-5', apiKey: 'test-key' },
      })
    )
    session.handle(MESSAGE)
    await started.promise

    // WHEN: no AI may be used now, while that reading is held
    session.handle(NO_AI)
    await sentOne(isNoAiReady)
    reading.release(undefined)
    await sentOne(answersTurn)

    // THEN: the request ends saying an AI must be chosen first
    expect(answersTo(sent, 'turn-1')).toEqual([
      {
        type: 'error',
        turnId: 'turn-1',
        code: 'no-provider',
        text: 'Choose an AI first, in Settings, then send your message again.',
      },
    ])
    await session.close()
  })

  test('ends no-provider when the "no AI" frame lands during its AI’s check', async () => {
    // A model on this computer whose version answers at once the first time (the choice),
    // and is held the second (the check before the request).
    const version = held<undefined>()
    const checking = held<undefined>()
    const asked = { count: 0 }
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async () => {
        asked.count += 1
        if (asked.count > 1) {
          checking.release(undefined)
          await version.promise
        }
        return Response.json({ version: '0.40.24' })
      },
    })
    try {
      const { session, sent, sentOne } = sessionWith(async () => undefined)
      session.handle(
        frame({
          type: 'provider',
          provider: {
            kind: 'ollama',
            model: 'ministral-3:8b',
            baseUrl: `http://127.0.0.1:${String(server.port)}`,
          },
        })
      )
      await sentOne(isReady)
      session.handle(MESSAGE)
      await checking.promise
      expect(asked.count).toBe(2)

      // WHEN: no AI may be used now, while the check is held
      session.handle(NO_AI)
      await sentOne(isNoAiReady)
      version.release(undefined)
      await sentOne(answersTurn)

      // THEN: the request ends saying an AI must be chosen first
      expect(answersTo(sent, 'turn-1')).toEqual([
        {
          type: 'error',
          turnId: 'turn-1',
          code: 'no-provider',
          text: 'Choose an AI first, in Settings, then send your message again.',
        },
      ])
      await session.close()
    } finally {
      void server.stop(true)
    }
  })
})

describe('a request whose AI was removed just as its call failed', () => {
  test.each([
    [[], 'Choose an AI first, in Settings, then send your message again.'],
    [
      ['Added a due date to Invoices.'],
      'This was done and stays in your app: Added a due date to Invoices. Then the AI stopped, so something may be missing. It can no longer be used for this request. Check your AI in Settings, then ask only for what is missing.',
    ],
  ])('ends as for a removed AI, never unanswered (changes: %j)', (cards, text) => {
    // GIVEN: a request, and no AI held any more
    const sent: OutFrame[] = []
    const state = { ...freshRequest('turn-1', 'Add a due date to the invoices'), cards }
    const core = {
      context: {
        send: (out: OutFrame) => sent.push(out),
        transcript: { append: async () => undefined },
      },
      requests: new Map([[state.turnId, state]]),
      hold: undefined,
      locale: 'en',
    } as unknown as Core

    // WHEN: its model call comes back failed
    endedOnFailure(
      core,
      state,
      new AiProviderError({ statusCode: 500, message: 'refused' }),
      ACCOUNT
    )

    // THEN: the request ends, with nothing left to go on with
    expect(sent).toEqual([{ type: 'error', turnId: 'turn-1', code: 'no-provider', text }])
    expect(state).toMatchObject({ stopped: true, held: undefined })
  })
})

describe('a request whose AI failed after the person chose another one', () => {
  test('is worded for the AI that failed, never for the one chosen since', () => {
    // GIVEN: a request made to an account, and Ollama held since
    const sent: OutFrame[] = []
    const state = freshRequest('turn-1', 'Add a due date to the invoices')
    const core = {
      context: {
        send: (out: OutFrame) => sent.push(out),
        transcript: { append: async () => undefined },
      },
      requests: new Map([[state.turnId, state]]),
      hold: { provider: { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'any-model' } },
      locale: 'en',
    } as unknown as Core

    // WHEN: the call to the account comes back refused
    const refused = new AiProviderError({ statusCode: 401, message: 'refused' })
    endedOnFailure(core, state, refused, ACCOUNT)

    // THEN: the account's key is what the person is told of
    expect(sent).toMatchObject([{ type: 'error', code: 'provider-refused-key' }])
    expect(sent[0]?.['text']).toContain('refused access with your key')
    expect(sent[0]?.['text']).not.toContain('Ollama')
  })
})
