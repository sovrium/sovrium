/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { passwordSourcesOf } from './account-password-sources'
import {
  isMaskedPassword,
  maskPasswords,
  passwordsOfRecordedRun,
  passwordsOfCall,
  passwordsOfRun,
} from './account-passwords'
import { createCalledWriteOnlyValues } from './write-only-values'
import type { App } from '@/domain/models/app'

const PASSWORD = 'Genet-Marine-47!'

const open = (password: string, name = 'openAccount') => ({
  name,
  type: 'auth',
  operator: 'createUser',
  props: { email: '{{trigger.data.email}}', name: 'Léa', password },
})
const choose = { name: 'choose', type: 'code', operator: 'runTypescript', props: { code: '' } }

const appOf = (automations: Readonly<Record<string, readonly unknown[]>>, actions?: unknown) =>
  ({
    name: 'maison',
    automations: Object.entries(automations).map(([name, steps]) => ({
      name,
      triggers: [],
      actions: steps,
    })),
    ...(actions === undefined ? {} : { actions }),
  }) as unknown as App

const app = appOf({
  sent: [open('{{trigger.data.password}}')],
  'made-up': [choose, open('{{ steps.choose.password }}')],
  people: [
    {
      name: 'each',
      type: 'loop',
      operator: 'each',
      props: { items: '{{trigger.data.people}}', actions: [open('{{person.secret}}', 'openOne')] },
    },
  ],
  caller: [
    {
      name: 'hand',
      type: 'automation',
      operator: 'call',
      props: { name: 'called', inputData: { first: '{{trigger.data.password}}' } },
    },
  ],
  called: [open('{{trigger.input.first}}')],
  joined: [open('{{trigger.data.name}}-2026!')],
  plain: [choose],
})

const run = (automationName: string, triggerData: unknown, outputs = {}) => ({
  automationName,
  triggerData,
  outputs,
})
const valuesOf = (held: ReadonlySet<string>) => [...held]

const heldBy = (password: string) =>
  passwordsOfRun(app, run('sent', { body: { password, role: password } }))

const recorded = (automationName: string, name = 'openAccount') =>
  passwordsOfRecordedRun(passwordSourcesOf(app, automationName), {
    triggerData: { body: { note: 'x' } },
    steps: [{ name, input: { email: 'lea@maison.test', password: PASSWORD } }],
  })

const call = (name: string) => ({
  name: 'next',
  type: 'automation',
  operator: 'call',
  props: { name, inputData: { p: '{{trigger.input.p}}' } },
})

describe('passwordsOfRun', () => {
  test('finds the password a run was sent, and the one a step made up', () => {
    const sent = passwordsOfRun(app, run('sent', { body: { password: PASSWORD } }))
    const madeUp = passwordsOfRun(app, run('made-up', {}, { choose: { password: PASSWORD } }))
    expect(valuesOf(sent)).toEqual([PASSWORD])
    expect(valuesOf(madeUp)).toEqual([PASSWORD])
  })

  test('finds the password of each item a loop goes over, under its name', () => {
    const triggerData = { people: [{ secret: PASSWORD }, { secret: 'Tilleul-Gare-29!' }] }
    expect(valuesOf(passwordsOfRun(app, run('people', triggerData)))).toEqual([
      PASSWORD,
      'Tilleul-Gare-29!',
    ])
  })

  test('finds the password a run hands on to the automation that opens the account', () => {
    const held = passwordsOfRun(app, run('caller', { body: { password: PASSWORD } }))
    expect(valuesOf(held)).toEqual([PASSWORD])
  })

  test('takes none from a value a template joins to other text, but the one an account got', () => {
    const called = createCalledWriteOnlyValues()
    const joined = run('joined', { body: { name: 'Lea' } })
    expect(valuesOf(passwordsOfRun(app, joined))).toEqual([])
    called.recordPassword('Lea-2026!')
    const held = passwordsOfRun(app, { ...joined, ledger: { called } })
    expect(maskPasswords({ to: 'Lea', text: 'Use Lea-2026!' }, held)).toEqual({
      to: 'Lea',
      text: 'Use ***',
    })
  })

  test('an automation that opens no account carries none', () => {
    expect(valuesOf(passwordsOfRun(app, run('plain', { body: { password: 'x' } })))).toEqual([])
  })
})

