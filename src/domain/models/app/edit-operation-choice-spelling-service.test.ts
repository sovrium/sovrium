/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { followRespelled } from './edit-operation-choice-spelling-service'

const STAGE = { table: 'deals', field: 'stage' }
const NOW = new Map([
  ['New', 'new'],
  ['Won', 'won'],
])

/** An app of deals, and of parcels whose `stage` offers a "Won" of their own. */
const app = (parts: Readonly<Record<string, unknown>>) => ({
  tables: [
    { name: 'deals', fields: [{ name: 'stage', type: 'single-select', options: ['New', 'Won'] }] },
    { name: 'parcels', fields: [{ name: 'stage', type: 'single-select', options: ['Won'] }] },
  ],
  ...parts,
})

const followed = (parts: Readonly<Record<string, unknown>>) =>
  followRespelled(app(parts), STAGE, NOW)

const page = (...components: readonly unknown[]) => ({ pages: [{ name: 'home', components }] })

const list = (table: string, value: unknown) => ({
  type: 'table',
  dataSource: { table, filter: [{ field: 'stage', operator: 'eq', value }] },
})

const screen = (value: string, label: string, table = 'deals') =>
  page(
    {
      type: 'select',
      options: [
        { value, label },
        { value: 'Lost', label: 'Lost' },
      ],
      publishes: { bindTo: 'by-stage', field: 'stage', operator: 'eq' },
    },
    { type: 'table', dataSource: { table, bindTo: 'by-stage' } }
  )

const closing = (won: string, field = '{{trigger.data.record.stage}}') => ({
  ...page({
    type: 'button',
    action: { type: 'crud', operation: 'update', table: 'deals', data: { stage: won } },
    visibility: { roles: ['admin'] },
  }),
  automations: [
    {
      name: 'thanks',
      trigger: {
        type: 'record',
        table: 'deals',
        condition: {
          conditions: [{ field, operator: 'equals', value: won }],
        },
      },
      actions: [
        {
          name: 'mark',
          type: 'record',
          operator: 'update',
          props: { table: 'deals', data: { stage: won, title: 'Won' } },
        },
      ],
    },
  ],
})

const board = (won: string) =>
  page({
    type: 'kanban',
    dataSource: { table: 'deals' },
    kanbanGroupBy: { field: 'stage', collapsed: [won], columnWidths: { [won]: '6rem' } },
    drag: {
      enabled: true,
      onDrop: [{ when: { value: won }, action: { action: 'openSheet' } }],
    },
  })

const withFormula = (formula: string) => ({
  tables: [{ name: 'deals', fields: [{ name: 'stage' }, { name: 'chance', formula }] }],
})

describe('followRespelled', () => {
  test('follows the condition of a list, of its own kind only', () => {
    expect(followed(page(list('deals', 'Won'), list('parcels', 'Won')))).toEqual(
      app(page(list('deals', 'won'), list('parcels', 'Won')))
    )
    expect(followed(page(list('deals', ['New', 'Lost'])))).toEqual(
      app(page(list('deals', ['new', 'Lost'])))
    )
  })

  test('follows a menu that narrows a list, its label kept when it is worded otherwise', () => {
    expect(followed(screen('Won', 'Won'))).toEqual(app(screen('won', 'won')))
    expect(followed(screen('Won', '$t:stage.won'))).toEqual(app(screen('won', '$t:stage.won')))
    // A menu whose list is a part the pages share.
    const [select, table] = screen('Won', 'Won').pages[0]?.components ?? []
    const apart = followed({ ...page(select), components: [table] })
    expect(JSON.stringify(apart)).toContain('"value":"won"')
    expect(followed(screen('Won', 'Won', 'parcels'))).toEqual(app(screen('Won', 'Won', 'parcels')))
  })

  test('follows what a button and an automation write, and the condition that starts one', () => {
    expect(followed(closing('Won'))).toEqual(app(closing('won')))
    expect(followed(closing('Won', 'stage'))).toEqual(app(closing('won', 'stage')))
  })

  test('follows a board, and what happens when a card is dropped in a column', () => {
    expect(followed(board('Won'))).toEqual(app(board('won')))
  })

  test('follows the comparisons of a formula, and no other text in it', () => {
    expect(
      followRespelled(
        withFormula("IF(stage = 'Won', 'Won', IF(stage IN ('New', 'Lost'), 10, 0))"),
        STAGE,
        NOW
      )
    ).toEqual(withFormula("IF(stage = 'won', 'Won', IF(stage IN ('new', 'Lost'), 10, 0))"))
  })
})
