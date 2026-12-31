/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AiProviderError,
  AiService,
  type ChatInput,
  type ChatReply,
  type ChatToolCall,
} from '@/application/ports/services/ai-service'
import { BrowserFailure } from '@/application/ports/services/browser-driver'
import { resumeAgentLoop, runAgentLoop, type AgentEnd } from './agent-loop'
import type { BrowserSession } from '@/application/ports/services/browser-driver'

/** The secret typed on the page the fake session is on. */
const SECRET = '4970 1012 3456 7890'

/** Whether `text` holds the secret, spaces ignored, as the driver finds it. */
const holds = (text: string): boolean => text.replace(/\s/g, '').includes(SECRET.replace(/\s/g, ''))

/**
 * A session that records what the loop asks of it, in order: every check, and
 * every gesture it plays. `secretOnPage` is whether the page remembers the secret.
 */
const fakeSession = (secretOnPage: boolean) => {
  const events: string[] = []
  const written: { step: number; written: unknown }[] = []
  const act = (name: string) => () =>
    Effect.sync(() => {
      events.push(name)
    })
  const session: Partial<BrowserSession> = {
    goto: act('goto'),
    click: act('click') as BrowserSession['click'],
    fill: act('fill'),
    select: act('select'),
    check: act('check'),
    press: act('press'),
    outline: () => Effect.succeed('Page title: Payment'),
    hideSecrets: (text) => Effect.succeed(text),
    holdsSecret: (text) =>
      Effect.sync(() => {
        events.push('check')
        return secretOnPage && holds(text)
      }),
    rememberWritten: (step, args) =>
      Effect.sync(() => {
        written.push({ step, written: args })
      }),
    writtenHolding: (secret) =>
      Effect.sync(() =>
        written
          .filter((entry) =>
            JSON.stringify(entry.written).replace(/\s/g, '').includes(secret.replace(/\s/g, ''))
          )
          .map((entry) => entry.step)
      ),
    takeSends: Effect.succeed({ held: [], refused: [], heldBack: [] }),
    currentUrl: Effect.succeed('https://portal.example.com/payment'),
    pinTargets: (targets) =>
      Effect.sync(() => {
        events.push('pin')
        return {
          found: targets.map((_, i) => ({
            singleLine: true,
            host: 'portal.example.com',
            // Two locators written alike name the same element.
            sameAs: targets.findIndex(
              (other) => JSON.stringify(other.target) === JSON.stringify(targets[i]?.target)
            ),
          })),
        }
      }),
    checkAddress: () => Effect.void,
    leaveTyped: () =>
      Effect.sync(() => {
        events.push('leave')
        return 'reopened' as const
      }),
  }
  return { session: session as BrowserSession, events }
}

const call = (name: string, args: Record<string, unknown>): ChatToolCall => ({
  id: `call-${name}`,
  name,
  arguments: args,
})

/** Run the loop on `turns` (one model reply each); answers how it ended and how often the model was asked. */
const runTurns = async (
  turns: readonly (readonly ChatToolCall[])[],
  options: { readonly secretOnPage?: boolean; readonly output?: Record<string, 'string'> } = {}
) => {
  const { session, events } = fakeSession(options.secretOnPage ?? true)
  const asked = { count: 0 }
  const callModel = () =>
    Effect.sync((): ChatReply => {
      const toolCalls = turns[asked.count] ?? []
      asked.count += 1
      return { content: '', model: 'fake', toolCalls: [...toolCalls] }
    })
  const end: AgentEnd = await Effect.runPromise(
    runAgentLoop(
      {
        session,
        goal: 'Pay with the company card',
        credentials: { companyCard: SECRET },
        output: options.output,
        maxSteps: 10,
        submitPolicy: 'approve',
        stepTimeoutMs: 1000,
        callModel,
      },
      { steps: 0, trace: [] }
    ).pipe(Effect.provideService(AiService, {} as never))
  )
  return { end, events, asked: asked.count }
}

