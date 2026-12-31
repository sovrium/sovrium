/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import { withoutUnkeptMarks } from '@/domain/models/app/automations/replaced-values-service'
import { renderDocumentTemplate } from '@/infrastructure/templates/document-template-engine'
import {
  isTemplateHelper,
  renderTemplate,
  renderTemplateFor,
} from '@/infrastructure/templates/template-engine'
import { shownRunError, toGoOnFrom, withPasswordsMasked } from '../run-password-view'
import { judgeFrom, readingsOf } from './run-judge'
import { failureToldIn } from './told-failure'
import { startsFromUnkept, unkeptRefusal, VALUE_NOT_KEPT } from './unkept-values'
import type { PersistedStep } from '@/application/ports/repositories/automations/automation-run-repository'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'
import type { App } from '@/domain/models/app'

const templates: TemplateRenderer = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}

const PASSWORD = 'Genet-Marine-47!'
const LEA = 'lea@maison.test'
const REFUSED = `The first secret ${PASSWORD} of ${LEA} was used before`
const HIDDEN = `The first secret *** of ${LEA} was used before`

const app = {
  name: 'maison',
  automations: [
    {
      name: 'join',
      triggers: [{ type: 'webhook' }],
      actions: [
        { name: 'tidy', type: 'code', operator: 'runTypescript', props: { code: 'return {}' } },
        {
          name: 'open',
          type: 'auth',
          operator: 'createUser',
          props: { email: '{{trigger.data.email}}', password: '{{steps.tidy.password}}' },
        },
      ],
    },
    {
      name: 'announce',
      triggers: [{ type: 'webhook' }],
      actions: [{ name: 'log', type: 'email', operator: 'send', props: {} }],
    },
    {
      name: 'tell-desk',
      triggers: [{ type: 'automation-failure' }],
      actions: [{ name: 'write', type: 'email', operator: 'send', props: {} }],
    },
  ],
} as unknown as App

const judge = judgeFrom(app, {
  readings: readingsOf(app),
  since: new Date('2026-12-01T00:00:00Z'),
  unreadable: false,
  appNames: ['maison'],
})

const handed = (automationName: string, error: string) => ({
  body: {
    automationName,
    runId: 'told-1',
    error,
    attempt: 1,
    maxAttempts: 1,
    triggerType: 'webhook',
    startedAt: '2026-12-20T08:00:00.000Z',
    failedAt: '2026-12-20T08:00:01.000Z',
  },
})

/** The run of the handler, as an earlier version recorded it: it says nothing of passwords. */
const handler = (told: string, error = REFUSED) => ({
  id: 'handler-1',
  automationName: 'tell-desk',
  triggerData: handed(told, error),
  error: `The letter about "${error}" was refused` as string | null,
  relay: null,
  startedAt: new Date('2026-12-20T08:00:02Z'),
})

const letter = (error: string) =>
  ({
    actionName: 'write',
    input: { to: 'desk@maison.test', body: `Run told-1. ${error}` },
    output: { sent: true },
    error: null,
    clientError: null,
    logs: null,
    nested: null,
  }) as unknown as PersistedStep

/** The failed run it tells, as its row stands. */
const TOLD = {
  id: 'told-1',
  automationName: 'join',
  status: 'failed',
  triggerData: { body: { email: LEA, first_secret: PASSWORD } },
  error: REFUSED,
  follows: false,
  relay: null,
  startedAt: new Date('2026-12-20T08:00:00Z'),
}

const over = <A>(
  told: object | undefined,
  program: Effect.Effect<A, never, AutomationRunRepository | RunHistoryJudge>
) => {
  const asked: string[] = []
  // The run a page is opened on is read by its id; the ones that led to it, together.
  const repo = {
    findById: () => Effect.succeed(handler('join')),
    findRunsByIds: (ids: readonly string[]) =>
      Effect.sync(() => {
        asked.push(ids.join(','))
        return told === undefined ? [] : [told]
      }),
    findStepsByRunIds: () => Effect.succeed([]),
  } as unknown as AutomationRunRepository['Service']
  return Effect.runPromise(
    program.pipe(
      Effect.provideService(AutomationRunRepository, repo),
      Effect.provideService(RunHistoryJudge, { judgeOf: () => Effect.succeed(judge) })
    )
  ).then((answer) => ({ answer, asked }))
}

