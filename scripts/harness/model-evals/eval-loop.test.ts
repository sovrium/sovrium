/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { NOT_RUN_CONTENT } from '@/application/use-cases/agents/agent-turn-calls'
import { READY_CALL_REMINDER } from '@/application/use-cases/ai/assist-model-call'
import { CHOICE_QUESTION_WORDS, NOTHING_CHANGED_WORDS } from '@/cli/commands/assist-choices'
import {
  startFakeLlmServer,
  type FakeLlmServer,
  type FakeLlmTurn,
} from '../../../specs/fixtures/fake-llm-server'
import { PERSON_ANSWERS_MAX, answerOfTaps, scriptedPerson } from './eval-guided'
import {
  ANSWER_KEPT_BYTES,
  keptAnswer,
  rejectedToolOf,
  runConversation,
  type ConversationInput,
} from './eval-loop'
import { makeCostMeter } from './eval-providers'
import { UNIQUE_EMAIL } from './scenarios/unique-email'
import type { EndedRequest } from './eval-builder'
import type { McpToolResult } from './eval-mcp-session'
import type { ChatMessage } from './eval-wire'

const servers: FakeLlmServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

const TOOLS = [
  { name: 'app_config_read', description: 'Read the config.', inputSchema: { type: 'object' } },
]

const converse = async (
  script: ReadonlyArray<FakeLlmTurn>,
  overrides: Partial<ConversationInput> = {}
) => {
  const server = await startFakeLlmServer({ script })
  servers.push(server)
  const calls: string[] = []
  const outcome = await Effect.runPromise(
    runConversation({
      baseUrl: server.baseUrl,
      model: 'fake-model',
      headers: () => ({ 'content-type': 'application/json' }),
      price: [0, 0],
      meter: makeCostMeter(0),
      system: 'system',
      request: 'Add a field.',
      tools: TOOLS,
      callTool: (name): Effect.Effect<McpToolResult> => {
        calls.push(name)
        return Effect.succeed({ text: '{"config":{}}', isError: false })
      },
      maxActions: 3,
      ...overrides,
    })
  )
  return { outcome, calls, server }
}

const READ = { name: 'app_config_read', arguments: {} }

