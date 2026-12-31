/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { everyParentHeld, parentsNamedBy, ruleParentsOf } from './business-rule-parents-service'
import type { App } from '@/domain/models/app'

const linesWith = (rules: readonly unknown[]): App =>
  ({
    name: 'billing',
    tables: [
      { id: 1, name: 'invoices', fields: [{ id: 1, name: 'status', type: 'single-line-text' }] },
      {
        id: 2,
        name: 'lines',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' },
          {
            id: 2,
            name: 'invoice',
            type: 'relationship',
            relatedTable: 'invoices',
            relationType: 'many-to-one',
          },
        ],
        rules,
      },
    ],
  }) as unknown as App

const draftOnly = {
  name: 'draft-only',
  kind: 'validate',
  require: { field: 'invoice.status', operator: 'eq', value: 'draft' },
  message: 'Not a draft.',
}
const frozen = {
  name: 'frozen',
  kind: 'lock',
  when: { field: 'invoice.status', operator: 'eq', value: 'final' },
}
const parents = [{ relation: 'invoice', relatedTable: 'invoices' }]

describe('ruleParentsOf', () => {
  test('names each relationship the rules read through once', () => {
    expect(ruleParentsOf(linesWith([draftOnly, frozen]), 'lines')).toEqual(parents)
  })

  test('is empty for rules reading the record alone, for no rules and for no table', () => {
    const own = { ...draftOnly, require: { field: 'label', operator: 'neq', value: '' } }
    expect(ruleParentsOf(linesWith([own]), 'lines')).toEqual([])
    expect(ruleParentsOf(linesWith([]), 'lines')).toEqual([])
    expect(ruleParentsOf(linesWith([draftOnly]), 'invoices')).toEqual([])
    expect(ruleParentsOf(linesWith([draftOnly]), 'missing')).toEqual([])
  })
})

describe('parentsNamedBy', () => {
  test('names the parent a row hangs under and the one it moves to', () => {
    const named = parentsNamedBy(parents, [{ existing: { invoice: 1 }, change: { invoice: '2' } }])
    expect(named).toEqual(new Map([['invoice', new Set(['1', '2'])]]))
  })

  test('a blank, a missing and an unlinked parent name nothing', () => {
    const named = parentsNamedBy(parents, [
      { change: { invoice: null } },
      { change: { invoice: '' } },
      { change: { label: 'Workshop' } },
    ])
    expect(named).toEqual(new Map([['invoice', new Set()]]))
  })
})

describe('everyParentHeld', () => {
  const held = new Map([['invoice', new Set(['1', '2'])]])

  test('holds when every parent named was held, and when none is named', () => {
    expect(everyParentHeld(new Map([['invoice', new Set(['2'])]]), held)).toBe(true)
    expect(everyParentHeld(new Map([['invoice', new Set<string>()]]), new Map())).toBe(true)
  })

  test('does not once a row names a parent that was not', () => {
    expect(everyParentHeld(new Map([['invoice', new Set(['3'])]]), held)).toBe(false)
    expect(everyParentHeld(new Map([['order', new Set(['1'])]]), held)).toBe(false)
  })
})