describe('the run of a failure handler an earlier version recorded', () => {
  test('reads as the run it tells: what it was handed, what its step wrote, and its own error', async () => {
    const { answer } = await over(
      TOLD,
      withPasswordsMasked(judge, handler('join'), [letter(REFUSED)])
    )
    expect(answer.run.triggerData).toEqual(handed('join', HIDDEN))
    expect(answer.steps[0]?.input).toEqual({
      to: 'desk@maison.test',
      body: `Run told-1. ${HIDDEN}`,
    })
    expect(answer.run.error).toBe(`The letter about "${HIDDEN}" was refused`)
  })

  test('hides the error whole once that run has left, and still says which run it was', async () => {
    for (const gone of [undefined, { ...TOLD, triggerData: null, follows: undefined }]) {
      const { answer } = await over(
        gone,
        withPasswordsMasked(judge, handler('join'), [letter(REFUSED), letter(REFUSED.slice(0, 40))])
      )
      expect(answer.run.triggerData).toEqual(handed('join', '***'))
      expect(answer.steps[0]?.input).toEqual({
        to: 'desk@maison.test',
        body: 'Run told-1. ***',
      })
      expect(JSON.stringify(answer)).not.toContain(PASSWORD)
    }
  })

  test('is read whole when it tells a run that opens no account, gone from the history or not', async () => {
    const run = handler('announce')
    for (const told of [undefined, { ...TOLD, automationName: 'announce', follows: undefined }]) {
      const { answer, asked } = await over(told, withPasswordsMasked(judge, run, []))
      expect(answer.run).toBe(run)
      expect(asked).toEqual(['told-1'])
    }
  })

  test('hides the same in its own error, told away from its page', async () => {
    const { answer } = await over(
      TOLD,
      shownRunError(app, { id: 'handler-1', error: `refused: ${REFUSED}` })
    )
    expect(answer).toBe(`refused: ${HIDDEN}`)
  })

  test('hands a replay, or its own next step, what it is read with, and never its stars as a value', async () => {
    const { answer } = await over(
      TOLD,
      toGoOnFrom(app, handler('join'), { write: { quoted: REFUSED, sent: true } })
    )
    expect(withoutUnkeptMarks(answer.run.triggerData)).toEqual(handed('join', HIDDEN))
    expect(withoutUnkeptMarks(answer.held)).toEqual({ write: { quoted: HIDDEN, sent: true } })
    expect(JSON.stringify([answer.run.triggerData, answer.held])).not.toContain(PASSWORD)

    const context = { trigger: { data: answer.run.triggerData }, steps: answer.held }
    const refusalOf = (props: Readonly<Record<string, unknown>>) =>
      unkeptRefusal({ holdsUnkept: true, templates }, { type: 'email', props }, context)
    expect(startsFromUnkept({ triggerData: answer.run.triggerData } as never, undefined)).toBe(true)
    // A step that would send either on does not run; one that reads the rest does.
    expect(refusalOf({ body: 'It said: {{trigger.data.body.error}}' })).toBe(VALUE_NOT_KEPT)
    expect(refusalOf({ body: '{{steps.write.quoted}}' })).toBe(VALUE_NOT_KEPT)
    expect(refusalOf({ body: 'Run {{trigger.data.body.runId}}' })).toBeUndefined()
    expect(refusalOf({ body: '{{steps.write.sent}}' })).toBeUndefined()
  })

  test('hands on as it is a failure whose run held no password', async () => {
    const run = handler('announce')
    const held = { write: { quoted: REFUSED } }
    const told = { ...TOLD, automationName: 'announce', follows: undefined }
    expect((await over(told, toGoOnFrom(app, run, held))).answer).toEqual({ run, held })
  })

  test('is not one whose errors may be searched as they are stored', () => {
    expect(judge.plain).toEqual(['announce'])
  })
})

describe('the run of a failure handler of this version', () => {
  test('is read as it stands, whatever became of the run it tells', async () => {
    const run = { ...handler('join', HIDDEN), follows: true }
    const { answer, asked } = await over(undefined, withPasswordsMasked(judge, run, []))
    expect(answer.run).toBe(run)
    expect(asked).toEqual([])
  })
})

describe('what a handler was handed', () => {
  test('is told apart from what anything else starts a run with', () => {
    expect(failureToldIn(handed('join', 'refused'))).toMatchObject({
      runId: 'told-1',
      error: 'refused',
    })
    const others = [null, 'text', {}, { body: { runId: 'a', error: 'b' } }, { body: [] }]
    expect(others.map(failureToldIn)).toEqual(others.map(() => undefined))
  })
})