describe('runConversation', () => {
  test('a call, then an answer: one action, tokens summed over both turns', async () => {
    const { outcome, calls } = await converse([
      { kind: 'tool_calls', calls: [READ], usage: { promptTokens: 100, completionTokens: 10 } },
      { kind: 'text', content: 'Done.', usage: { promptTokens: 150, completionTokens: 5 } },
    ])
    expect(outcome.stop).toBe('answered')
    expect(outcome.actions).toBe(1)
    expect(calls).toEqual(['app_config_read'])
    expect(outcome.promptTokens + outcome.completionTokens).toBe(265)
    expect(outcome.finalText).toBe('Done.')
  })

  test('malformed calls cost an action, reach no tool, and the loop goes on', async () => {
    const { outcome, calls, server } = await converse([
      {
        kind: 'malformed',
        fault: 'arguments-not-json',
        call: { name: 'app_config_read', arguments: { path: 'app.yaml' } },
      },
      { kind: 'malformed', fault: 'unknown-tool', call: READ },
      { kind: 'malformed', fault: 'missing-call-id', call: READ },
      { kind: 'text', content: 'Done.' },
    ])
    expect(outcome.stop).toBe('answered')
    expect(outcome.toolCalls.map((call) => call.malformed)).toEqual([
      'arguments-not-json',
      'unknown-tool',
      'missing-call-id',
    ])
    // Only the call with a missing id was executable; the other two never reached the verb.
    expect(calls).toEqual(['app_config_read'])
    // The model was told: each error came back to it as a tool message.
    const lastMessages = JSON.stringify(server.requests()[3]?.messages)
    expect(lastMessages).toContain('not valid JSON')
    // An unoffered tool is answered in the engine's refusal shape, nearest offered tools suggested.
    expect(lastMessages).toContain('\\"reason\\":\\"unknown-name\\"')
    expect(outcome.toolCalls[1]).toMatchObject({
      isError: true,
      name: 'tool_that_was_never_offered',
    })
    expect(JSON.parse(outcome.toolCalls[1]?.answer ?? '')).toMatchObject({
      status: 'refused',
      reason: 'unknown-name',
      suggestions: ['app_config_read'],
    })
  })

  test('a call written as JSON text ends the conversation and is counted', async () => {
    const { outcome, calls } = await converse([
      { kind: 'malformed', fault: 'tool-call-in-content', call: READ },
    ])
    expect(outcome.stop).toBe('answered')
    expect(outcome.callsWrittenAsText).toBe(1)
    expect(calls).toEqual([])
  })

  test('the action budget stops a model that keeps calling', async () => {
    const { outcome } = await converse(
      [1, 2, 3].map(() => ({ kind: 'tool_calls', calls: [READ] }) satisfies FakeLlmTurn),
      { maxActions: 2 }
    )
    expect(outcome.stop).toBe('action-budget')
    expect(outcome.actions).toBe(2)
  })

  test('a provider failure is a stop reason, not a crash', async () => {
    const { outcome } = await converse([{ kind: 'malformed', fault: 'http-500' }])
    expect(outcome.stop).toBe('provider-error')
    expect(outcome.providerError).toContain('HTTP 500')
  })

  test('a request that outlives its timeout stops as request-timeout, not a provider error', async () => {
    const silent = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      // Never answers: the harness's own timeout is the only way out.
      fetch: () => new Promise<Response>(() => undefined),
    })
    try {
      const outcome = await Effect.runPromise(
        runConversation({
          baseUrl: `http://127.0.0.1:${String(silent.port)}`,
          model: 'm',
          headers: () => ({ 'content-type': 'application/json' }),
          price: [0, 0],
          meter: makeCostMeter(0),
          system: 'system',
          request: 'Add a field.',
          tools: TOOLS,
          callTool: () => Effect.succeed({ text: '', isError: false }),
          maxActions: 3,
          requestTimeoutMs: 200,
        })
      )
      expect(outcome.stop).toBe('request-timeout')
      expect(outcome.providerError).toBe('no answer within 0.2 s')
    } finally {
      await silent.stop(true)
    }
  })

  test('the spend ceiling stops the run before the next request', async () => {
    const meter = makeCostMeter(0.000_001)
    const { outcome, server } = await converse(
      [
        { kind: 'tool_calls', calls: [READ], usage: { promptTokens: 1000, completionTokens: 0 } },
        { kind: 'text', content: 'never asked' },
      ],
      { price: [1, 1], meter }
    )
    expect(outcome.stop).toBe('cost-cap')
    expect(server.requests()).toHaveLength(1)
    expect(meter.spent()).toBeCloseTo(0.001)
  })
})

/** A fake Ollama daemon: refuses the first turn as Ollama does a call to an unlisted tool, then answers. */
const refusingDaemon = (turns: ReadonlyArray<Record<string, unknown>>, refused = 1) => {
  const bodies: Array<Record<string, unknown>> = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      bodies.push((await request.json()) as Record<string, unknown>)
      if (bodies.length <= refused)
        return Response.json({ error: "tool 'studio_config_search' not found" }, { status: 500 })
      return Response.json(turns[bodies.length - refused - 1] ?? turns.at(-1))
    },
  })
  return { server, bodies, baseUrl: `http://127.0.0.1:${String(server.port)}` }
}

