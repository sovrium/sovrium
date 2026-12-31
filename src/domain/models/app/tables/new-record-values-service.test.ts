/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { conditionsOfEveryRow, newRecordValuesOf } from './new-record-values-service'

const fields = [
  { name: 'invoice', type: 'relationship', relationType: 'many-to-one' },
  { name: 'labels', type: 'relationship', relationType: 'many-to-many' },
  { name: 'tags', type: 'multi-select' },
  { name: 'crew', type: 'user', allowMultiple: true },
  { name: 'status', type: 'single-select' },
  { name: 'rank', type: 'integer' },
  { name: 'paid', type: 'checkbox' },
  { name: 'total', type: 'formula' },
  { name: 'author', type: 'created-by' },
]
const eq = (field: string, value: unknown) => ({ field, operator: 'eq', value })
const equals = (field: string, value: unknown) => ({ field, operator: 'equals', value })

describe('newRecordValuesOf', () => {
  test('a condition naming one value gives it, typed as its field is written', () => {
    expect(
      newRecordValuesOf(
        [eq('invoice', 2), eq('status', 'open'), eq('rank', '3'), eq('paid', 'true')],
        fields
      )
    ).toEqual({ invoice: '2', status: 'open', rank: 3, paid: true })
  })

  test.each([
    { why: 'a list', condition: { field: 'invoice', operator: 'in', value: ['1', '2'] } },
    { why: 'a list of one', condition: { field: 'invoice', operator: 'in', value: ['1'] } },
    { why: 'a range', condition: { field: 'rank', operator: 'gte', value: 3 } },
    { why: 'an exclusion', condition: { field: 'status', operator: 'neq', value: 'open' } },
    { why: 'a link to many records', condition: eq('labels', '4') },
    { why: 'several choices', condition: eq('tags', 'urgent') },
    { why: 'several people', condition: eq('crew', 'usr_1') },
    { why: 'a computed field', condition: eq('total', '12') },
    { why: 'a stamped field', condition: eq('author', 'usr_1') },
    { why: 'a value the field cannot hold', condition: eq('rank', 'three') },
    { why: 'an empty text', condition: eq('status', '') },
    { why: 'a reference left unresolved', condition: eq('invoice', { kind: 'routeParam' }) },
    { why: 'a field the table does not hold', condition: eq('invoice.client', '4') },
  ])('$why gives nothing', ({ condition }) => {
    expect(newRecordValuesOf([condition], fields)).toEqual({})
  })

  test('two conditions give the value they agree on, and nothing when they differ', () => {
    expect(newRecordValuesOf([eq('rank', 3), eq('rank', '3')], fields)).toEqual({ rank: 3 })
    expect(newRecordValuesOf([eq('rank', 3), eq('rank', 4)], fields)).toEqual({})
  })

  test('no filter gives nothing', () => {
    expect(newRecordValuesOf(undefined, fields)).toEqual({})
  })
})

describe('conditionsOfEveryRow', () => {
  test('reads an `equals` alone, and in an `and` at any depth', () => {
    expect(conditionsOfEveryRow(equals('status', 'open'))).toEqual([eq('status', 'open')])
    expect(
      conditionsOfEveryRow({
        and: [equals('status', 'open'), { and: [equals('rank', 3), { and: [] }] }],
      })
    ).toEqual([eq('status', 'open'), eq('rank', 3)])
  })

  test('reads nothing under an `or`, nor from any other operator', () => {
    expect(
      conditionsOfEveryRow({
        and: [
          { or: [equals('status', 'open'), equals('status', 'won')] },
          { or: [equals('status', 'open')] },
          { field: 'rank', operator: 'in', value: [3] },
          { field: 'rank', operator: 'greaterThan', value: 3 },
          { field: 'status', operator: 'isEmpty' },
        ],
      })
    ).toEqual([])
    expect(conditionsOfEveryRow(undefined)).toEqual([])
  })
})
