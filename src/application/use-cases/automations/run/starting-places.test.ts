/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mergedPlaces, startingPlacesOf } from './starting-places'
import type { App } from '@/domain/models/app'

const open = (email: string, password = '{{trigger.data.first_secret}}') => ({
  name: 'open',
  type: 'auth',
  operator: 'createUser',
  props: { email, name: 'Newcomer', password },
})
const send = (props: object) => ({ name: 'tell', type: 'email', operator: 'send', props })
const call = (name: string, inputData: object) => ({
  name: `call-${name}`,
  type: 'automation',
  operator: 'call',
  props: { name, inputData },
})
const loop = (action: object) => ({
  name: 'each',
  type: 'loop',
  operator: 'each',
  props: { items: '{{trigger.data.people}}', actions: [action] },
})

const app = {
  name: 'atelier',
  tables: [
    {
      name: 'people',
      fields: [
        { id: 1, name: 'login', type: 'email' },
        { id: 2, name: 'team', type: 'single-line-text' },
      ],
    },
  ],
  forms: [
    {
      name: 'join',
      submitTo: { table: 'people' },
      fields: [
        { kind: 'table-field', column: 'login' },
        { kind: 'standalone', name: 'sponsor', inputType: 'email' },
        { kind: 'standalone', name: 'note', inputType: 'long-text' },
      ],
    },
    {
      name: 'ask',
      submitTo: { automation: 'asked' },
      fields: [{ kind: 'standalone', name: 'who', inputType: 'email' }],
    },
  ],
  automations: [
    { name: 'account', triggers: [{ type: 'webhook' }], actions: [open('{{trigger.data.login}}')] },
    {
      name: 'letters',
      triggers: [{ type: 'webhook' }],
      actions: [
        send({
          to: '{{trigger.data.body.courriel}}',
          cc: ['{{ trigger.data.boss }}', 'Hello {{trigger.data.greeted}}'],
          replyTo: '{{default trigger.data.one trigger.data.other}}',
          subject: '{{trigger.data.subject}}',
        }),
      ],
    },
    {
      name: 'hands',
      triggers: [{ type: 'manual' }],
      actions: [
        call('called', { login: '{{trigger.input.courriel}}', note: '{{trigger.data.n}}' }),
      ],
    },
    {
      name: 'called',
      triggers: [{ type: 'automation-call' }],
      actions: [open('{{trigger.input.login}}'), call('hands', { courriel: '{{trigger.data.x}}' })],
    },
    { name: 'on-record', triggers: [{ type: 'record', table: 'people' }], actions: [] },
    { name: 'on-form', triggers: [{ type: 'form', form: 'join' }], actions: [] },
    { name: 'asked', triggers: [{ type: 'manual' }], actions: [] },
    { name: 'on-mail', triggers: [{ type: 'email' }], actions: [] },
    {
      name: 'everyone',
      triggers: [{ type: 'manual' }],
      actions: [loop(open('{{person.login}}', '{{person.work_mail}}'))],
    },
  ],
} as unknown as App

const addressesOf = (name: string) => [...startingPlacesOf(app, name).addresses]
const passwordsOf = (name: string) => [...startingPlacesOf(app, name).passwords]

describe('the places a configuration takes an email address from', () => {
  test('are the whole email of an account step', () => {
    expect(addressesOf('account')).toEqual(['login'])
  })

  test('are the whole recipients of an email step, never a part of a text or a choice', () => {
    expect(addressesOf('letters')).toEqual(['courriel', 'boss'])
  })

  test('are those an automation it calls takes one from, one that calls back read once', () => {
    expect(addressesOf('hands')).toEqual(['courriel'])
  })

  test('are the email fields of the table whose record started it', () => {
    expect(addressesOf('on-record')).toEqual(['record.login', 'previousRecord.login'])
  })

  test('are the email questions of the form that started it', () => {
    expect(addressesOf('on-form')).toEqual(['sponsor', 'login'])
    expect(addressesOf('asked')).toEqual(['who'])
  })

  test('are the correspondents of the message that started it', () => {
    expect(addressesOf('on-mail')).toEqual([
      'from.address',
      'to.address',
      'cc.address',
      'replyTo.address',
    ])
  })

  test('are none for an automation the configuration does not declare', () => {
    expect(startingPlacesOf(app, 'gone')).toEqual({ addresses: new Set(), passwords: new Set() })
  })
})

describe('the places a configuration takes a password from', () => {
  test('are where the data holds it, and the name of a loop’s item', () => {
    expect(passwordsOf('account')).toEqual(['first_secret'])
    expect(passwordsOf('everyone')).toEqual(['*.work_mail'])
    expect(passwordsOf('letters')).toEqual([])
  })
})

test('several configurations together: one that says so is enough', () => {
  const together = mergedPlaces(startingPlacesOf(app, 'account'), startingPlacesOf(app, 'letters'))
  expect([...together.addresses]).toEqual(['login', 'courriel', 'boss'])
  expect([...together.passwords]).toEqual(['first_secret'])
})