describe('a call to a tool the model was not offered never ends the run', () => {
  test('rejectedToolOf reads both of Ollama error shapes, and nothing else', () => {
    expect(rejectedToolOf(500, `{"error":"tool 'studio_config_search' not found"}`)).toBe(
      'studio_config_search'
    )
    expect(
      rejectedToolOf(
        500,
        `{"error":{"message":"tool 'studio_config_write_file' not found","type":"api_error"}}`
      )
    ).toBe('studio_config_write_file')
    // A missing MODEL, another status, another message: a provider error as before.
    expect(rejectedToolOf(404, `{"error":"model 'qwen2.5:7b' not found"}`)).toBeUndefined()
    expect(rejectedToolOf(500, `{"error":"model 'qwen2.5:7b' not found"}`)).toBeUndefined()
    expect(rejectedToolOf(400, `{"error":"tool 'x' not found"}`)).toBeUndefined()
  })

  test('the daemon refused the call: answered as the engine answers, one action, and the turn goes on', async () => {
    const daemon = refusingDaemon([
      {
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [{ function: { name: 'app_config_read', arguments: {} } }],
        },
      },
      { message: { role: 'assistant', content: 'Done.' } },
    ])
    try {
      const asked: string[] = []
      const outcome = await Effect.runPromise(
        runConversation({
          baseUrl: daemon.baseUrl,
          wire: 'ollama-native',
          model: 'ministral-3:3b',
          headers: () => ({ 'content-type': 'application/json' }),
          price: [0, 0],
          meter: makeCostMeter(0),
          system: 'system',
          request: 'Add a field.',
          tools: TOOLS,
          callTool: () => Effect.succeed({ text: '{"config":{}}', isError: false }),
          answerUnoffered: (name) => {
            asked.push(name)
            return Effect.succeed({
              text: '{"status":"refused","reason":"unknown-name","summary":"No tool is named studio_config_search, so nothing was done.","suggestions":["app_config_read"]}',
              isError: true,
            })
          },
          maxActions: 3,
        })
      )
      expect(outcome.stop).toBe('answered')
      expect(outcome.providerError).toBeUndefined()
      expect(outcome.actions).toBe(2)
      expect(asked).toEqual(['studio_config_search'])
      expect(outcome.toolCalls[0]).toMatchObject({
        name: 'studio_config_search',
        arguments: undefined,
        malformed: 'unknown-tool',
        isError: true,
        rejectedBy: 'provider',
      })
      // The next request carries the call and the engine-shaped answer, named by its tool.
      const second = daemon.bodies[1]?.['messages'] as ReadonlyArray<Record<string, unknown>>
      expect(second.at(-2)).toEqual({
        role: 'assistant',
        content: '',
        tool_calls: [{ function: { name: 'studio_config_search', arguments: {} } }],
      })
      expect(second.at(-1)).toMatchObject({ role: 'tool', tool_name: 'studio_config_search' })
      expect(String(second.at(-1)?.['content'])).toContain('unknown-name')
    } finally {
      await daemon.server.stop(true)
    }
  })

  test('a refused call still costs an action: the budget stops a model that keeps inventing', async () => {
    const daemon = refusingDaemon([], 10)
    try {
      const outcome = await Effect.runPromise(
        runConversation({
          baseUrl: daemon.baseUrl,
          wire: 'ollama-native',
          model: 'm',
          headers: () => ({ 'content-type': 'application/json' }),
          price: [0, 0],
          meter: makeCostMeter(0),
          system: 'system',
          request: 'Add a field.',
          tools: TOOLS,
          callTool: () => Effect.succeed({ text: '', isError: false }),
          maxActions: 2,
        })
      )
      expect(outcome.stop).toBe('action-budget')
      expect(outcome.actions).toBe(2)
      expect(outcome.toolCalls.every((call) => call.rejectedBy === 'provider')).toBe(true)
    } finally {
      await daemon.server.stop(true)
    }
  })
})

describe('the builder’s one-time reminder', () => {
  const HANDED = JSON.stringify({
    status: 'refused',
    summary: 'Call add_entities {"entities":[{"name":"Suppliers"}]} to add them.',
  })
  const handing = (overrides: Partial<ConversationInput>) =>
    converse(
      [
        { kind: 'tool_calls', calls: [READ] },
        { kind: 'text', content: 'Should I add Suppliers?' },
        { kind: 'tool_calls', calls: [READ] },
        { kind: 'text', content: 'Done.' },
      ],
      {
        callTool: () => Effect.succeed({ text: HANDED, isError: false }),
        ...overrides,
      }
    )

  test('with remind, words after a handed call get the reminder once, and the call follows', async () => {
    const { outcome, server } = await handing({ remind: true })
    expect(outcome.reminder).toEqual({ sent: 1, callFollowed: true })
    expect(outcome.actions).toBe(2)
    expect(outcome.finalText).toBe('Done.')
    // The reminder's words are the product's own.
    expect(JSON.stringify(server.requests()[2]?.messages)).toContain(READY_CALL_REMINDER)
  })

  test('without remind, the run ends on the words, as before', async () => {
    const { outcome } = await handing({})
    expect(outcome.reminder).toEqual({ sent: 0, callFollowed: false })
    expect(outcome.finalText).toBe('Should I add Suppliers?')
  })

  test('a second reply with words is kept: the reminder goes once', async () => {
    const { outcome } = await converse(
      [
        { kind: 'tool_calls', calls: [READ] },
        { kind: 'text', content: 'Should I?' },
        { kind: 'text', content: 'Tell me first.' },
      ],
      { callTool: () => Effect.succeed({ text: HANDED, isError: false }), remind: true }
    )
    expect(outcome.reminder).toEqual({ sent: 1, callFollowed: false })
    expect(outcome.finalText).toBe('Tell me first.')
  })
})

