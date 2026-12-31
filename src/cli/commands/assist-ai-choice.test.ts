/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createAssistSession, type AssistSessionContext, type OutFrame } from './assist-session'
import type { BuilderInboundFrame } from '@/domain/models/api/config/builder-channel'

/**
 * A request runs only on the AI its check passed, and an address with an
 * empty label in its host is never called. Each race
 * holds the request's check open, lands another choice of AI while it is
 * held, then lets it go. Every address a call is attempted at is recorded:
 * `fetch` is wrapped for the test, and passes on only what goes to a loopback
 * literal, refusing the rest at once as a connection that failed.
 */

/** A promise and the hand that settles it. */
const held = <T>(): { readonly promise: Promise<T>; readonly release: (value: T) => void } => {
  const hand: { release: (value: T) => void } = { release: () => undefined }
  const promise = new Promise<T>((resolve) => {
    hand.release = resolve
  })
  return { promise, release: (value: T) => hand.release(value) }
}

/** Every address a call was attempted at, in order. */
const attempted: string[] = []
const realFetch = globalThis.fetch

const urlOf = (input: unknown): string =>
  input instanceof Request ? input.url : input instanceof URL ? input.href : String(input)

beforeEach(() => {
  attempted.length = 0
  const recording = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = urlOf(input)
    attempted.push(url)
    const host = new URL(url).hostname
    if (host !== '127.0.0.1' && host !== '[::1]') throw new TypeError(`connection failed: ${url}`)
    return realFetch(input as Request, init)
  }
  globalThis.fetch = Object.assign(recording, realFetch) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
})

/** The addresses a model call (not a check) was attempted at. */
const chatCalls = (): readonly string[] =>
  attempted.filter((url) => /\/api\/chat$|\/chat\/completions$/.test(url))

/** The host names (not loopback literals) any call was attempted at. */
const namesCalled = (): readonly string[] =>
  attempted.map((url) => new URL(url).hostname).filter((host) => !/^(?:[\d.]+|\[.*\])$/.test(host))

/** A window's session whose save before a request answers at once. */
const sessionOf = () => {
  const sent: OutFrame[] = []
  const waiting: { readonly match: (out: OutFrame) => boolean; readonly go: () => void }[] = []
  /** Settles once the session sends a frame `match` accepts, or has sent one. */
  const sentOne = async (match: (out: OutFrame) => boolean): Promise<void> =>
    new Promise<void>((go) => {
      if (sent.some(match)) go()
      else waiting.push({ match, go })
    })
  const context = {
    // No operation is offered: the model's reply is words alone.
    tools: { definitions: [], run: () => undefined, readOnly: () => true },
    last: { before: undefined, app: undefined },
    history: { noteNames: async () => undefined, namesAsOf: () => undefined },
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

const message = (id: string): BuilderInboundFrame =>
  frame({ type: 'message', id, text: 'Add a due date to the invoices' })

const ollamaAt = (baseUrl: string, model: string): BuilderInboundFrame =>
  frame({ type: 'provider', provider: { kind: 'ollama', model, baseUrl } })

const compatibleAt = (baseUrl: string): BuilderInboundFrame =>
  frame({
    type: 'provider',
    provider: { kind: 'openai-compatible', model: 'my-model', apiKey: 'sk-local', baseUrl },
  })

const readyFor = (model: string) => (out: OutFrame) =>
  out['type'] === 'ready' && (out['provider'] as { model?: string } | null)?.model === model

/** The last frame of request `turnId`: an error, `done` or `stopped`. */
const ends = (turnId: string) => (out: OutFrame) =>
  out['turnId'] === turnId && ['error', 'done', 'stopped'].includes(out['type'])

const answersTo = (sent: readonly OutFrame[], turnId: string): readonly OutFrame[] =>
  sent.filter((out) => out['turnId'] === turnId)

const NO_PROVIDER = {
  type: 'error',
  turnId: 'turn-1',
  code: 'no-provider',
  text: 'Choose an AI first, in Settings, then send your message again.',
}

/**
 * A model server on 127.0.0.1: it answers its version at once, except the
 * asks `holdAt` names (counted from 1), held until `release`; its chat
 * answers one short reply. `checking` settles when a held ask arrives.
 */
const modelServer = (holdAt: readonly number[]) => {
  const version = held<undefined>()
  const checking = held<undefined>()
  const asks = { count: 0 }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      if (new URL(request.url).pathname === '/api/version') {
        asks.count += 1
        if (holdAt.includes(asks.count)) {
          checking.release(undefined)
          await version.promise
        }
        return Response.json({ version: '0.40.24' })
      }
      return Response.json({
        model: 'model',
        message: { role: 'assistant', content: 'Done.' },
        done: true,
      })
    },
  })
  return {
    port: server.port,
    url: `http://127.0.0.1:${String(server.port)}`,
    checking: checking.promise,
    release: () => version.release(undefined),
    stop: () => void server.stop(true),
  }
}

