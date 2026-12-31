/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { judgeFrom, readingsOf } from './run-judge'
import {
  hidesNothing,
  maskOfRun,
  maskShown,
  maskStartingData,
  maskStepPart,
  withNestedAnswersHidden,
  type JudgedRun,
} from './unsaid-run'
import type { KeptStep } from './account-passwords'
import type { App } from '@/domain/models/app'

const SENT = {
  body: {
    email: 'lea@maison.test',
    first_secret: 'Genet-Marine-47!',
    pin: 48_291_503,
    team: 'Nord',
  },
}
const ERROR = 'Directory refused lea@maison.test: "Genet-Marine-47!" and 48291503 (step join)'
const NORTH = 'porte.nord@maison.test'

const script = (name: string, code: string) => ({
  name,
  type: 'code',
  operator: 'runTypescript',
  props: { code },
})
const automation = (name: string, actions: readonly unknown[]) => ({
  name,
  triggers: [{ type: 'manual' }],
  actions,
})
const app = {
  name: 'maison',
  automations: [
    automation('opens', [
      script('join', 'await context.actions.auth.createUser({})'),
      { name: 'store', type: 'record', operator: 'create', props: {} },
      {
        name: 'tell',
        type: 'email',
        operator: 'send',
        props: { to: '{{trigger.data.courriel}}' },
      },
    ]),
    automation('script', [script('sum', 'return 1')]),
  ],
} as unknown as App

const since = new Date('2026-12-01T00:00:00Z')
const judge = judgeFrom(app, {
  readings: readingsOf(app),
  since,
  unreadable: false,
  appNames: ['maison'],
})

const run = (rest: Partial<JudgedRun> = {}): JudgedRun => ({
  automationName: 'opens',
  triggerData: SENT,
  word: { follows: false },
  ranAt: since.getTime() + 1000,
  ...rest,
})
const maskOf = (rest: Partial<JudgedRun> = {}, steps: readonly KeptStep[] = []) =>
  maskOfRun(judge, run(rest), steps)

describe('a run that has not said its password', () => {
  test('shows the names of its data and the address, nothing else that started it', () => {
    expect(maskStartingData<unknown>(SENT, maskOf())).toEqual({
      body: { email: 'lea@maison.test', first_secret: '***', pin: '***', team: '***' },
    })
  })

  test('keeps the sentence of its error and the address in it, what started it hidden inside', () => {
    expect(maskShown(ERROR, maskOf())).toBe(
      'Directory refused lea@maison.test: "***" and *** (step join)'
    )
  })

  test('leaves a short value where a step answers it', () => {
    expect(maskShown({ state: 'Nord', team: 'Nord' }, maskOf())).toEqual({
      state: 'Nord',
      team: 'Nord',
    })
  })
})

describe('an address in a run that has not said its password', () => {
  test('under a name that says nothing is hidden in the data, the steps and an error', () => {
    const mask = maskOf({ triggerData: { login: NORTH } })
    expect(maskStartingData<unknown>({ login: NORTH }, mask)).toEqual({ login: '***' })
    expect(maskShown(`${NORTH} was used before`, mask)).toBe('*** was used before')
  })

  test('the configuration writes to is shown in all three', () => {
    const triggerData = { courriel: NORTH, team: 'Atelier Nord' }
    const mask = maskOf({ triggerData })
    expect(maskStartingData<unknown>(triggerData, mask)).toEqual({ courriel: NORTH, team: '***' })
    expect(maskShown({ to: NORTH, by: 'Atelier Nord' }, mask)).toEqual({ to: NORTH, by: '***' })
    expect(maskShown(`${NORTH} was used before`, mask)).toBe(`${NORTH} was used before`)
  })

  test('that stands under two names is shown under the one that says so, and nowhere else', () => {
    const triggerData = { email: NORTH, first_secret: NORTH }
    const mask = maskOf({ triggerData })
    expect(maskStartingData<unknown>(triggerData, mask)).toEqual({
      email: NORTH,
      first_secret: '***',
    })
    expect(maskShown({ sent: NORTH }, mask)).toEqual({ sent: '***' })
    expect(maskShown(`${NORTH} was used before`, mask)).toBe('*** was used before')
  })

  test('reads whole when a hidden text is a part of it', () => {
    const triggerData = { email: 'lea@atelier-nord.test', company: 'atelier-nord' }
    const error = 'lea@atelier-nord.test (atelier-nord) refused, not clea@atelier-nord.test'
    expect(maskShown(error, maskOf({ triggerData }))).toBe(
      'lea@atelier-nord.test (***) refused, not clea@***.test'
    )
  })

  test('is hidden everywhere once an account is known to have been opened with it', () => {
    const triggerData = { email: NORTH }
    const mask = maskOf({ triggerData, sentPasswords: [NORTH] })
    expect(maskStartingData<unknown>(triggerData, mask)).toEqual({ email: '***' })
    expect(maskShown(NORTH, mask)).toBe('***')
  })
})