describe('runConversation with the builder’s person', () => {
  const CHANGE_TOOLS = [
    { name: 'sovrium_change', description: 'Change a setting.', inputSchema: { type: 'object' } },
  ]
  const ON_THE_KIND = {
    name: 'sovrium_change',
    arguments: { thing: 'Customers', setting: 'unique', value: true },
  }
  const CHOICES = JSON.stringify({
    status: 'refused',
    reason: 'invalid-arguments',
    summary: 'Customers is a kind of thing: unique is set on one of its details.',
    choices: [
      {
        label: 'Name',
        call: {
          name: 'change',
          args: { thing: 'Name', in: 'Customers', setting: 'unique', value: true },
        },
      },
      {
        label: 'Email',
        call: {
          name: 'change',
          args: { thing: 'Email', in: 'Customers', setting: 'unique', value: true },
        },
      },
    ],
  })
  const DONE = '{"status":"done","changed":[{"kind":"field","name":"Email"}]}'

  const guided = (
    script: ReadonlyArray<FakeLlmTurn>,
    answers: (args: Readonly<Record<string, unknown>>) => string
  ) => {
    const made: Array<Readonly<Record<string, unknown>>> = []
    return converse(script, {
      tools: CHANGE_TOOLS,
      maxActions: Number.POSITIVE_INFINITY,
      person: scriptedPerson(UNIQUE_EMAIL, 'en'),
      callTool: (_name, args) => {
        made.push(args)
        return Effect.succeed({ text: answers(args), isError: false })
      },
    }).then((result) => ({ ...result, made }))
  }

  test('a refusal with choices pauses: the person taps the one meant, the builder makes its call', async () => {
    const { outcome, made, server } = await guided(
      [
        { kind: 'tool_calls', calls: [ON_THE_KIND] },
        { kind: 'text', content: 'Email is now unique.' },
      ],
      (args) => (args['thing'] === 'Customers' ? CHOICES : DONE)
    )
    expect(made.map((args) => args['thing'])).toEqual(['Customers', 'Email'])
    expect(outcome.person).toEqual({ asked: 1, tapped: ['Email'], said: 0, nothingChanged: false })
    // The tap is the person's, not a model action.
    expect(outcome.actions).toBe(1)
    expect(outcome.toolCalls.map((call) => call.tappedBy)).toEqual([undefined, 'Email'])
    // The model never read the choices: the answer to its own call tells the tap and the call made.
    const read = JSON.stringify(server.requests()[1]?.messages)
    // In the builder's own words, imported, never retyped here.
    const tap = {
      label: 'Email',
      name: String(outcome.toolCalls[1]?.name),
      args: outcome.toolCalls[1]?.arguments ?? {},
    }
    expect(read).toContain(JSON.stringify(answerOfTaps([tap], DONE)).slice(1, -1))
    expect(read.match(/"tool_calls"/g)).toHaveLength(1)
    expect(read).not.toContain('is a kind of thing')
    expect(outcome.finalText).toBe('Email is now unique.')
  })

  test('a call after the one that paused is not made, and the model is told so in the builder’s words', async () => {
    const LATER = {
      name: 'sovrium_change',
      arguments: { thing: 'Phone', in: 'Customers', setting: 'required', value: true },
    }
    const { outcome, made, server } = await guided(
      [
        { kind: 'tool_calls', calls: [ON_THE_KIND, LATER] },
        { kind: 'text', content: 'Email is now unique.' },
      ],
      (args) => (args['thing'] === 'Customers' ? CHOICES : DONE)
    )
    // The model's first call, then the tap's: never the call that came after the pause.
    expect(made.map((args) => args['thing'])).toEqual(['Customers', 'Email'])
    const answers = (server.requests()[1]?.messages ?? []).filter(({ role }) => role === 'tool')
    expect(answers).toHaveLength(2)
    expect(String(answers[0]?.['content'])).toContain('The person chose')
    expect(answers[1]?.['content']).toBe(NOT_RUN_CONTENT)
    expect(outcome.toolCalls.map((call) => call.answer)).toContain(NOT_RUN_CONTENT)
  })

  test('no choice is the one meant: the person answers with their request', async () => {
    const offPage = CHOICES.replaceAll('"change"', '"add_page"')
    const { outcome, made, server } = await guided(
      [
        { kind: 'tool_calls', calls: [ON_THE_KIND] },
        { kind: 'text', content: 'I could not do it.' },
      ],
      () => offPage
    )
    expect(made).toHaveLength(1)
    expect(outcome.person).toMatchObject({ asked: 1, tapped: [], said: 1 })
    expect(JSON.stringify(server.requests()[1]?.messages)).toContain(
      `Not made. The person says: ${UNIQUE_EMAIL.request}`
    )
    // Nothing changed once an operation refused: the builder says so first, then the model's words.
    expect(outcome.person?.nothingChanged).toBe(true)
    expect(outcome.finalText).toBe(`${NOTHING_CHANGED_WORDS.en}\n\nI could not do it.`)
  })

  test('choices after every tap: past the questions answered, the person leaves it on the question', async () => {
    const { outcome } = await guided([{ kind: 'tool_calls', calls: [ON_THE_KIND] }], () => CHOICES)
    expect(outcome.person?.asked).toBe(PERSON_ANSWERS_MAX)
    expect(outcome.stop).toBe('answered')
    expect(outcome.finalText).toBe(CHOICE_QUESTION_WORDS.en)
  })

  test('without a person the model reads the choices itself, and its words stand alone', async () => {
    const { outcome } = await converse(
      [
        { kind: 'tool_calls', calls: [ON_THE_KIND] },
        { kind: 'text', content: 'I could not do it.' },
      ],
      { tools: CHANGE_TOOLS, callTool: () => Effect.succeed({ text: CHOICES, isError: false }) }
    )
    expect(outcome.person).toBeUndefined()
    expect(outcome.finalText).toBe('I could not do it.')
  })
})

