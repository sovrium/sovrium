/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { providerPlaceOf } from './assist-provider'
import { exchangesAnsweredBy, replayOf, type Replay } from './assist-replay'
import {
  emitFor,
  forgetEarlier,
  messagesInUse,
  rememberedFor,
  type ChosenProvider,
  type Core,
  type OutFrame,
  type ProviderHold,
  type RequestState,
} from './assist-session-core'
import type { StoredLine } from './assist-transcript'
import type { ChatMessage } from '@/application/ports/services/ai-service'

/**
 * The window's earlier exchanges stay with the AI they were told to: once the
 * person chooses an AI at another place, no later request is reminded of
 * them, and a waiting request goes on with its own messages only.
 */

const LOCAL: ChosenProvider = { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'm' }
const REMOTE: ChosenProvider = { kind: 'anthropic', model: 'claude', apiKey: 'key' }

const holdOf = (provider: ChosenProvider): ProviderHold =>
  ({ provider, version: undefined, refused: undefined }) as unknown as ProviderHold

const coreWith = (
  provider: ChosenProvider,
  requests: readonly RequestState[],
  replay?: Replay
): Core =>
  ({
    context: { replay },
    requests: new Map(requests.map((state) => [state.turnId, state])),
    hold: holdOf(provider),
    replayReminds: true,
  }) as unknown as Core

const SYSTEM: ChatMessage = { role: 'system', content: 'You change the app.' }
const EARLIER: readonly ChatMessage[] = [
  { role: 'user', content: 'Track my suppliers' },
  { role: 'assistant', content: 'Change made: Added Suppliers.' },
]
const OWN: readonly ChatMessage[] = [
  { role: 'user', content: 'What the app holds now.' },
  { role: 'user', content: 'Show me my suppliers' },
]

const waiting = (provider: ChosenProvider): RequestState => ({
  turnId: 'turn-2',
  text: 'Show me my suppliers',
  changes: [],
  messages: [SYSTEM, ...EARLIER, ...OWN],
  malformed: 0,
  held: undefined,
  stopped: true,
  cancel: new AbortController(),
  said: undefined,
  cards: [],
  reminds: true,
  earlier: EARLIER.length,
  place: providerPlaceOf(provider),
  question: undefined,
  taps: [],
  refused: false,
  outOfReach: false,
  heldWords: [],
})

describe('a change of AI', () => {
  test('no later request is reminded of the exchanges before it', () => {
    const state = waiting(LOCAL)
    forgetEarlier(coreWith(REMOTE, [state]))
    expect(state.reminds).toBe(false)
  })

  test('a waiting request goes on at another place with its own messages only', () => {
    const state = waiting(LOCAL)
    const messages = messagesInUse(coreWith(REMOTE, [state]), state)
    expect(messages).toEqual([SYSTEM, ...OWN])
    expect(state.earlier).toBe(0)
    expect(messagesInUse(coreWith(REMOTE, [state]), state)).toEqual([SYSTEM, ...OWN])
  })

  test('the same AI keeps the earlier exchanges a waiting request opened with', () => {
    const state = waiting(LOCAL)
    expect(messagesInUse(coreWith({ ...LOCAL, model: 'other' }, [state]), state)).toEqual([
      SYSTEM,
      ...EARLIER,
      ...OWN,
    ])
  })
})

const fresh = (): RequestState => ({
  ...waiting(LOCAL),
  turnId: 'turn-3',
  text: 'And my clients?',
  messages: [],
  stopped: false,
  earlier: 0,
  place: '',
})

describe('a new request', () => {
  test('is reminded of the earlier exchanges made with the same AI', () => {
    const before = { ...waiting(LOCAL), said: 'Done.' }
    const state = fresh()
    const core = coreWith(LOCAL, [before, state])
    expect(rememberedFor(core, state)).toEqual([{ person: before.text, said: 'Done.', cards: [] }])
    expect(state.earlier).toBe(1 + 1)
    expect(state.place).toBe(providerPlaceOf(LOCAL))
  })

  test('read after a change of AI that came while it waited, is reminded of nothing before it', () => {
    const before = { ...waiting(LOCAL), said: 'Done.' }
    const state = fresh()
    const core = coreWith(LOCAL, [before, state])
    // The person chose another AI while the request waited on its checkpoint.
    forgetEarlier(core)
    core.hold = holdOf(REMOTE)
    expect(rememberedFor(core, state)).toEqual([])
    expect(state.earlier).toBe(0)
    expect(state.place).toBe(providerPlaceOf(REMOTE))
    expect(state.reminds).toBe(true)
  })
})

