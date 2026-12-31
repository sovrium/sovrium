/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  followChoices,
  isChosenOnAPage,
  withChoices,
  type NewChoices,
} from './edit-operation-choice-places-service'

const STAGE = { table: 'deals', field: 'stage' }
const asking = (...said: readonly string[]): NewChoices => ({
  before: ['New', 'Quoted', 'Won', 'Lost'],
  said,
  labelOf: (choice) => `$t:stage.${choice.toLowerCase()}`,
})

describe('withChoices', () => {
  test('offers a choice added in its place, written as the ones beside it', () => {
    const choices = asking('New', 'Quoted', 'Signed', 'Won', 'Lost')
    expect(withChoices(['New', 'Quoted', 'Won', 'Lost'], choices)).toEqual([...choices.said])
    expect(withChoices([{ value: 'Quoted' }, { value: 'Won' }], choices)).toEqual([
      { value: 'Quoted' },
      { value: 'Signed' },
      { value: 'Won' },
    ])
    expect(withChoices([{ value: 'Quoted', label: 'Quoted' }], choices)).toEqual([
      { value: 'Quoted', label: 'Quoted' },
      { value: 'Signed', label: '$t:stage.signed' },
    ])
  })

  test('drops one that goes, and keeps what is no choice of the detail where it was', () => {
    const all = { value: '', label: 'All' }
    const won = { value: 'Won', label: 'Won' }
    const quoted = { value: 'Quoted', label: 'Quoted' }
    expect(withChoices([all, quoted, won], asking('New', 'Won', 'Lost'))).toEqual([all, won])
    expect(withChoices([all], asking('New'))).toEqual([all])
  })

  test('leaves out what a picker leaves out, unless nothing would be left to pick', () => {
    const open = ['New', 'Quoted']
    expect(withChoices(open, asking('New', 'Quoted', 'Won', 'Lost', 'Void'))).toEqual(open)
    expect(withChoices(open, asking('First', 'New', 'Quoted', 'Won', 'Lost'))).toEqual([
      'First',
      ...open,
    ])
    expect(withChoices(['New'], asking('Won', 'Lost'))).toEqual(['Won', 'Lost'])
  })
})

const DOC = {
  tables: [
    { name: 'deals', fields: [{ name: 'stage', type: 'single-select', options: ['New', 'Won'] }] },
  ],
  forms: [
    {
      name: 'deal',
      submitTo: { table: 'deals' },
      fields: [
        { kind: 'table-field', column: 'title' },
        { kind: 'table-field', column: 'stage', options: ['New', 'Won'] },
      ],
    },
  ],
  pages: [
    {
      name: 'deals',
      components: [
        {
          type: 'container',
          dataSource: { table: 'deals' },
          children: [{ type: 'button', editSelect: { field: 'stage', options: ['New'] } }],
        },
        { type: 'select', options: ['New', 'Won'] },
      ],
    },
  ],
}

describe('followChoices', () => {
  test('follows a question and a picker of the detail, never another menu that looks alike', () => {
    const choices = { ...asking('New', 'Quoted', 'Won'), before: ['New', 'Won'] }
    const after = followChoices(DOC, STAGE, choices)
    expect(after).toMatchObject({
      tables: DOC.tables,
      forms: [{ fields: [{ column: 'title' }, { options: ['New', 'Quoted', 'Won'] }] }],
      pages: [
        {
          components: [
            { children: [{ editSelect: { options: ['New', 'Quoted'] } }] },
            { options: ['New', 'Won'] },
          ],
        },
      ],
    })
  })
})

const on = (component: object, isEditable = false) =>
  isChosenOnAPage(
    {
      pages: [{ name: 'deals', components: [{ dataSource: { table: 'deals' }, ...component }] }],
    },
    STAGE,
    'Signed',
    isEditable
  )
const question = (more: object) =>
  isChosenOnAPage(
    {
      forms: [
        {
          submitTo: { table: 'deals' },
          fields: [{ column: 'title' }, { column: 'stage', ...more }],
        },
      ],
    },
    STAGE,
    'Signed',
    false
  )
expect([{}, { hidden: true }, { options: ['New'] }].map(question)).toEqual([true, false, false])
const picker = (options: readonly string[]) => ({
  children: [{ type: 'button', editSelect: { field: 'stage', options } }],
})
const list = (more: object, column: object = {}) => ({
  type: 'table',
  columns: [{ field: 'title' }, { field: 'stage', ...column }],
  ...more,
})

describe('isChosenOnAPage', () => {
  test('is a question, a record sheet, a board whose cards move or a picker offering it', () => {
    const sheet = { type: 'sheet', recordFields: [{ name: 'title' }, { name: 'stage' }] }
    expect([on(sheet), on({ ...sheet, canEdit: false })]).toEqual([true, false])
    const board = { type: 'kanban', kanbanGroupBy: { field: 'stage' } }
    expect([on({ ...board, drag: { enabled: true } }), on(board)]).toEqual([true, false])
    expect([on(picker(['New', 'Signed'])), on(picker(['New']))]).toEqual([true, false])
  })

  test('is a list whose cells are filled in place, never one only read', () => {
    expect(on(list({}), true)).toBe(true)
    expect(on(list({}), false)).toBe(false)
    expect(on(list({}, { editable: true }), false)).toBe(true)
    expect(on(list({}, { editable: false }), true)).toBe(false)
    expect(on(list({ readOnly: true }), true)).toBe(false)
  })

  test('is not a button that sets one value', () => {
    const action = { type: 'crud', operation: 'update', table: 'deals', data: { stage: 'Won' } }
    expect(on({ children: [{ type: 'button', action }] })).toBe(false)
  })
})
