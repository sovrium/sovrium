/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  drawsThroughViewRoute,
  isRecordEditForm,
  readsRowsThroughIsland,
  readsThroughDeclaredView,
  unreadableShapeOf,
} from './bound-component-service'

const bound = (type: string, dataSource: object = { table: 'orders' }) => ({ type, dataSource })
const crud = (operation: string) => ({ action: { type: 'crud', operation, table: 'orders' } })
const orders = { name: 'orders' }

describe('isRecordEditForm', () => {
  test('a form on one record, or whose action updates, edits', () => {
    expect(isRecordEditForm(bound('form', { table: 'orders', mode: 'single' }))).toBe(true)
    expect(isRecordEditForm({ type: 'form', ...crud('update') })).toBe(true)
  })

  test('a form that adds, or starts an automation, does not', () => {
    expect(isRecordEditForm({ type: 'form', ...crud('create') })).toBe(false)
    expect(isRecordEditForm({ type: 'form', action: { type: 'automation', name: 'x' } })).toBe(
      false
    )
    expect(isRecordEditForm(bound('table', { table: 'orders', mode: 'single' }))).toBe(false)
  })
})

describe('unreadableShapeOf', () => {
  test('a grid keeps its frame, a section its own fields, any other bound type leaves', () => {
    expect(unreadableShapeOf(bound('table'))).toBe('frame')
    expect(
      ['container', 'select', 'record-field'].map((type) => unreadableShapeOf(bound(type)))
    ).toEqual(['childless', 'childless', 'childless'])
    expect(
      ['kanban', 'kpi', 'sheet', 'list', 'map'].map((type) => unreadableShapeOf(bound(type)))
    ).toEqual(['withheld', 'withheld', 'withheld', 'withheld', 'withheld'])
    expect(unreadableShapeOf({ type: 'form', ...crud('create') })).toBe('childless')
  })
})

const viewed = (type: string) => bound(type, { table: 'orders', view: 'late' })

describe('a binding through a view', () => {
  test('an island, a grid or a map reads its rows from the view', () => {
    expect(readsRowsThroughIsland(viewed('kanban'))).toBe(true)
    expect(
      ['table', 'kanban', 'map'].map((type) => readsThroughDeclaredView(viewed(type), orders))
    ).toEqual([true, true, true])
    expect(readsThroughDeclaredView(viewed('list'), orders)).toBe(false)
    expect(drawsThroughViewRoute(viewed('list'), orders)).toBe(true)
  })

  test('a sheet, an undeclared table and a binding naming no view read no view', () => {
    expect(drawsThroughViewRoute(viewed('sheet'), orders)).toBe(false)
    expect(drawsThroughViewRoute(viewed('list'), undefined)).toBe(false)
    expect(drawsThroughViewRoute(bound('list'), orders)).toBe(false)
  })
})
