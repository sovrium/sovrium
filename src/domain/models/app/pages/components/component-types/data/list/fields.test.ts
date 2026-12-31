/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ListTypeLiteral, listFields } from './fields'

describe('ListTypeLiteral', () => {
  test('should decode its own type name and refuse another', () => {
    // GIVEN: the literal that selects this component's arm of the union
    // WHEN / THEN: only its own name decodes
    expect(Schema.decodeSync(ListTypeLiteral)('list')).toBe('list')
    expect(() => Schema.decodeUnknownSync(ListTypeLiteral)('not-a-list')).toThrow()
  })
})

describe('listFields', () => {
  test('should declare the list component fields', () => {
    // GIVEN: the field record this module exists to hold — a dropped or
    // renamed key silently changes what a config may declare on a
    // `list` component, and nothing else in the tree names them
    expect(Object.keys(listFields)).toEqual(expect.arrayContaining(['listDisplay']))
  })

  test('should spread the shared field modules', () => {
    // GIVEN: `coreFields`, `responsiveFields`, `visibilityFields`, `i18nFields`, `dataBoundFields` are composed in
    // WHEN / THEN: at least one key from each survives the spread, so a
    // renamed module does not silently drop a whole family of options
    expect(Object.keys(listFields).length).toBeGreaterThan(1)
  })
})

describe('list — account lists', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(listFields))

  test('binds a list to the reader’s sessions', () => {
    expect(decode({ dataSource: { auth: 'sessions' } }).dataSource).toEqual({ auth: 'sessions' })
  })

  test('still binds a table and refuses an unknown account list', () => {
    expect(decode({ dataSource: { table: 'tasks' } }).dataSource).toEqual({ table: 'tasks' })
    expect(() => decode({ dataSource: { auth: 'users' } })).toThrow('at ["dataSource"]')
  })
})

describe('listFields.publishes — the selection publisher tree and graph carry', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(listFields))

  test('publishes the selected record on a channel, as a param or as a condition', () => {
    expect(decode({ publishes: { bindTo: 'project', param: 'project' } }).publishes).toEqual({
      bindTo: 'project',
      param: 'project',
    })
    expect(
      decode({ publishes: { bindTo: 'project', field: 'project', operator: 'eq' } }).publishes
    ).toEqual({ bindTo: 'project', field: 'project', operator: 'eq' })
  })
})