/** The app's previous conversation, answered by `provider`. */
const replay = (provider: ChosenProvider): Replay => ({
  exchanges: [
    {
      person: 'Track my growers',
      said: 'Done.',
      cards: ['Added Growers.'],
      place: providerPlaceOf(provider),
    },
  ],
})

/** One earlier exchange, answered by `provider`. */
const answeredBy = (person: string, provider: ChosenProvider) => ({
  person,
  said: 'Done.',
  cards: [],
  place: providerPlaceOf(provider),
})

describe('the previous conversation of the app', () => {
  test("is sent to the AI that answered it, before the window's own exchanges", () => {
    const before = { ...waiting(LOCAL), said: 'Done too.' }
    const state = fresh()
    const core = coreWith(LOCAL, [before, state], replay(LOCAL))
    expect(rememberedFor(core, state)).toEqual([
      { person: 'Track my growers', said: 'Done.', cards: ['Added Growers.'] },
      { person: before.text, said: 'Done too.', cards: [] },
    ])
  })

  test('sends each earlier exchange only to the AI that answered it', () => {
    const mixed: Replay = {
      exchanges: [
        answeredBy('Track my growers', LOCAL),
        answeredBy('Add a price to each order', REMOTE),
        answeredBy('Show the late orders', LOCAL),
      ],
    }
    const state = fresh()
    expect(rememberedFor(coreWith(LOCAL, [state], mixed), state)).toEqual([
      { person: 'Track my growers', said: 'Done.', cards: [] },
      { person: 'Show the late orders', said: 'Done.', cards: [] },
    ])
    expect(rememberedFor(coreWith(REMOTE, [state], mixed), state)).toEqual([
      { person: 'Add a price to each order', said: 'Done.', cards: [] },
    ])
  })

  test('is never sent to another AI, nor after the person chose another one', () => {
    const state = fresh()
    expect(rememberedFor(coreWith(REMOTE, [state], replay(LOCAL)), state)).toEqual([])
    const core = coreWith(LOCAL, [state], replay(LOCAL))
    forgetEarlier(core)
    expect(rememberedFor(core, state)).toEqual([])
  })
})

describe('an event of a request that cannot be kept in the conversation', () => {
  test('is said, then ends the run', async () => {
    const sent: OutFrame[] = []
    const state = fresh()
    const core = {
      ...coreWith(LOCAL, [state]),
      context: {
        send: (out: OutFrame) => sent.push(out),
        transcript: {
          append: async () => {
            throw new Error('no such folder')
          },
        },
      },
    } as unknown as Core
    const said = emitFor(core, state.turnId)({ type: 'content', text: 'Clients added.' })
    const exit = await Effect.runPromiseExit(said)
    expect(exit._tag).toBe('Failure')
    expect(sent).toEqual([{ type: 'content', text: 'Clients added.', turnId: state.turnId }])
  })
})

describe('the words of a request that runs while the person chooses another AI', () => {
  test('are stored under the AI that ran it, and later sent to that AI alone', async () => {
    const lines: StoredLine[] = []
    const state = fresh()
    const core = {
      ...coreWith(LOCAL, [state]),
      context: {
        replay: undefined,
        send: () => undefined,
        transcript: {
          append: async (line: Omit<StoredLine, 'at'>) => {
            lines.push({ at: '2026-12-19T10:00:00Z', ...line })
          },
        },
      },
    } as unknown as Core
    lines.push({
      at: '2026-12-19T10:00:00Z',
      type: 'message',
      turnId: state.turnId,
      text: state.text,
    })
    // The request starts on the local AI.
    rememberedFor(core, state)
    // While it runs, the person chooses the remote AI.
    forgetEarlier(core)
    core.hold = holdOf(REMOTE)
    await Effect.runPromise(
      emitFor(core, state.turnId)({ type: 'content', text: 'Clients added.' })
    )
    expect(lines.at(-1)?.place).toBe(providerPlaceOf(LOCAL))
    const replay = replayOf(lines)
    expect(exchangesAnsweredBy(replay, providerPlaceOf(LOCAL))).toEqual([
      { person: state.text, said: 'Clients added.', cards: [] },
    ])
    expect(exchangesAnsweredBy(replay, providerPlaceOf(REMOTE))).toEqual([])
  })
})