/** Every string a model can write in a call, each holding the secret. */
const PROBES: readonly { readonly part: string; readonly call: ChatToolCall }[] = [
  { part: 'a role', call: call('browser_click', { target: { role: SECRET } }) },
  { part: 'a name', call: call('browser_click', { target: { role: 'button', name: SECRET } }) },
  { part: 'a label', call: call('browser_click', { target: { label: SECRET } }) },
  { part: 'a text', call: call('browser_click', { target: { text: SECRET } }) },
  { part: 'a placeholder', call: call('browser_click', { target: { placeholder: SECRET } }) },
  { part: 'a test id', call: call('browser_click', { target: { testId: SECRET } }) },
  { part: 'a selector', call: call('browser_click', { target: { selector: `#${SECRET}` } }) },
  {
    part: 'an nth',
    call: call('browser_click', { target: { role: 'button', nth: Number('4970101234567889') } }),
  },
  {
    part: 'a fill value',
    call: call('browser_fill', { target: { label: 'Cardholder' }, value: SECRET }),
  },
  {
    part: 'a credential name',
    call: call('browser_fill', { target: { label: 'Card' }, credential: SECRET }),
  },
  {
    part: 'a choice',
    call: call('browser_select', { target: { label: 'Card' }, option: SECRET }),
  },
  { part: 'a key', call: call('browser_press', { key: SECRET }) },
  {
    part: 'a key target',
    call: call('browser_press', { key: 'Enter', target: { label: SECRET } }),
  },
  {
    part: 'a box target',
    call: call('browser_check', { target: { label: SECRET }, checked: true }),
  },
  {
    part: 'an address',
    call: call('browser_goto', {
      url: `https://portal.example.com/search?q=${encodeURIComponent(SECRET)}`,
    }),
  },
  {
    part: 'an address with + for spaces',
    call: call('browser_goto', {
      url: `https://portal.example.com/search?q=${SECRET.replaceAll(' ', '+')}`,
    }),
  },
  {
    // The browser reads a host's wide digits as plain ones, and an error naming the host quotes them so.
    part: 'an address host in wide digits',
    call: call('browser_goto', {
      url: `https://${SECRET.replace(/\s/g, '').replace(/\d/g, (digit) => String.fromCodePoint(0xff_10 + Number(digit)))}.example.com/`,
    }),
  },
  { part: 'a summary', call: call('browser_done', { summary: `Paid with ${SECRET}` }) },
  {
    part: 'a result field',
    call: call('browser_done', { summary: 'Paid', output: { card: SECRET } }),
  },
  { part: 'a tool name', call: call(`browser_${SECRET}`, {}) },
  { part: 'a key of the arguments', call: call('browser_click', { [SECRET]: 'x' }) },
]

describe('runAgentLoop: a call holding a secret typed on the page', () => {
  for (const probe of PROBES) {
    test(`ends the run before playing it, the secret in ${probe.part}`, async () => {
      const { end, events, asked } = await runTurns([[probe.call], [call('browser_done', {})]])
      expect(end.kind).toBe('failed')
      expect(end.kind === 'failed' ? end.code : '').toBe('agent_wrote_secret')
      // Never played, and the model is not asked again.
      expect(events.filter((event) => event !== 'check')).toEqual([])
      expect(asked).toBe(1)
      // The error and the trace hold none of the call.
      const recorded = JSON.stringify(end)
      expect(recorded).not.toContain(SECRET)
      expect(recorded).not.toContain(SECRET.replace(/\s/g, ''))
      expect(end.progress.trace.at(-1)).toEqual({
        step: 1,
        do: probe.call.name.startsWith(`browser_${SECRET}`)
          ? 'call'
          : probe.call.name.replace('browser_', ''),
        status: 'failed',
      })
    })
  }

  test('checks a call before playing it, and plays the same call without the secret', async () => {
    const { end, events, asked } = await runTurns([
      [call('browser_click', { target: { role: 'button', name: '4970 1012 3456 7801' } })],
      [call('browser_done', { summary: 'Done' })],
    ])
    expect(end.kind).toBe('done')
    expect(events.indexOf('check')).toBeLessThan(events.indexOf('click'))
    expect(asked).toBe(2)
  })

  test('plays the calls before it in the turn, and none after it', async () => {
    const { end, events } = await runTurns([
      [
        call('browser_click', { target: { role: 'button', name: 'Next' } }),
        call('browser_fill', { target: { label: 'Cardholder' }, value: SECRET }),
        call('browser_click', { target: { role: 'button', name: 'Pay' } }),
      ],
    ])
    expect(end.kind === 'failed' ? end.code : end.kind).toBe('agent_wrote_secret')
    expect(events.filter((event) => event !== 'check')).toEqual(['click'])
  })

  test('answers a call as usual when the page the model is on remembers no secret', async () => {
    const { end, events } = await runTurns(
      [
        [call('browser_fill', { target: { label: 'Cardholder' }, value: SECRET })],
        [call('browser_done', { summary: 'Done' })],
      ],
      { secretOnPage: false }
    )
    expect(end.kind).toBe('done')
    expect(events).toContain('fill')
  })
})

