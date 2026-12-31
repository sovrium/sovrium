/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  countPlacesByKind,
  countReferencePlaces,
  readReferencePlace,
} from './env-reference-place-service'
import { envReferenceLocations } from './env-reference-validation'

describe('readReferencePlace', () => {
  test('names a place by its innermost named entry', () => {
    expect(readReferencePlace("Table 'orders' webhook 'billing-bearer' auth.token")).toEqual({
      kind: 'webhook',
      name: 'billing-bearer',
    })
    expect(readReferencePlace("Connection 'crm' props.clientSecret")).toEqual({
      kind: 'connection',
      name: 'crm',
    })
    expect(readReferencePlace("Automation 'stock-count' triggers[0].auth.token")).toEqual({
      kind: 'automation',
      name: 'stock-count',
    })
    expect(readReferencePlace("ActionTemplate 'notify' props.url")?.kind).toBe('action template')
  })

  test('a text naming no entry is no place', () => {
    expect(readReferencePlace('Auth.emailFrom')).toBeUndefined()
    expect(readReferencePlace('plain words')).toBeUndefined()
  })

  test('reads back every place the Environment read words', () => {
    const app = {
      tables: [
        {
          name: 'orders',
          webhooks: [{ name: 'relay', auth: { token: '$env.TOKEN' } }],
        },
      ],
      connections: [{ name: 'crm', props: { clientSecret: '$env.TOKEN' } }],
    }
    const places = envReferenceLocations(app).get('TOKEN') ?? []
    expect(places.map(readReferencePlace)).toEqual([
      { kind: 'webhook', name: 'relay' },
      { kind: 'connection', name: 'crm' },
    ])
  })
})

describe('countReferencePlaces', () => {
  test('counts by kind in plain nouns, kinds in their first order', () => {
    expect(
      countReferencePlaces([
        "Table 'orders' webhook 'billing-bearer' auth.token",
        "Table 'orders' webhook 'ledger-mirror' auth.token",
      ])
    ).toBe('2 webhooks')
    expect(
      countReferencePlaces([
        "Automation 'stock-count' triggers[0].auth.token",
        "Connection 'crm' props.clientSecret",
      ])
    ).toBe('1 automation, 1 connection')
    expect(countReferencePlaces(["Page 'home' property 'a' x", "Page 'b' property 'c' y"])).toBe(
      '2 properties'
    )
  })

  test('counts nothing for an empty list or one holding a text that is no place', () => {
    expect(countReferencePlaces([])).toBeUndefined()
    expect(countReferencePlaces(["Connection 'crm' props.clientSecret", 'plain'])).toBeUndefined()
  })
})

describe('countPlacesByKind', () => {
  test('counts by kind in plain English nouns, in the order they first appear', () => {
    expect(countPlacesByKind(['action', 'action'])).toBe('2 actions')
    expect(countPlacesByKind(['webhook', 'connection', 'webhook'])).toBe('2 webhooks, 1 connection')
    expect(countPlacesByKind([])).toBeUndefined()
  })

  test('prints the noun given for a kind, still counting by the kind', () => {
    const nouns: Readonly<Record<string, string>> = {
      sso: 'fournisseurs d’identité',
      connection: 'connexion',
    }
    expect(countPlacesByKind(['sso', 'connection', 'sso'], (kind) => nouns[kind])).toBe(
      '2 fournisseurs d’identité, 1 connexion'
    )
    expect(countPlacesByKind(['action', 'action'], () => undefined)).toBe('2 actions')
  })
})
