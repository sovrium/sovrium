/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AutomationRunDatabaseError,
  AutomationRunRepository,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import { emailedAtRaise, emailedMessageOf, requestsAsTheirRunsRead } from './request-message'
import { judgeFrom, readingsOf } from './run/run-judge'
import type { App } from '@/domain/models/app'

const PASSWORD = 'Genet-Marine-47!'
const LEA = 'lea@maison.test'
const ASKED = `For ${LEA}: your password is ${PASSWORD}. Go on?`
const HIDDEN = `For ${LEA}: your password is ***. Go on?`
const ENGINE_WORDS = 'An approval request is waiting for your answer.'
const SINCE = new Date('2026-12-01T00:00:00Z')
const AFTER = new Date('2026-12-20T08:00:00Z')

const appOf = (action: object): App =>
  ({
    name: 'maison',
    automations: [{ name: 'join', triggers: [{ type: 'webhook' }], actions: [action] }],
  }) as unknown as App

const app = appOf({
  name: 'open',
  type: 'auth',
  operator: 'createUser',
  props: { email: '{{trigger.data.email}}', password: '{{trigger.data.secret}}' },
})
const plain = appOf({ name: 'tell', type: 'email', operator: 'send', props: {} })

const run = (rest: object = {}) => ({
  id: 'run-1',
  automationName: 'join',
  status: 'waiting-approval',
  triggerData: { body: { email: LEA, secret: PASSWORD } } as unknown,
  error: null,
  relay: null,
  follows: true,
  startedAt: AFTER,
  ...rest,
})

const request = (rest: object = {}) => ({
  runId: 'run-1' as string | null,
  message: ASKED as string | null,
  runStartedAt: AFTER,
  createdAt: AFTER,
  ...rest,
})

/** `program` over a history holding `rows`, with the statements it took. */
const over = async <A>(
  of: App,
  rows: Effect.Effect<readonly unknown[], AutomationRunDatabaseError>,
  program: Effect.Effect<A, never, AutomationRunRepository | RunHistoryJudge>
) => {
  const asked: string[] = []
  const judge = judgeFrom(of, {
    readings: readingsOf(of),
    since: SINCE,
    unreadable: false,
    appNames: ['maison'],
  })
  const counted = (name: string, answer: unknown) => () => {
    asked.push(name)
    return answer
  }
  const repo = {
    findRunsByIds: counted('runs', rows),
    findById: counted(
      'run',
      Effect.map(rows, ([row]) => row)
    ),
    findStepsByRunIds: counted('steps', Effect.succeed([])),
  } as unknown as AutomationRunRepository['Service']
  const answer = await Effect.runPromise(
    program.pipe(
      Effect.provideService(AutomationRunRepository, repo),
      Effect.provideService(RunHistoryJudge, { judgeOf: () => Effect.succeed(judge) })
    )
  )
  return { answer, asked }
}

const messagesOf = async (
  rows: readonly unknown[],
  requests: ReadonlyArray<ReturnType<typeof request>> = [request()]
) => {
  const { answer } = await over(app, Effect.succeed(rows), requestsAsTheirRunsRead(app, requests))
  return answer.map(({ message }) => message)
}

describe('what an approval request asks', () => {
  test('hides what its run hides, the sentence around it kept', async () => {
    expect(await messagesOf([run()])).toEqual([HIDDEN])
  })

  test('is hidden whole when the run does not hold what started it', async () => {
    expect(await messagesOf([run({ triggerData: { body: { truncated: true } } })])).toEqual(['***'])
    expect(await messagesOf([run({ triggerData: null, follows: undefined })])).toEqual(['***'])
  })

  test('still hides it once the run ended and holds three stars in its place', async () => {
    const ended = run({
      status: 'completed',
      follows: undefined,
      triggerData: { body: { email: LEA, secret: '***' } },
    })
    // Nothing on the row says the sentence: what stood at the three stars is not known.
    expect(await messagesOf([ended])).toEqual(['***'])
    expect(await messagesOf([{ ...ended, error: `Refused: ${HIDDEN}` }])).toEqual(['***'])
    expect(await messagesOf([{ ...ended, error: HIDDEN }])).toEqual([HIDDEN])
  })

  test('is hidden when its run has left the history, or cannot be read', async () => {
    expect(await messagesOf([])).toEqual(['***'])
    const failing = Effect.fail(new AutomationRunDatabaseError({ cause: 'refused' }))
    const { answer } = await over(app, failing, requestsAsTheirRunsRead(app, [request()]))
    expect(answer[0]?.message).toBe('***')
  })

  test('is read as it stands when no run raised it, or it asks nothing', async () => {
    const others = [request({ runId: null }), request({ message: null })]
    const { answer, asked } = await over(
      app,
      Effect.succeed([]),
      requestsAsTheirRunsRead(app, others)
    )
    expect(answer).toBe(others)
    expect(asked).toEqual([])
  })

  test('costs the same statements for one request or many', async () => {
    const many = [request(), request(), request()]
    const { answer, asked } = await over(
      app,
      Effect.succeed([run()]),
      requestsAsTheirRunsRead(app, many)
    )
    expect(answer.map(({ message }) => message)).toEqual([HIDDEN, HIDDEN, HIDDEN])
    expect(asked.length).toBeLessThanOrEqual(2)
  })

  test('is read whole, for no statement, in an app that opens no account', async () => {
    const asks = [request()]
    const { answer, asked } = await over(
      plain,
      Effect.succeed([]),
      requestsAsTheirRunsRead(plain, asks)
    )
    expect(answer).toBe(asks)
    expect(asked).toEqual([])
  })
})

/** What the first email says, raised by a run that `triggerData` started. */
const raised = (of: App, triggerData: unknown, rows: readonly unknown[] = [run()]) =>
  over(
    of,
    Effect.succeed(rows),
    emailedAtRaise(of, {
      runId: 'run-1',
      message: ASKED,
      runContext: { triggerData, previousSteps: {} } as never,
    })
  )

describe('the email that asks', () => {
  const data = { body: { email: LEA, secret: PASSWORD } }

  test('says what the page of the run will', async () => {
    expect((await raised(app, data)).answer).toBe(HIDDEN)
  })

  test('says the words of the engine when nothing of the run is shown', async () => {
    const large = { body: { ...data.body, photo: 'n'.repeat(70_000) } }
    expect((await raised(app, large)).answer).toBe(ENGINE_WORDS)
    expect((await raised(app, data, [])).answer).toBe(ENGINE_WORDS)
    expect(['***', null, undefined].map(emailedMessageOf)).toEqual([
      ENGINE_WORDS,
      ENGINE_WORDS,
      ENGINE_WORDS,
    ])
  })

  test('says the message as it is, for no statement, in an app that opens no account', async () => {
    const { answer, asked } = await raised(plain, data)
    expect(answer).toBe(ASKED)
    expect(asked).toEqual([])
  })
})