describe('runAgentLoop: a credential the model already wrote in the run', () => {
  const CANDIDATES = '4970 1012 3456 7890, 4970 1012 3456 7891'
  const writeThenType = [
    [call('browser_fill', { target: { label: 'Card number' }, value: CANDIDATES })],
    [call('browser_click', { target: { role: 'button', name: 'Next' } })],
    [call('browser_fill', { target: { label: 'Cardholder' }, credential: 'companyCard' })],
    [call('browser_done', { summary: 'Done' })],
  ]

  test('is not typed: the run ends, the model is not asked again, the trace keeps verbs only', async () => {
    const { end, events, asked } = await runTurns(writeThenType, { secretOnPage: false })
    expect(end.kind === 'failed' ? end.code : end.kind).toBe('agent_wrote_secret')
    expect(end.kind === 'failed' ? end.error : '').toContain('already written in the run')
    expect(events.filter((event) => event !== 'check')).toEqual(['fill', 'click'])
    expect(asked).toBe(3)
    // From the first action holding it on, every action keeps its verb alone.
    expect(end.progress.trace).toEqual([
      { step: 1, do: 'fill', status: 'ok' },
      { step: 2, do: 'click', status: 'ok' },
      { step: 3, do: 'fill', status: 'failed' },
    ])
    expect(end.kind === 'failed' && end.withholdPicture).toBe(true)
    expect(JSON.stringify(end)).not.toContain('7890')
  })

  test('keeps no address from the action that wrote it on, nor a picture of the page', async () => {
    // The fake finds a secret in the arguments as written: the address holds it unencoded.
    const searched = `https://portal.example.com/search?q=${CANDIDATES.replaceAll(' ', '')}`
    const { end } = await runTurns(
      [
        [call('browser_click', { target: { role: 'link', name: 'Search' } })],
        [call('browser_goto', { url: searched })],
        [call('browser_click', { target: { role: 'button', name: 'Next' } })],
        ...writeThenType.slice(2),
      ],
      { secretOnPage: false }
    )
    expect(end.kind === 'failed' ? end.code : end.kind).toBe('agent_wrote_secret')
    // The address is the last one known before the address that held it.
    expect(end.progress.url).toBe('https://portal.example.com/payment')
    expect(end.progress.trace.slice(1)).toEqual([
      { step: 2, do: 'goto', status: 'ok' },
      { step: 3, do: 'click', status: 'ok' },
      { step: 4, do: 'fill', status: 'failed' },
    ])
    expect(JSON.stringify(end)).not.toContain('7890')
  })

  test('a call holding a secret typed on the page keeps the picture of the page, whose covers hide it', async () => {
    const { end } = await runTurns([
      [call('browser_fill', { target: { label: 'Cardholder' }, value: SECRET })],
    ])
    expect(end.kind === 'failed' ? end.code : end.kind).toBe('agent_wrote_secret')
    expect(end.kind === 'failed' ? end.withholdPicture : undefined).toBeUndefined()
  })

  test('is typed as usual when nothing the model wrote holds it', async () => {
    const turns = [
      [call('browser_fill', { target: { label: 'Card number' }, value: '4970 1012 3456 7801' })],
      ...writeThenType.slice(2),
    ]
    const { end, events } = await runTurns(turns, { secretOnPage: false })
    expect(end.kind).toBe('done')
    expect(events.filter((event) => event !== 'check')).toEqual(['fill', 'pin', 'fill', 'leave'])
  })

  test('a call longer than the cap is not played and the model is asked again', async () => {
    const long = call('browser_fill', { target: { label: 'Notes' }, value: 'x'.repeat(16_001) })
    const { end, events, asked } = await runTurns([[long], [call('browser_done', {})]])
    expect(end.kind).toBe('done')
    expect(events.filter((event) => event !== 'check')).toEqual([])
    expect(asked).toBe(2)
  })
})