describe('runConversation outside the builder, with the person’s answer to a question', () => {
  test('a question is answered once in the person’s words, and the model goes on', async () => {
    const { outcome, calls, server } = await converse(
      [
        { kind: 'text', content: 'Suppliers don’t exist yet. Shall I add them?' },
        { kind: 'tool_calls', calls: [READ] },
        { kind: 'text', content: 'Your suppliers are listed at /suppliers.' },
      ],
      { answers: 'Yes, add them.' }
    )
    expect(outcome.answeredQuestion).toBe(true)
    expect(outcome.stop).toBe('answered')
    expect(calls).toEqual(['app_config_read'])
    expect(outcome.finalText).toBe('Your suppliers are listed at /suppliers.')
    // The model read the person's answer after its question.
    const read = server.requests()[1]?.messages ?? []
    expect(read.at(-1)).toEqual({ role: 'user', content: 'Yes, add them.' })
  })

  test('only once: a second question ends the run on it, and a statement is never answered', async () => {
    const asked = await converse(
      [
        { kind: 'text', content: 'Shall I add them?' },
        { kind: 'text', content: 'Which name should they have?' },
      ],
      { answers: 'Yes, add them.' }
    )
    expect(asked.outcome.answeredQuestion).toBe(true)
    expect(asked.outcome.finalText).toBe('Which name should they have?')
    const told = await converse([{ kind: 'text', content: 'I could not do it.' }], {
      answers: 'Yes, add them.',
    })
    expect(told.outcome.answeredQuestion).toBe(false)
    expect(told.outcome.finalText).toBe('I could not do it.')
  })

  test('in the builder the answer opens a new request: the follow-up opening, fresh tools and budget', async () => {
    const ended: EndedRequest[] = []
    const used: string[] = []
    const next = (): Effect.Effect<McpToolResult> => {
      used.push('next')
      return Effect.succeed({ text: '{"config":{}}', isError: false })
    }
    const opening: ReadonlyArray<ChatMessage> = [
      { role: 'system', content: 'builder system, the app as it now stands' },
      { role: 'user', content: 'Add a field.' },
      { role: 'assistant', content: 'Shall I add them?' },
      { role: 'user', content: 'Yes, add them.' },
    ]
    const { outcome, server } = await converse(
      [
        { kind: 'tool_calls', calls: [READ] },
        { kind: 'text', content: 'Shall I add them?' },
        { kind: 'tool_calls', calls: [READ] },
        { kind: 'text', content: 'Which name should they have?' },
      ],
      {
        answers: 'Yes, add them.',
        person: scriptedPerson(UNIQUE_EMAIL, 'en'),
        followUp: (request) => {
          ended.push(request)
          return Effect.succeed(opening)
        },
        callTool: () => {
          used.push('first')
          return Effect.succeed({ text: '{"config":{}}', isError: false })
        },
        nextCallTool: () => next,
        turnCap: 2,
      }
    )
    // The request that ended is handed over whole: the model's last words and its calls.
    expect(ended).toEqual([
      {
        said: 'Shall I add them?',
        calls: [{ name: 'app_config_read', args: {}, answer: '{"config":{}}' }],
      },
    ])
    // The new request opens on the follow-up's messages alone, never on the old conversation.
    expect(server.requests()[2]?.messages).toEqual(opening)
    // Each request calls through its own tools, on its own step budget (2 turns each here).
    expect(used).toEqual(['first', 'next'])
    expect(outcome.turns).toBe(4)
    // Only once: the second question ends the run on it.
    expect(outcome.answeredQuestion).toBe(true)
    expect(outcome.stop).toBe('answered')
    expect(outcome.finalText).toBe('Which name should they have?')
    // The transcript keeps both requests.
    expect(outcome.transcript.filter((message) => message.role === 'system')).toHaveLength(2)
  })

  test('in the builder, without answers, a question ends the run on it', async () => {
    const { outcome } = await converse([{ kind: 'text', content: 'Shall I add them?' }], {
      person: scriptedPerson(UNIQUE_EMAIL, 'en'),
      followUp: () => Effect.succeed([]),
    })
    expect(outcome.answeredQuestion).toBeUndefined()
    expect(outcome.finalText).toBe('Shall I add them?')
  })

  test('without answers a question ends the run, and the outcome says nothing about it', async () => {
    const { outcome } = await converse([{ kind: 'text', content: 'Shall I add them?' }])
    expect(outcome.answeredQuestion).toBeUndefined()
    expect(outcome.finalText).toBe('Shall I add them?')
  })
})

