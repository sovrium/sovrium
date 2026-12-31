/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { keyedByIndexedName } from './account-purge-run-index'

describe('keyedByIndexedName', () => {
  const records = new Map([
    ['desk_notes', new Set(['1', '2'])],
    ['contracts', new Set(['9'])],
  ])

  test('re-keys a relation under the configured name the run index holds', () => {
    expect(keyedByIndexedName(['Desk Notes'], records)).toEqual(
      new Map([['Desk Notes', new Set(['1', '2'])]])
    )
  })

  test('keeps a name already written as its relation', () => {
    expect(keyedByIndexedName(['contracts'], records)).toEqual(
      new Map([['contracts', new Set(['9'])]])
    )
  })

  test('gives the ids to every spelling of one relation, once each', () => {
    expect([
      ...keyedByIndexedName(['Desk Notes', 'desk_notes', 'Desk Notes'], records).keys(),
    ]).toEqual(['Desk Notes', 'desk_notes'])
  })

  test('drops an indexed name whose relation holds no erased record, and the empty legacy name', () => {
    expect(keyedByIndexedName(['Invoices', ''], records)).toEqual(new Map())
  })
})