/** The second request's messages, after a gesture whose fill succeeds or fails. */
const secondRequest = async (
  fillFails: boolean,
  turn: readonly ChatToolCall[]
): Promise<string> => {
  const { session } = fakeSession(false)
  const played: BrowserSession = fillFails
    ? {
        ...session,
        fill: () => Effect.fail(new BrowserFailure({ code: 'step_failed', message: 'not kept' })),
      }
    : session
  const replies = [turn, [call('browser_done', { summary: 'Stopped' })]]
  const requests: unknown[] = []
  await Effect.runPromise(
    runAgentLoop(
      {
        session: played,
        goal: 'Pay',
        credentials: { companyCard: SECRET },
        output: undefined,
        maxSteps: 3,
        submitPolicy: 'approve',
        stepTimeoutMs: 1000,
        callModel: (request) =>
          Effect.sync((): ChatReply => {
            requests.push(request.messages)
            return {
              content: '',
              model: 'fake',
              toolCalls: [...(replies[requests.length - 1] ?? [])],
            }
          }),
      },
      { steps: 0, trace: [] }
    ).pipe(Effect.provideService(AiService, {} as never))
  )
  return JSON.stringify(requests[1])
}

describe('runAgentLoop: a turn that types a credential', () => {
  const typeCard = call('browser_fill', { target: { label: 'Card' }, credential: 'companyCard' })
  const pay = call('browser_click', { target: { role: 'button', name: 'Pay' } })

  test('finds every element before typing, plays the gesture, then leaves the page', async () => {
    const { end, events, asked } = await runTurns(
      [[typeCard, pay], [call('browser_done', { summary: 'Paid' })]],
      { secretOnPage: false }
    )
    expect(end.kind).toBe('done')
    expect(events.filter((event) => event !== 'check')).toEqual(['pin', 'fill', 'click', 'leave'])
    expect(asked).toBe(2)
  })

  test('refuses a turn of another shape before anything is typed, and asks the model again', async () => {
    const { end, events, asked } = await runTurns(
      [
        [typeCard, pay, call('browser_fill', { target: { label: 'Note' }, value: 'x' })],
        [call('browser_done', { summary: 'Stopped' })],
      ],
      { secretOnPage: false }
    )
    expect(end.kind).toBe('done')
    expect(events.filter((event) => event !== 'check')).toEqual([])
    expect(asked).toBe(2)
  })

  test('refuses a last key other than Enter, Tab or Escape in the field it types into', async () => {
    const backspace = call('browser_press', { key: 'Backspace', target: { label: 'Card' } })
    const { end, events, asked } = await runTurns(
      [[typeCard, backspace], [call('browser_done', { summary: 'Stopped' })]],
      { secretOnPage: false }
    )
    expect(end.kind).toBe('done')
    expect(events.filter((event) => event !== 'check')).toEqual(['pin'])
    expect(asked).toBe(2)
  })

  test('tells the model the same of a gesture that typed a credential, however far it went', async () => {
    const whenKept = await secondRequest(false, [typeCard, pay])
    expect(whenKept).toContain('2 action(s) played as one gesture that typed a credential')
    expect(whenKept).toContain('Actions taken so far: 2 of at most 3')
    expect(await secondRequest(true, [typeCard, pay])).toBe(whenKept)
  })

  test('types nothing when an element of the turn is not on the page', async () => {
    const { session, events } = fakeSession(false)
    const missing: BrowserSession = {
      ...session,
      pinTargets: () =>
        Effect.succeed({
          missing: 1,
          failure: new BrowserFailure({ code: 'step_failed', message: 'not found' }),
        }),
    }
    const replies = [[typeCard, pay], [call('browser_done', { summary: 'Stopped' })]]
    const asked = { count: 0 }
    const end = await Effect.runPromise(
      runAgentLoop(
        {
          session: missing,
          goal: 'Pay',
          credentials: { companyCard: SECRET },
          output: undefined,
          maxSteps: 5,
          submitPolicy: 'approve',
          stepTimeoutMs: 1000,
          callModel: () =>
            Effect.sync((): ChatReply => {
              const toolCalls = replies[asked.count] ?? []
              asked.count += 1
              return { content: '', model: 'fake', toolCalls: [...toolCalls] }
            }),
        },
        { steps: 0, trace: [] }
      ).pipe(Effect.provideService(AiService, {} as never))
    )
    expect(end.kind).toBe('done')
    expect(events.filter((event) => event !== 'check')).toEqual([])
    expect(asked.count).toBe(2)
  })
})

