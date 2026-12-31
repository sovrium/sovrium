/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { envReferencePlaceSteps } from './env-reference-validation'
import { describeReferencePlace, kindOfKey, readableName } from './env-reference-words-service'

const app = {
  tables: [
    {
      name: 'orders',
      webhooks: [{ name: 'billing-bearer', auth: { token: '$env.BILLING_TOKEN' } }],
    },
  ],
  connections: [{ name: 'crm', label: 'CRM', props: { clientSecret: '$env.CRM_CLIENT_SECRET' } }],
  automations: [
    {
      name: 'notify-carrier',
      label: 'New order — tell the carrier',
      actions: [
        {
          name: 'onlyWithAnAddress',
          props: { condition: { conditions: [{ field: '$env.CARRIER_URL' }] } },
        },
        { name: 'sendDispatch', props: { url: '$env.CARRIER_URL' } },
      ],
    },
  ],
  auth: { emailFrom: '$env.MAIL_FROM' },
}

const wordsOf = (name: string) =>
  (envReferencePlaceSteps(app).get(name) ?? []).map((place) => describeReferencePlace(place.steps))

describe('describeReferencePlace', () => {
  test('names the outer entry by its name made readable, an inner one by kind and name', () => {
    expect(wordsOf('BILLING_TOKEN')).toEqual([
      { kind: 'webhook', words: 'Orders → webhook Billing bearer, Auth token' },
    ])
  })

  test('reads a declared label, and drops props', () => {
    expect(wordsOf('CRM_CLIENT_SECRET')).toEqual([
      { kind: 'connection', words: 'CRM → Client secret' },
    ])
  })

  test('the setting is the first and the last key, list positions dropped, acronyms in capitals', () => {
    expect(wordsOf('CARRIER_URL')).toEqual([
      {
        kind: 'action',
        words: 'New order — tell the carrier → action Only with an address, Condition field',
      },
      { kind: 'action', words: 'New order — tell the carrier → action Send dispatch, URL' },
    ])
  })

  test('a place under no named entry reads as its setting', () => {
    expect(wordsOf('MAIL_FROM')).toEqual([{ kind: 'auth', words: 'Auth email from' }])
  })

  test('the places follow envReferenceLocations, one per entry', () => {
    expect((envReferencePlaceSteps(app).get('CARRIER_URL') ?? []).map((p) => p.location)).toEqual([
      "Automation 'notify-carrier' action 'onlyWithAnAddress' props.condition.conditions[0].field",
      "Automation 'notify-carrier' action 'sendDispatch' props.url",
    ])
  })
})

describe('readableName and kindOfKey', () => {
  test('split names on case and separators', () => {
    expect(readableName('notify-carrier')).toBe('Notify carrier')
    expect(readableName('tokenUrl')).toBe('Token URL')
    expect(readableName('stock_count')).toBe('Stock count')
    expect(kindOfKey('actionTemplates')).toBe('action template')
    expect(kindOfKey('properties')).toBe('property')
  })
})