describe('keptAnswer', () => {
  test('keeps a short answer whole and cuts a long one on a character, saying so', () => {
    expect(keptAnswer('{"ok":true}')).toBe('{"ok":true}')
    const long = 'é'.repeat(ANSWER_KEPT_BYTES)
    const kept = keptAnswer(long)
    expect(kept.endsWith(`… [${String(ANSWER_KEPT_BYTES * 2)} bytes, cut]`)).toBe(true)
    expect(kept).not.toContain('\uFFFD')
    expect(Buffer.byteLength(kept.split('…')[0] ?? '', 'utf-8')).toBeLessThanOrEqual(
      ANSWER_KEPT_BYTES
    )
  })
})

describe('runConversation over Ollama native /api/chat', () => {
  test('sends the settings, executes the call, and answers the tool by name', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const answers = [
      {
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [{ function: { name: 'app_config_read', arguments: {} } }],
        },
        prompt_eval_count: 900,
        eval_count: 12,
      },
      { message: { role: 'assistant', content: 'Done.' }, prompt_eval_count: 950, eval_count: 3 },
    ]
    const native = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: async (request) => {
        if (new URL(request.url).pathname !== '/api/chat') return new Response('', { status: 404 })
        bodies.push((await request.json()) as Record<string, unknown>)
        return Response.json(answers[bodies.length - 1] ?? answers[1])
      },
    })
    try {
      const calls: string[] = []
      const outcome = await Effect.runPromise(
        runConversation({
          baseUrl: `http://127.0.0.1:${String(native.port)}`,
          wire: 'ollama-native',
          settings: { numCtx: 32_768, think: false, temperature: 0.1 },
          model: 'qwen2.5:7b',
          headers: () => ({ 'content-type': 'application/json' }),
          price: [0, 0],
          meter: makeCostMeter(0),
          system: 'system',
          request: 'Add a field.',
          tools: TOOLS,
          callTool: (name) => {
            calls.push(name)
            return Effect.succeed({ text: '{"config":{}}', isError: false })
          },
          maxActions: 3,
        })
      )
      expect(outcome.stop).toBe('answered')
      expect(calls).toEqual(['app_config_read'])
      // A native call has no id by design: never charged to the model as missing-call-id.
      expect(outcome.toolCalls[0]?.malformed).toBeUndefined()
      expect(outcome.promptTokens + outcome.completionTokens).toBe(1865)
      expect(outcome.tokensEstimated).toBe(false)
      expect(bodies[0]).toMatchObject({
        think: false,
        stream: false,
        options: { num_ctx: 32_768, temperature: 0.1 },
      })
      expect((bodies[1]?.['messages'] as ReadonlyArray<unknown>).at(-1)).toEqual({
        role: 'tool',
        content: '{"config":{}}',
        tool_name: 'app_config_read',
      })
    } finally {
      await native.stop(true)
    }
  })
})

