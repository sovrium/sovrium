/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { enteredView, matchesViewFilter, viewEntryRefusal } from './record-view-entry-service'

const APPROVED = { field: 'status', operator: 'equals', value: 'approved' }

describe('matchesViewFilter', () => {
  test('judges a condition, and and / or groups, on the stored row', () => {
    expect(matchesViewFilter(APPROVED, { status: 'approved' })).toBe(true)
    expect(matchesViewFilter(APPROVED, { status: 'draft' })).toBe(false)
    const large = { and: [APPROVED, { field: 'amount', operator: 'greaterThan', value: 1000 }] }
    expect(matchesViewFilter(large, { status: 'approved', amount: 1250 })).toBe(true)
    expect(matchesViewFilter(large, { status: 'approved', amount: 900 })).toBe(false)
    const either = { or: [APPROVED, { field: 'status', operator: 'equals', value: 'shipped' }] }
    expect(matchesViewFilter(either, { status: 'shipped' })).toBe(true)
  })

  test('reads booleans and ranges as the view does, and no filter keeps every record', () => {
    expect(matchesViewFilter({ field: 'paid', operator: 'isTrue' }, { paid: true })).toBe(true)
    expect(matchesViewFilter({ field: 'paid', operator: 'isFalse' }, { paid: null })).toBe(false)
    const range = { field: 'amount', operator: 'between', value: [10, 20] }
    expect(matchesViewFilter(range, { amount: 20 })).toBe(true)
    expect(matchesViewFilter(range, { amount: 21 })).toBe(false)
    expect(matchesViewFilter(undefined, {})).toBe(true)
  })

  test('ignores case where the view does, and keeps no row without a value in a comparison', () => {
    const rush = { field: 'reference', operator: 'contains', value: 'rush' }
    expect(matchesViewFilter(rush, { reference: 'CMD-701 RUSH' })).toBe(true)
    expect(matchesViewFilter(rush, { reference: null })).toBe(false)
    const notRush = { field: 'reference', operator: 'notContains', value: 'rush' }
    expect(matchesViewFilter(notRush, { reference: null })).toBe(true)
    const notDraft = { field: 'status', operator: 'notEquals', value: 'draft' }
    expect(matchesViewFilter(notDraft, { status: null })).toBe(false)
    const empty = { field: 'tags', operator: 'isEmpty' }
    expect(matchesViewFilter(empty, { tags: '[]' })).toBe(true)
  })

  test('reads a date field against an instant as its day, and a checkbox literal as yes or no', () => {
    const fields = [
      { name: 'due', type: 'date' },
      { name: 'paid', type: 'checkbox' },
    ]
    const due = { field: 'due', operator: 'equals', value: '2026-11-11T10:00:00Z' }
    expect(matchesViewFilter(due, { due: '2026-11-11' }, fields)).toBe(true)
    expect(matchesViewFilter(due, { due: '2026-11-11' })).toBe(false)
    const paid = { field: 'paid', operator: 'equals', value: 1 }
    expect(matchesViewFilter(paid, { paid: true }, fields)).toBe(true)
  })

  test('folds accented letters only where the dialect folds them', () => {
    const school = { field: 'name', operator: 'contains', value: 'école' }
    expect(matchesViewFilter(school, { name: 'École Exemple' }, undefined, 'sqlite')).toBe(false)
    expect(matchesViewFilter(school, { name: 'École Exemple' }, undefined, 'postgres')).toBe(true)
    expect(matchesViewFilter(school, { name: 'ÉCOLE' }, undefined, 'sqlite')).toBe(false)
    const percent = { field: 'name', operator: 'contains', value: '50%' }
    expect(matchesViewFilter(percent, { name: 'Remise 50 euros' })).toBe(false)
  })

  test('orders a text field as text', () => {
    const fields = [{ name: 'code', type: 'single-line-text' }]
    const after10 = { field: 'code', operator: 'greaterThan', value: '10' }
    expect(matchesViewFilter(after10, { code: '9' }, fields)).toBe(true)
    expect(matchesViewFilter(after10, { code: null }, fields)).toBe(false)
    const range = { field: 'code', operator: 'between', value: ['B-1', 'B-3'] }
    expect(matchesViewFilter(range, { code: 'B-200' }, fields)).toBe(true)
    expect(matchesViewFilter(range, { code: 'C-1' }, fields)).toBe(false)
  })

  test('fails closed on an operator outside the vocabulary, and reads own fields only', () => {
    expect(matchesViewFilter({ field: 'status', operator: 'like', value: 'a' }, {})).toBe(false)
    expect(
      matchesViewFilter({ field: 'constructor', operator: 'isNotNull' }, { status: 'x' })
    ).toBe(false)
  })
})

