/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { createAssistSession, type AssistSessionContext, type OutFrame } from './assist-session'
import type { BuilderInboundFrame } from '@/domain/models/api/config/builder-channel'

/**
 * A request the builder itself cannot go on with: it ends once, in words that
 * name no AI, and the next one is taken. Each request here is answered by a
 * model on 127.0.0.1 whose one call has two readings, so the request waits on
 * a question; then a part of the window fails.
 */

const model: { server: ReturnType<typeof Bun.serve> | undefined } = { server: undefined }

beforeEach(() => {
  model.server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) =>
      new URL(request.url).pathname === '/api/version'
        ? Response.json({ version: '0.40.24' })
        : Response.json({
            model: 'm',
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{ function: { name: 'sovrium_add_page', arguments: {} } }],
            },
            done: true,
          }),
  })
})

afterEach(() => {
  void model.server?.stop(true)
})

/** What fails in the window, read at each use. */
interface Broken {
  transcript: boolean
  history: boolean
}

const TWO_READINGS = {
  status: 'refused',
  reason: 'ambiguous',
  summary: 'Which page?',
  choices: [
    { label: 'A list', call: { name: 'add_page', args: { pattern: 'list' } } },
    { label: 'A form', call: { name: 'add_page', args: { pattern: 'form' } } },
  ],
}

/** A window whose request waits on a question, with what can be broken in it. */
const waitingWindow = async () => {
  const sent: OutFrame[] = []
  const waiting: { readonly match: (out: OutFrame) => boolean; readonly go: () => void }[] = []
  const broken: Broken = { transcript: false, history: false }
  const sentOne = async (match: (out: OutFrame) => boolean): Promise<void> =>
    new Promise<void>((go) => {
      if (sent.some(match)) go()
      else waiting.push({ match, go })
    })
  const context = {
    tools: {
      definitions: [{ type: 'function', function: { name: 'sovrium_add_page', parameters: {} } }],
      run: () => Effect.succeed(TWO_READINGS),
      readOnly: () => false,
    },
    last: { before: undefined, app: undefined },
    history: {
      noteNames: async () => undefined,
      namesAsOf: () => undefined,
      stopped: () => {
        if (broken.history) throw new Error('no history')
      },
    },
    consents: { withdraw: () => undefined },
    restore: async () => {
      throw new Error('the disk is full')
    },
    locale: 'en',
    identity: { name: 'Atelier Lune', logo: null },
    readIdentity: async () => ({ name: 'Atelier Lune', logo: null }),
    transcript: {
      append: async () => {
        if (broken.transcript) throw new Error('no such folder')
      },
      lines: async () => [],
    },
    send: (frame: OutFrame) => {
      sent.push(frame)
      waiting.filter((wait) => wait.match(frame)).forEach((wait) => wait.go())
    },
    replay: undefined,
  } as unknown as AssistSessionContext
  const session = createAssistSession(context)
  const handle = (body: Readonly<Record<string, unknown>>): void =>
    session.handle({ v: 1, ...body } as unknown as BuilderInboundFrame)
  const baseUrl = `http://127.0.0.1:${String(model.server?.port)}`
  handle({ type: 'provider', provider: { kind: 'ollama', model: 'm', baseUrl } })
  handle({ type: 'message', id: 'turn-1', text: 'Show me my clients' })
  await sentOne((out) => out['type'] === 'question')
  return { session, handle, sent, sentOne, broken }
}

/** The frames that ended `turnId`, in order. */
const endsOf = (sent: readonly OutFrame[], turnId: string): readonly OutFrame[] =>
  sent.filter((out) => out['turnId'] === turnId && ['error', 'done', 'stopped'].includes(out.type))

const OWN_FAILURE = {
  type: 'error',
  turnId: 'turn-1',
  code: 'internal',
  text: 'Sovrium stopped working on your request. Send it again.',
}

const isNextQuestion = (out: OutFrame): boolean =>
  out['type'] === 'question' && out['turnId'] === 'turn-2'

describe('a going back the builder itself cannot go on with', () => {
  test('is answered as the failure of no request, and the one that waits still does', async () => {
    const { session, handle, sent, sentOne } = await waitingWindow()
    handle({ type: 'restore', checkpointId: 'a-change' })
    await sentOne((out) => out['type'] === 'error')
    expect(sent.at(-1)).toEqual({
      type: 'error',
      code: 'internal',
      text: 'Something went wrong on our side. Try again.',
    })
    expect(endsOf(sent, 'turn-1')).toEqual([])
    await session.close()
  })
})

describe('a request the builder itself cannot go on with', () => {
  test('a Stop that fails before it is said ends the request, saying Sovrium stopped', async () => {
    const { session, handle, sent, sentOne, broken } = await waitingWindow()
    broken.history = true
    handle({ type: 'stop', turnId: 'turn-1' })
    await sentOne((out) => out['type'] === 'error')
    expect(endsOf(sent, 'turn-1')).toEqual([OWN_FAILURE])

    // THEN: the next request is taken
    broken.history = false
    handle({ type: 'message', id: 'turn-2', text: 'Show me my clients' })
    await sentOne(isNextQuestion)
    await session.close()
  })

  test('a Stop said, then not kept in the conversation, ends the request once', async () => {
    const { session, handle, sent, sentOne, broken } = await waitingWindow()
    broken.transcript = true
    handle({ type: 'stop', turnId: 'turn-1' })
    await sentOne((out) => out['type'] === 'stopped')

    // The next request is refused by the same failure: by then the Stop's own was heard.
    handle({ type: 'message', id: 'turn-2', text: 'Show me my clients' })
    await sentOne((out) => out['type'] === 'error' && out['turnId'] === 'turn-2')
    expect(endsOf(sent, 'turn-1').map((out) => out.type)).toEqual(['stopped'])
    await session.close()
  })

  test('an answer that cannot be kept ends the request, and its question no longer waits', async () => {
    const { session, handle, sent, sentOne, broken } = await waitingWindow()
    broken.transcript = true
    handle({ type: 'message', id: 'turn-1', text: 'A list' })
    await sentOne((out) => out['type'] === 'error')
    broken.transcript = false

    // A Stop of a request already over is answered nothing.
    handle({ type: 'stop', turnId: 'turn-1' })
    handle({ type: 'message', id: 'turn-2', text: 'Show me my clients' })
    await sentOne(isNextQuestion)
    expect(endsOf(sent, 'turn-1')).toEqual([OWN_FAILURE])
    await session.close()
  })
})