/** A provider answering each request with the next body, on the OpenAI wire. */
const scriptedProvider = (bodies: ReadonlyArray<Record<string, unknown>>) => {
  const requests: Array<Record<string, unknown>> = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      requests.push((await request.json()) as Record<string, unknown>)
      return Response.json(bodies[requests.length - 1] ?? bodies.at(-1))
    },
  })
  return { server, requests, baseUrl: `http://127.0.0.1:${String(server.port)}` }
}

const THINKING = {
  type: 'thinking',
  thinking: [{ type: 'text', text: 'Shall I read the config first?' }],
}

/** One chat completion in Mistral's reasoning shape: `content` is a list of parts. */
const listShaped = (
  content: ReadonlyArray<unknown>,
  rest: { readonly toolCalls?: ReadonlyArray<unknown>; readonly finish?: string } = {}
) => ({
  object: 'chat.completion',
  model: 'mistral-large-4-0',
  choices: [
    {
      index: 0,
      finish_reason: rest.finish ?? (rest.toolCalls === undefined ? 'stop' : 'tool_calls'),
      message: { role: 'assistant', tool_calls: rest.toolCalls ?? null, content },
    },
  ],
  usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
})

/** One conversation with a reasoning model answering `bodies`, and what it was sent. */
const converseWith = async (bodies: ReadonlyArray<Record<string, unknown>>) => {
  const provider = scriptedProvider(bodies)
  try {
    const outcome = await Effect.runPromise(
      runConversation({
        baseUrl: provider.baseUrl,
        model: 'mistral-large-4-0',
        headers: () => ({ 'content-type': 'application/json' }),
        price: [0, 0],
        meter: makeCostMeter(0),
        system: 'system',
        request: 'Add a field.',
        tools: TOOLS,
        callTool: () => Effect.succeed({ text: '{"config":{}}', isError: false }),
        maxActions: 3,
      })
    )
    return { outcome, requests: provider.requests }
  } finally {
    await provider.server.stop(true)
  }
}

describe('a reply whose content is a list of parts (Mistral reasoning models)', () => {
  const CALL = {
    id: 'D681PevKs',
    type: 'function',
    function: { name: 'app_config_read', arguments: '{}' },
    index: 0,
  }

  test('its call is made and its last text is the answer, with the reasoning in neither', async () => {
    const { outcome, requests } = await converseWith([
      listShaped([THINKING, { type: 'text', text: 'I read it first.' }], { toolCalls: [CALL] }),
      listShaped([THINKING, { type: 'text', text: 'Done: the field is there.' }]),
    ])
    expect(outcome.stop).toBe('answered')
    expect(outcome.toolCalls.map((call) => call.name)).toEqual(['app_config_read'])
    expect(outcome.toolCalls[0]?.malformed).toBeUndefined()
    expect(outcome.finalText).toBe('Done: the field is there.')
    expect(outcome.promptTokens + outcome.completionTokens).toBe(300)
    expect(outcome.cutAnswers).toBe(0)
    // Replayed as the builder replays a step: its text and its calls, no reasoning.
    expect((requests[1]?.['messages'] as ReadonlyArray<unknown>)[2]).toEqual({
      role: 'assistant',
      content: 'I read it first.',
      tool_calls: [CALL],
    })
  })

  test('a reply that spent the answer limit on reasoning ends without a word, and is counted cut', async () => {
    const { outcome } = await converseWith([listShaped([THINKING], { finish: 'length' })])
    expect(outcome.stop).toBe('answered')
    expect(outcome.finalText).toBe('')
    expect(outcome.cutAnswers).toBe(1)
  })
})