describe('passwordsOfCall', () => {
  test('finds the password an agent’s call opens an account with, and none in another call', () => {
    const args = { email: 'lea@maison.test', password: PASSWORD }
    expect(valuesOf(passwordsOfCall('auth.createUser', args))).toEqual([PASSWORD])
    expect(valuesOf(passwordsOfCall('record.create', args))).toEqual([])
  })
})

describe('maskPasswords', () => {
  test('hides the password in an error that quotes it, and wherever a text carries it', () => {
    const held = heldBy(PASSWORD)
    expect(maskPasswords(`'${PASSWORD}' was refused`, held)).toBe(`'***' was refused`)
    expect(maskPasswords([{ raw: `{"p":"${PASSWORD}"}` }], held)).toEqual([{ raw: '{"p":"***"}' }])
  })

  test.each(['a', '2026', 'maison'])(
    'a password under eight characters (%s) is hidden where it stands alone, whatever holds it',
    (password) => {
      const note: string = 'La maison ouvre en 2026, a midi'
      const data: Readonly<Record<string, string>> = { password, role: password, note }
      expect(maskPasswords(data, heldBy(password))).toEqual({
        password: '***',
        role: '***',
        note,
      })
    }
  )

  test('one that reads as a word is hidden in a sentence, never inside a longer word', () => {
    const held = heldBy('maisonverte')
    expect(maskPasswords('Your first password is maisonverte.', held)).toBe(
      'Your first password is ***.'
    )
    expect(maskPasswords('les maisonvertes de Lea', held)).toBe('les maisonvertes de Lea')
  })

  test.each(['-_-_-_-_-', '$^.*+?()[]{}|/\\', '--------'])(
    'one made of signs alone (%s) is hidden as it is spelled',
    (password) => {
      expect(maskPasswords(`Use ${password} once`, heldBy(password))).toBe('Use *** once')
    }
  )

  test('a password that contains three stars is hidden like any other', () => {
    expect(maskPasswords({ p: 'My***Pass9word' }, heldBy('My***Pass9word'))).toEqual({ p: '***' })
    expect(isMaskedPassword('My***Pass9word')).toBe(false)
    expect(isMaskedPassword('***')).toBe(true)
  })

  test('leaves dates and numbers as they are', () => {
    const at = new Date(0)
    expect(maskPasswords({ at, n: 1, none: null }, heldBy(PASSWORD))).toEqual({
      at,
      n: 1,
      none: null,
    })
  })
})

describe('passwordsOfRecordedRun', () => {
  test('reads the password an earlier version kept in the step that opened the account', () => {
    expect(valuesOf(recorded('sent'))).toEqual([PASSWORD])
  })

  test('a step whose automation left the configuration is read by the name of its argument', () => {
    expect(valuesOf(recorded('gone'))).toEqual([PASSWORD])
    // Renamed since: nothing in the configuration describes it either.
    expect(valuesOf(recorded('sent', 'openedBefore'))).toEqual([PASSWORD])
    const started = { triggerData: { password: PASSWORD }, steps: [] }
    const held = passwordsOfRecordedRun(passwordSourcesOf(app, 'gone'), started)
    expect(valuesOf(held)).toEqual([PASSWORD])
  })

  test('a step the configuration describes as something else is left alone', () => {
    expect(valuesOf(recorded('plain', 'choose'))).toEqual([])
  })

  test('reads the steps a loop kept inside its own row', () => {
    const step = { name: 'openOne', type: 'auth', status: 'completed' }
    const held = passwordsOfRecordedRun(passwordSourcesOf(app, 'people'), {
      triggerData: null,
      steps: [
        {
          name: 'each',
          nested: {
            iterations: [{ index: 0, steps: [{ ...step, input: { password: PASSWORD } }] }],
          },
        },
      ],
    })
    expect(valuesOf(held)).toEqual([PASSWORD])
  })
})

describe('passwordSourcesOf', () => {
  test('reads a reusable template as its caller wrote it', () => {
    const templated = appOf(
      {
        open: [{ name: 'step', type: 'ref', $ref: 'opener', $vars: { pw: '{{trigger.data.pw}}' } }],
      },
      [{ name: 'opener', action: open('$pw', 'opener') }]
    )
    expect(passwordSourcesOf(templated, 'open').paths).toEqual(['trigger.data.pw'])
  })

  test('two automations that call each other are read once each', () => {
    const looped = appOf({ one: [call('two')], two: [call('one'), open('{{trigger.input.p}}')] })
    expect(passwordSourcesOf(looped, 'one').paths).toEqual(['trigger.input.p'])
  })
})