const judge = (event: 'create' | 'update' | 'delete' | 'restore', before?: object) =>
  enteredView({
    filters: APPROVED,
    event,
    after: { status: 'approved' },
    before: before as never,
  })

describe('enteredView', () => {
  test('an update that brings the record in enters; one keeping it inside does not', () => {
    expect(judge('update', { status: 'draft' })).toBe(true)
    expect(judge('update', { status: 'approved' })).toBe(false)
  })

  test('a created or restored record that matches enters; a delete never does', () => {
    expect(judge('create')).toBe(true)
    expect(judge('restore')).toBe(true)
    expect(judge('delete')).toBe(false)
  })

  test('an update whose row before is unknown starts nothing', () => {
    expect(judge('update')).toBe(false)
  })

  test('a record that does not match after the write does not enter', () => {
    expect(
      enteredView({ filters: APPROVED, event: 'update', after: { status: 'shipped' }, before: {} })
    ).toBe(false)
  })
})

const refusal = (view: Parameters<typeof viewEntryRefusal>[0]['view']) =>
  viewEntryRefusal({ automation: 'announce', table: 'orders', viewId: 'approved', view })

describe('viewEntryRefusal', () => {
  test('refuses a view the table does not declare, naming it', () => {
    expect(refusal(undefined)).toContain("view 'approved' is not a view of table 'orders'")
  })

  test('refuses a filter on $currentUser and a view built from SQL', () => {
    const reader = { field: 'owner', operator: 'equals', value: '$currentUser.email' }
    expect(refusal({ id: 'approved', filters: reader })).toContain('$currentUser')
    expect(refusal({ id: 'approved', filters: { or: [APPROVED, reader] } })).toContain(
      '$currentUser'
    )
    expect(refusal({ id: 'approved', query: 'SELECT 1' })).toContain('SQL')
  })

  test('refuses $currentUser in any letter case or spacing, and inside a list', () => {
    const misspelled = { field: 'owner', operator: 'equals', value: ' $CurrentUser.email' }
    expect(refusal({ id: 'approved', filters: misspelled })).toContain('$currentUser')
    const listed = { field: 'owner', operator: 'in', value: ['a', '$currentuser.id'] }
    expect(refusal({ id: 'approved', filters: listed })).toContain('$currentUser')
  })

  test('refuses a filter on a lookup, rollup or count field, naming it', () => {
    const fields = [
      { name: 'status', type: 'single-select' },
      { name: 'line_count', type: 'count' },
      { name: 'total', type: 'rollup' },
      { name: 'client_name', type: 'lookup' },
    ]
    const counted = { field: 'line_count', operator: 'greaterThan', value: 0 }
    const watch = (filters: unknown) =>
      viewEntryRefusal({
        automation: 'announce',
        table: 'orders',
        viewId: 'approved',
        view: { id: 'approved', filters },
        fields,
      })
    expect(watch(counted)).toContain("'line_count'")
    expect(watch({ and: [APPROVED, { or: [{ field: 'total', operator: 'isEmpty' }] }] })).toContain(
      "'total'"
    )
    expect(watch({ field: 'client_name', operator: 'contains', value: 'a' })).toContain(
      "'client_name'"
    )
    expect(watch(APPROVED)).toBeUndefined()
  })

  test('accepts a view with filters, or none', () => {
    expect(refusal({ id: 'approved', filters: APPROVED })).toBeUndefined()
    expect(refusal({ id: 'approved' })).toBeUndefined()
  })
})