/** A port nobody listens on: a server opened then closed. */
const deadPort = (): number => {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  const port = server.port ?? 0
  void server.stop(true)
  return port
}

describe('a request runs only on the AI its check passed', () => {
  test('another choice of AI landing during the check: the request reaches neither AI', async () => {
    // GIVEN: AI A, whose check before the request is held (its second version ask)
    const a = modelServer([2])
    const b = modelServer([])
    try {
      const { session, sent, sentOne } = sessionOf()
      session.handle(ollamaAt(a.url, 'ministral-3:8b'))
      await sentOne(readyFor('ministral-3:8b'))
      session.handle(message('turn-1'))
      await a.checking

      // WHEN: the person chooses AI B while A's check is held, then A's check passes
      session.handle(ollamaAt(b.url, 'qwen3:4b'))
      await sentOne(readyFor('qwen3:4b'))
      a.release()
      await sentOne(ends('turn-1'))

      // THEN: the request answers no-provider, and no model call reached A or B
      expect(answersTo(sent, 'turn-1')).toEqual([NO_PROVIDER])
      expect(chatCalls()).toEqual([])
      await session.close()
    } finally {
      a.stop()
      b.stop()
    }
  })

  test('a choice of AI whose check refused it is never run', async () => {
    // GIVEN: AI A, whose check before the request is held
    const a = modelServer([2])
    const nobody = `http://127.0.0.1:${String(deadPort())}`
    try {
      const { session, sent, sentOne } = sessionOf()
      session.handle(ollamaAt(a.url, 'ministral-3:8b'))
      await sentOne(readyFor('ministral-3:8b'))
      session.handle(message('turn-1'))
      await a.checking

      // WHEN: the person chooses an AI nobody answers at, refused by its check, then A's passes
      session.handle(ollamaAt(nobody, 'qwen3:4b'))
      await sentOne((out) => out['type'] === 'error' && out['turnId'] === undefined)
      a.release()
      await sentOne(ends('turn-1'))

      // THEN: the refused AI is sent nothing, and the request answers no-provider
      expect(chatCalls()).toEqual([])
      expect(answersTo(sent, 'turn-1')).toEqual([NO_PROVIDER])
      await session.close()
    } finally {
      a.stop()
    }
  })

  test('an address on this computer is called only at the literal its check named', async () => {
    // GIVEN: AI A, whose check before the request is held, and AI B kept by its name
    // (localhost), whose own server holds 127.0.0.1 only and whose first check is held
    const a = modelServer([2])
    const b = modelServer([1])
    try {
      const { session, sent, sentOne } = sessionOf()
      session.handle(ollamaAt(a.url, 'ministral-3:8b'))
      await sentOne(readyFor('ministral-3:8b'))
      session.handle(message('turn-1'))
      await a.checking

      // WHEN: B is chosen and its check is still held as A's passes
      session.handle(ollamaAt(`http://localhost:${String(b.port)}`, 'qwen3:4b'))
      await b.checking
      a.release()
      await sentOne(ends('turn-1'))
      b.release()
      await sentOne(readyFor('qwen3:4b'))

      // AND: a request made once B's check passed
      session.handle(message('turn-2'))
      await sentOne(ends('turn-2'))

      // THEN: no call was ever attempted at the name, only at 127.0.0.1
      expect(answersTo(sent, 'turn-1')).toEqual([NO_PROVIDER])
      expect(namesCalled()).toEqual([])
      expect(chatCalls()).toEqual([`http://127.0.0.1:${String(b.port)}/api/chat`])
      await session.close()
    } finally {
      a.stop()
      b.stop()
    }
  })
})

describe('an address with an empty label in its host', () => {
  // The person's own server, on 127.0.0.1 at the port each address names.
  const server = modelServer([])
  const port = String(server.port)
  const EMPTY_LABELS = [
    `https://localhost..:${port}/v1`,
    `http://localhost..:${port}/v1`,
    `http://a..localhost:${port}/v1`,
    `http://.localhost:${port}/v1`,
    `https://a..localhost:${port}/v1`,
    `https://.localhost:${port}/v1`,
  ]

  for (const address of EMPTY_LABELS) {
    test(`${address} is refused, and nothing is ever sent to it`, async () => {
      // GIVEN: a window's session
      const { session, sent, sentOne } = sessionOf()

      // WHEN: that address is chosen, then a request is made
      session.handle(compatibleAt(address))
      await sentOne((out) => out['type'] === 'ready' || out['type'] === 'error')
      session.handle(message('turn-1'))
      await sentOne(ends('turn-1'))

      // THEN: the choice is refused, the request ends in an error, and no call was attempted
      expect(sent.find((out) => out['turnId'] === undefined && out['type'] !== 'ready')).toEqual(
        expect.objectContaining({ type: 'error', code: 'endpoint-untrusted' })
      )
      expect(answersTo(sent, 'turn-1').map((out) => out['type'])).toEqual(['error'])
      expect(attempted).toEqual([])
      await session.close()
    })
  }

  afterAll(() => server.stop())
})
