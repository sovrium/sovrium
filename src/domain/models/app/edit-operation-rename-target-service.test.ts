/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import {
  renameTargets,
  severalNamed,
  targetsWithin,
  unknownName,
} from './edit-operation-rename-target-service'

const PARTS = readAppParts({
  tables: [
    {
      name: 'clients',
      labelPlural: 'Clients',
      fields: [
        { name: 'client', label: 'Client', type: 'single-line-text' },
        { name: 'status', label: 'Status', type: 'single-line-text' },
      ],
    },
    {
      name: 'invoices',
      labelPlural: 'Invoices',
      fields: [{ name: 'status', label: 'Status', type: 'single-line-text' }],
    },
  ],
  pages: [{ name: 'home', path: '/', meta: { title: 'This week' }, components: [] }],
})

const kindsOf = (from: string): readonly string[] =>
  renameTargets(PARTS, from).map(({ kind }) => kind)

describe('what a name sent to rename_label means', () => {
  test('a kind of thing before a detail, each detail otherwise, then a page', () => {
    expect(kindsOf('Client')).toEqual(['entity'])
    expect(kindsOf('Status')).toEqual(['field', 'field'])
    expect(kindsOf('This week')).toEqual(['page'])
    expect(kindsOf('Suppliers')).toEqual([])
  })

  test('a detail first, inside the kind of thing named', () => {
    const [clients] = PARTS.entities
    if (clients === undefined) throw new Error('the fixture has clients')
    expect(targetsWithin(PARTS, clients, 'Client').map(({ kind }) => kind)).toEqual(['field'])
    expect(targetsWithin(PARTS, clients, 'Invoices')).toEqual([])
  })
})

describe('the refusals of a name', () => {
  test('in several places names each, and says how to choose', () => {
    expect(severalNamed('Status', renameTargets(PARTS, 'Status'))).toMatchObject({
      result: {
        status: 'refused',
        reason: 'ambiguous-name',
        suggestions: ['Status in Clients', 'Status in Invoices'],
      },
    })
  })

  test('nowhere in the app offers the nearest, or the one it holds', () => {
    expect(unknownName(PARTS, { from: 'Invoises', to: 'Bills' })).toMatchObject({
      result: { reason: 'unknown-name', suggestions: ['Invoices'] },
    })
    expect(
      unknownName(PARTS, { from: 'big status box', to: 'Stage', in: 'Clients' })
    ).toMatchObject({ result: { reason: 'unknown-name', suggestions: ['Status'] } })
  })
})
