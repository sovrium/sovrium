/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { VIEW_NEW_RECORD_KEY, withNewRecordValues } from './new-record-value-meta'

const table = {
  name: 'contacts',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'stage', type: 'single-line-text' },
    { name: 'office', type: 'single-line-text' },
  ],
} as never
const eq = (field: string, value: unknown) => ({ field, operator: 'eq', value })

/** The grid's field meta once the values are read, the view showing `name` alone. */
const metaOf = (grid: {
  readonly filter?: readonly object[]
  readonly said?: object
  readonly meta?: Record<string, unknown>
}) =>
  withNewRecordValues(
    { dataTableFieldMeta: grid.meta ?? { name: { type: 'single-line-text' } } } as never,
    table,
    {
      type: 'table',
      dataSource: { table: 'contacts', filter: grid.filter },
      props: { ...(grid.said !== undefined && { [VIEW_NEW_RECORD_KEY]: grid.said }) },
    } as never
  ).dataTableFieldMeta

describe('withNewRecordValues, for a grid reading through a view', () => {
  const fields = ['name', 'stage']

  test('gives a value on a field the view does not show, held by that view', () => {
    const said = { view: 'leads', fields, conditions: [eq('stage', 'Lead')] }
    expect(metaOf({ said })).toEqual({
      name: { type: 'single-line-text' },
      stage: { type: 'single-line-text', viewValue: { view: 'leads', value: 'Lead' } },
    })
  })

  test('says in both what the filter gives, and in the view alone that they disagree', () => {
    const filter = [eq('name', 'Ann')]
    const agreeing = { view: 'leads', fields, conditions: [eq('name', 'Ann')] }
    expect(metaOf({ filter, said: agreeing })).toEqual({
      name: { type: 'single-line-text', newValue: 'Ann' },
    })
    const other = { view: 'leads', fields, conditions: [eq('name', 'Bob')] }
    expect(metaOf({ filter, said: other })).toEqual({
      name: {
        type: 'single-line-text',
        newValue: 'Ann',
        viewValue: { view: 'leads', value: null },
      },
    })
  })

  test('gives no value, from either, on a field she may not both read and write', () => {
    const said = { view: 'leads', fields: ['stage'], conditions: [] }
    expect(metaOf({ filter: [eq('name', 'Ann')], said })).toEqual({
      name: { type: 'single-line-text' },
    })
  })
})
