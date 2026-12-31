/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { leavingWords, refuseNeeded, removeField } from './edit-operation-detail-removal-service'
import { setFieldRule } from './edit-operation-yaml-service'
import type { Detail } from './edit-operation-detail-words-service'

const TEXT = `name: atelier
tables:
  - id: 1
    name: orders
    label: Order
    labelPlural: Orders
    fields:
      - { id: 1, name: customer, label: Customer, type: single-line-text }
      - { id: 2, name: price, label: Price, type: decimal }
      - { id: 3, name: total, label: Total, type: formula, formula: price * 2 }
      - { id: 4, name: gift_note, label: Gift note, type: single-line-text } # wrapped too
      - { id: 5, name: state, label: State, type: single-line-text }
    views:
      - { id: 1, name: By state, groupBy: { field: state } }
pages:
  - name: orders
    path: /orders
    components:
      - type: table
        dataSource: { table: orders }
        columns: [{ field: customer }, { field: gift_note }]
forms:
  - id: 1
    name: new-order
    title: Order a print
    submitTo: { table: orders }
    fields:
      - { kind: table-field, column: customer }
automations:
  - name: tidy-each-order
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - name: tidy
        type: record
        operator: update
        props:
          table: orders
          data:
            gift_note: ''
            state: New
`

const detailOf = (text: string, name: string): Detail => {
  const parts = readAppParts(Bun.YAML.parse(text))
  const entity = parts.entities[0]!
  const field = entity.fields.find((each) => each.name === name)!
  return { input: { text, parts, roles: ['admin'], signIn: false }, entity, field }
}

const refusalOf = (name: string, text = TEXT): string => {
  const plan = refuseNeeded(detailOf(text, name))
  return plan?.kind === 'answer' ? plan.result.summary : ''
}

describe('removeField', () => {
  test('it leaves its kind of thing and everything that lists or fills it', () => {
    const text = removeField(TEXT, 'orders', 'gift_note') ?? ''
    expect(text).not.toContain('gift_note')
    expect(text).toContain('      - { field: customer }')
    expect(text).toContain('            state: New')
    expect(
      (Bun.YAML.parse(text) as { tables: { fields: object[] }[] }).tables[0]?.fields
    ).toHaveLength(4)
  })

  test('it is taken out of the file that is that kind of thing', () => {
    const own = 'name: orders\nfields:\n  - { name: a }\n  - { name: b }\n'
    expect(removeField(own, 'orders', 'b')).toBe('name: orders\nfields:\n  - { name: a }\n')
    expect(removeField(own, 'orders', 'c')).toBeUndefined()
    expect(removeField(own, 'clients', 'a')).toBeUndefined()
  })
})

const withSettings = (settings: string): string =>
  `name: atelier
tables:
  - id: 1
    name: clients # who pays
    fields:
      - { id: 2, name: phone, type: phone-number }
      - { id: 3, name: note, type: long-text }
    permissions:
      read: authenticated
      fields:
${settings}`

describe('the settings of a field taken out', () => {
  test('leave with it, those of the others staying', () => {
    const next = removeField(
      withSettings(
        '        - { field: phone, read: [admin] }\n        - { field: note, read: [admin] }\n'
      ),
      'clients',
      'note'
    )
    expect(next).toContain('name: clients # who pays')
    expect(next).not.toContain('note')
    expect(Bun.YAML.parse(next ?? '')).toMatchObject({
      tables: [{ permissions: { fields: [{ field: 'phone', read: ['admin'] }] } }],
    })
  })

  test('leave no key with nothing under it, and others can be set later', () => {
    const next = removeField(
      withSettings('        - field: note\n          read: [admin]\n'),
      'clients',
      'note'
    )
    const { tables } = Bun.YAML.parse(next ?? '') as {
      tables: readonly { readonly permissions: unknown }[]
    }
    expect(tables[0]?.permissions).toEqual({ read: 'authenticated' })
    const setAgain = setFieldRule(next ?? '', 'clients', 'phone', { read: ['admin'] })
    expect(Bun.YAML.parse(setAgain ?? '')).toMatchObject({
      tables: [{ permissions: { fields: [{ field: 'phone', read: ['admin'] }] } }],
    })
  })
})

describe('refuseNeeded', () => {
  test('a detail only listed or filled is not refused', () => {
    expect(refuseNeeded(detailOf(TEXT, 'gift_note'))).toBeUndefined()
  })

  test('what is worked out from it is named, with the call removing that first', () => {
    const summary = refusalOf('price')
    expect(summary).toStartWith('Total of Orders needs Price of Orders.')
    expect(summary).toContain('{"thing": "Total", "in": "Orders"}')
    expect(summary).toEndWith('Nothing was changed.')
  })

  test('a list, a form, a page and an automation are named in the words of the app', () => {
    expect(refusalOf('state')).toStartWith('The list By state of Orders needs State')
    expect(refusalOf('customer')).toStartWith('The form Order a print needs Customer')
    const quoted = TEXT.replace('- type: table', '- type: table\n        groupBy: gift_note')
    expect(refusalOf('gift_note', quoted)).toContain('The page Orders needs Gift note')
    const only = TEXT.replace('            state: New\n', '')
    expect(refusalOf('gift_note', only)).toContain('{"thing": "Tidy each order"}')
  })
})

describe('leavingWords', () => {
  test('the pages, forms and automations it leaves are named once', () => {
    expect(leavingWords(detailOf(TEXT, 'gift_note'))).toBe(
      ' It also leaves the page Orders and the automation Tidy each order.'
    )
    expect(leavingWords(detailOf(TEXT, 'total'))).toBe('')
  })
})
