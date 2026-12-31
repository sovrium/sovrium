/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { heldPasswords } from './account-passwords'
import { ledgerOfRun, withNamesakes, wordAtEnd, wordAtStart, wordOfReplay } from './run-word'
import { createCalledWriteOnlyValues } from './write-only-values'
import type { ExecutedStep } from './types'
import type { App } from '@/domain/models/app'
import type { RunWord } from '@/domain/models/app/automations/run-withheld-values-service'

const tidy = {
  name: 'tidy',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'return { pw: inputData.first }', inputData: { first: '{{trigger.data.first}}' } },
}
const open = (password: string, name = 'open') => ({
  name,
  type: 'auth',
  operator: 'createUser',
  props: { email: '{{trigger.data.email}}', name: 'Léa', password },
})
const badge = { name: 'badge', type: 'http', operator: 'post', props: { url: 'https://x.example' } }

const app = {
  name: 'atelier',
  automations: [
    { name: 'sent', actions: [open('{{trigger.data.password}}')] },
    { name: 'renamed', actions: [tidy, badge, open('{{steps.tidy.pw}}')] },
    {
      name: 'each-renamed',
      actions: [
        {
          name: 'each',
          type: 'loop',
          operator: 'each',
          props: { items: '{{trigger.data.people}}', actions: [tidy, open('{{steps.tidy.pw}}')] },
        },
      ],
    },
  ],
} as unknown as App

const step = (
  name: string,
  status: ExecutedStep['status'],
  more: Partial<ExecutedStep> = {}
): ExecutedStep => ({ name, type: 'code', status, ...more })

const OPENED = [step('tidy', 'success'), step('badge', 'success'), step('open', 'success')]

/** The ledger of a run in which an account action took a password, or none did. */
const calledOf = (took: boolean) => {
  const called = ledgerOfRun(createCalledWriteOnlyValues())
  if (took) called.recordPassword('Genet-Marine-47!')
  return called
}

const endOf = (
  steps: readonly ExecutedStep[],
  {
    name = 'renamed',
    status = 'success' as Parameters<typeof wordAtEnd>[2]['status'],
    took = true,
    whole = true,
  } = {}
) => wordAtEnd(app, name, { holding: { called: calledOf(took) }, status, steps, whole })

describe('what a run says as it starts', () => {
  test('whether its configuration follows the password to what started it', () => {
    expect(wordAtStart(app, 'sent', undefined)).toEqual({ follows: true })
    expect(wordAtStart(app, 'renamed', undefined)).toEqual({ follows: false })
  })

  test('once found not to be followed, it stays so whatever the configuration says now', () => {
    expect(wordAtStart(app, 'sent', { before: { follows: false } })).toEqual({ follows: false })
  })

  test('one followed then is judged again as it goes on', () => {
    expect(wordAtStart(app, 'renamed', { before: { follows: true } })).toEqual({ follows: false })
  })

  test('one an earlier version started goes on saying nothing', () => {
    expect(wordAtStart(app, 'renamed', { before: {} })).toEqual({})
  })
})

describe('what a run says as it ends', () => {
  test('its password, once every account it could open was opened', () => {
    expect(endOf(OPENED)).toEqual({ follows: false, took: true, said: true })
  })

  test('nothing more when no account action took one', () => {
    expect(endOf(OPENED, { took: false })).toEqual({ follows: false })
  })

  test('nothing more when the step that opens one failed, tolerated or not', () => {
    const steps = [step('tidy', 'success'), step('badge', 'success'), step('open', 'failure')]
    const missed: RunWord = { follows: false, took: true, missed: true }
    expect(endOf(steps, { status: 'failure' })).toEqual(missed)
    expect(endOf(steps, { status: 'completed-with-errors' })).toEqual(missed)
  })

  test('nothing more when a failure left that step out', () => {
    const steps = [step('tidy', 'success'), step('badge', 'failure'), step('open', 'skipped')]
    expect(endOf(steps, { status: 'failure' }).missed).toBe(true)
  })

  test('its password when the steps skipped are those a replay passed over', () => {
    const steps = [step('tidy', 'skipped'), step('badge', 'skipped'), step('open', 'success')]
    expect(endOf(steps).said).toBe(true)
  })

  test('nothing more when it was cancelled, or cut short of its steps', () => {
    expect(endOf(OPENED, { status: 'cancelled' }).said).toBeUndefined()
    expect(endOf(OPENED, { whole: false }).said).toBeUndefined()
  })

  test('nothing more while it waits', () => {
    expect(endOf(OPENED, { status: 'waiting-approval' }).said).toBeUndefined()
  })

  test('nothing more when one item of a loop failed before its account', () => {
    const loop = (second: readonly ExecutedStep[]) =>
      step('each', 'success', {
        iterations: [
          { index: 0, steps: [step('tidy', 'success'), step('open', 'success')] },
          { index: 1, steps: second },
        ],
      })
    const opened = [step('tidy', 'success'), step('open', 'success')]
    expect(endOf([loop(opened)], { name: 'each-renamed' }).said).toBe(true)
    expect(endOf([loop([step('tidy', 'failure')])], { name: 'each-renamed' })).toEqual({
      follows: false,
      took: true,
      missed: true,
    })
  })

  test('only that it is followed, for a run that is', () => {
    expect(endOf([step('open', 'success')], { name: 'sent' })).toEqual({ follows: true })
  })

  test('what an earlier segment missed stays missed', () => {
    const word = wordAtEnd(app, 'renamed', {
      holding: { called: calledOf(true), before: { follows: false, missed: true } },
      status: 'success',
      steps: OPENED,
      whole: true,
    })
    expect(word.said).toBeUndefined()
  })
})

/** A step a replay passes over. */
const passed = (name: string, ranOthers = false) => ({ name, ranOthers })

describe('what a replay starts from saying', () => {
  test('nothing missed when the step that opens the account runs again', () => {
    const word = wordOfReplay(app, 'renamed', {
      word: { follows: false, missed: true },
      unfollowed: true,
      passedOver: [passed('tidy'), passed('badge')],
    })
    expect(word).toEqual({ follows: false })
  })

  test('missed when it passes over one an earlier version ran, or a loop that held one', () => {
    const early = { word: {}, unfollowed: true, passedOver: [passed('open')] }
    expect(wordOfReplay(app, 'renamed', early).missed).toBe(true)
    const word: RunWord = { follows: false, took: true }
    const held = {
      word,
      unfollowed: true,
      passedOver: [passed('each', true)],
    }
    expect(wordOfReplay(app, 'each-renamed', held)).toEqual({
      follows: false,
      took: true,
      missed: true,
    })
  })

  test('followed when the original was', () => {
    const word = wordOfReplay(app, 'sent', {
      word: { follows: true },
      unfollowed: false,
      passedOver: [],
    })
    expect(word).toEqual({ follows: true })
  })
})

describe('the other values sent under the name of a password', () => {
  const triggerData = {
    people: [{ secret: 'Genet-Marine-47!' }, { secret: 'Ajonc-Sauvage-12' }],
    team: 'Atelier Nord',
  }
  const held = heldPasswords(['Genet-Marine-47!'])

  test('are hidden with it when nothing follows it', () => {
    const all = withNamesakes(app, 'renamed', { holding: undefined, triggerData, held })
    expect([...all]).toContain('Ajonc-Sauvage-12')
    expect([...all]).not.toContain('Atelier Nord')
  })

  test('are left when the configuration follows it', () => {
    expect(withNamesakes(app, 'sent', { holding: undefined, triggerData, held })).toBe(held)
  })
})
