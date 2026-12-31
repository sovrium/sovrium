/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { islandPropsForReader } from './island-props-for-reader'
import { tableScopeOf } from './table-field-scope'
import type { ReaderFieldModel } from './island-props-reader-scope'
import type { Tables } from '@/domain/models/app/tables'

const plots = {
  id: 1,
  name: 'plots',
  fields: [
    { id: 1, name: 'plot', type: 'single-line-text' },
    { id: 2, name: 'word_left', type: 'single-line-text' },
    { id: 3, name: 'phone', type: 'phone-number' },
  ],
} as unknown as Tables[number]

/** A reader served the plot alone, on a page keeping its author's questions or not. */
const modelOf = (keepsQuestions: boolean): ReaderFieldModel => {
  const scope = tableScopeOf(plots, ['plot'])
  return { byTable: new Map([['plots', scope]]), everywhere: scope, keepsQuestions }
}

const told = (props: object, keepsQuestions = true, island = 'data-table'): unknown =>
  islandPropsForReader(props, modelOf(keepsQuestions), (html) => html, island)

const SENT = { word_left: 'Please call me', plot: 'phone', extra: { phone: ['phone'] } }

const STEPS: Readonly<Record<string, object>> = {
  'a step updating a record': { type: 'crud', operation: 'update', table: 'plots', data: SENT },
  'a step creating a record': { type: 'crud', operation: 'create', table: 'plots', data: SENT },
  'a step naming no table': { type: 'crud', operation: 'update', data: SENT },
  'a step running an automation': { type: 'automation', name: 'tell', inputData: SENT },
  'a step calling an address': { type: 'fetch', url: '/hook', body: SENT },
}

describe('what a step sends', () => {
  test.each(Object.keys(STEPS))('%s sends what its author wrote', (name) => {
    const action = STEPS[name]
    const row = { rowActions: [{ label: 'Leave word', action }] }
    const own = { props: { action } }
    expect(told(row)).toBe(row)
    expect(told(own)).toBe(own)
  })

  test('a form running an automation sends what its author wrote', () => {
    const form = { operation: 'automation', table: 'plots', inputData: SENT }
    expect(told(form, true, 'crud-form')).toBe(form)
  })

  test('a reference to a field she may not read stays out of it', () => {
    const data = { plot: 'Plot 12', extra: '$record.word_left' }
    const action = { type: 'crud', operation: 'update', table: 'plots', data }
    expect(told({ action })).toEqual({ action: { ...action, data: { plot: 'Plot 12' } } })
  })

  test('a page that does not keep its author questions sends the fields she reads alone', () => {
    const data = { word_left: 'Please call me', plot: 'Plot 12' }
    const action = { type: 'crud', operation: 'update', table: 'plots', data }
    expect(told({ action }, false)).toEqual({ action: { ...action, data: { plot: 'Plot 12' } } })
  })

  test('the same keys anywhere else, a stored row included, are judged as fields', () => {
    expect(told({ table: 'plots', data: SENT })).toEqual({ table: 'plots', data: { extra: {} } })
    const row = { type: 'crud', data: { word_left: 'x' }, plot: 'Plot 12' }
    expect(told({ table: 'plots', rows: [row] })).toEqual({
      table: 'plots',
      rows: [{ type: 'crud', data: {}, plot: 'Plot 12' }],
    })
  })
})

describe('a form editing a record', () => {
  const form = {
    operation: 'update',
    table: 'plots',
    fields: [
      { name: 'plot', type: 'single-line-text' },
      { name: 'word_left', type: 'single-line-text', displayLabel: 'A word on this plot' },
    ],
    sections: [{ title: 'Word', fields: ['word_left', 'phone'] }],
    record: { plot: 'Plot 12', word_left: 'two-letters' },
  }

  test('keeps the questions it is drawn with, and no value of a field she may not read', () => {
    expect(told(form, true, 'crud-form')).toEqual({
      ...form,
      sections: [{ title: 'Word', fields: ['word_left'] }],
      record: { plot: 'Plot 12' },
    })
  })

  test('asks what she reads alone on a page that does not keep its author questions', () => {
    expect(told(form, false, 'crud-form')).toEqual({
      ...form,
      fields: [form.fields[0]],
      sections: [{ title: 'Word', fields: [] }],
      record: { plot: 'Plot 12' },
    })
  })
})