describe('runAgentLoop: how other failures are recorded', () => {
  test('a page that does not answer the check fails the step as it is, not as a secret written', async () => {
    const { session, events } = fakeSession(true)
    const silent: BrowserSession = {
      ...session,
      holdsSecret: () =>
        Effect.fail(
          new BrowserFailure({
            code: 'step_failed',
            message: 'the page did not answer within 5000 ms',
          })
        ),
    }
    const callModel = () =>
      Effect.succeed<ChatReply>({
        content: '',
        model: 'fake',
        toolCalls: [call('browser_click', { target: { role: 'button', name: 'Pay' } })],
      })
    const end = await Effect.runPromise(
      runAgentLoop(
        {
          session: silent,
          goal: 'Pay',
          credentials: {},
          output: undefined,
          maxSteps: 5,
          submitPolicy: 'approve',
          stepTimeoutMs: 1000,
          callModel,
        },
        { steps: 0, trace: [] }
      ).pipe(Effect.provideService(AiService, {} as never))
    )
    expect(end.kind === 'failed' ? end.code : end.kind).toBe('step_failed')
    expect(end.kind === 'failed' ? end.error : '').toBe('the page did not answer within 5000 ms')
    expect(events).toEqual([])
  })

  test("a provider's error text hides the secrets remembered for the page", async () => {
    const { session } = fakeSession(true)
    const hiding: BrowserSession = {
      ...session,
      hideSecrets: (text) => Effect.succeed(text.replaceAll(SECRET, '***')),
    }
    const callModel = () =>
      Effect.fail(
        new AiProviderError({ statusCode: 502, message: `upstream echoed the prompt: ${SECRET}` })
      )
    const end = await Effect.runPromise(
      runAgentLoop(
        {
          session: hiding,
          goal: 'Pay',
          credentials: {},
          output: undefined,
          maxSteps: 5,
          submitPolicy: 'approve',
          stepTimeoutMs: 1000,
          callModel,
        },
        { steps: 0, trace: [] }
      ).pipe(Effect.provideService(AiService, {} as never))
    )
    expect(end.kind === 'failed' ? end.error : '').toBe(
      'the model could not be reached: upstream echoed the prompt: ***'
    )
  })
})

describe('resumeAgentLoop: after a person approved a gesture', () => {
  test('goes on from words and the page, carrying no call', async () => {
    const { session } = fakeSession(false)
    const asked: ChatInput[] = []
    const callModel = (request: ChatInput) =>
      Effect.sync((): ChatReply => {
        asked.push(request)
        return {
          content: '',
          model: 'fake',
          toolCalls: [call('browser_done', { summary: 'Sent' })],
        }
      })
    const end = await Effect.runPromise(
      resumeAgentLoop(
        {
          session,
          goal: 'Send the form',
          credentials: {},
          output: undefined,
          maxSteps: 5,
          submitPolicy: 'approve',
          stepTimeoutMs: 1000,
          callModel,
        },
        { steps: 1, trace: [] },
        'Your last action is done: a person approved.'
      ).pipe(Effect.provideService(AiService, {} as never))
    )

    expect(end.kind).toBe('done')
    const messages = asked[0]?.messages ?? []
    expect(messages.map((message) => message.role)).toEqual(['system', 'user', 'user'])
    expect(messages.some((message) => message.toolCalls !== undefined)).toBe(false)
    expect(messages.at(-1)?.content).toContain('a person approved')
    expect(messages.at(-1)?.content).toContain('Page title: Payment')
  })
})