describe('a run that said its password', () => {
  test('hides that value alone', () => {
    const mask = maskOf({
      word: { follows: false, took: true, said: true },
      sentPasswords: ['Genet-Marine-47!'],
    })
    expect(maskStartingData<unknown>(SENT, mask)).toEqual({
      body: { ...SENT.body, first_secret: '***' },
    })
    expect(hidesNothing(mask)).toBe(false)
  })
})

describe('a run whose configuration follows its passwords', () => {
  test('hides nothing when it had none, whatever version recorded it', () => {
    for (const word of [{ follows: true }, {}]) {
      const mask = maskOf({ automationName: 'script', word })
      expect(hidesNothing(mask)).toBe(true)
      expect(maskStartingData(SENT, mask)).toEqual(SENT)
      expect(maskShown(ERROR, mask)).toBe(ERROR)
    }
  })
})

describe('a run an earlier version recorded', () => {
  const steps = [
    {
      name: 'join',
      output: { made: 'Lisiere-7-Nord', spare: NORTH, sentTo: 'lea@maison.test' },
      logs: [{ level: 'info', message: 'lea@maison.test joined' }],
      error: 'Lisiere-7-Nord is taken',
    },
    { name: 'store', output: { note: 'Lisiere-7-Nord', state: 'Nord', id: 4 } },
  ]
  const mask = maskOf({ word: {} }, steps)

  test('hides what its script answered, logged and wrote, but the address the run shows', () => {
    const [step] = steps
    expect(maskStepPart<unknown>('join', 'answer', step?.output, mask)).toEqual({
      made: '***',
      spare: '***',
      sentTo: 'lea@maison.test',
    })
    expect(maskStepPart<unknown>('join', 'logs', step?.logs, mask)).toEqual([
      { level: 'info', message: '***' },
    ])
    expect(maskStepPart<unknown>('join', 'error', step?.error, mask)).toBe('***')
  })

  test('shows an address its script answered under a name that says so', () => {
    const output = { email: NORTH }
    const only = maskOf({ word: {} }, [{ name: 'join', output }])
    expect(maskStepPart<unknown>('join', 'answer', output, only)).toEqual(output)
  })

  test('hides those answers in the other steps, and a short value that is a whole answer', () => {
    expect(maskStepPart<unknown>('store', 'answer', steps[1]?.output, mask)).toEqual({
      note: '***',
      state: '***',
      id: 4,
    })
    expect(maskShown('The state is Nord', mask)).toBe('The state is Nord')
  })

  test('hides the answer of a step no configuration names, whose error keeps its sentence', () => {
    const output = { spare: NORTH, sentTo: 'lea@maison.test' }
    const error = 'The step took too long'
    const gone = maskOf({ word: {} }, [{ name: 'prepare', output, error }])
    expect(maskStepPart<unknown>('prepare', 'answer', output, gone)).toEqual({
      spare: '***',
      sentTo: 'lea@maison.test',
    })
    expect(maskStepPart('prepare', 'error', error, gone)).toBe(error)
    expect(maskShown({ copy: NORTH }, gone)).toEqual({ copy: '***' })
  })

  test('hides what a step answered inside a path or a loop', () => {
    const nested = { iterations: [{ index: 0, steps: [{ name: 'join', output: { pw: 'abc' } }] }] }
    expect(withNestedAnswersHidden('each', nested, mask)).toEqual({
      iterations: [{ index: 0, steps: [{ name: 'join', output: { pw: '***' } }] }],
    })
  })

  test('before the oldest configuration kept hides the answer of every step', () => {
    const old = maskOf({ word: {}, ranAt: since.getTime() - 1000, automationName: 'script' })
    expect(maskStepPart<unknown>('sum', 'answer', { total: 12 }, old)).toEqual({ total: '***' })
    // The engine writes most errors: the sentence stays.
    const error = 'The step took too long'
    expect(maskStepPart('sum', 'error', error, old)).toBe(error)
  })
})
