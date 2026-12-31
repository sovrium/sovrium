/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  changedFieldsOf,
  isActivityLogSilenced,
  isEmptyChange,
  unloggedColumnsOf,
  withActivityLogSilenced,
} from './activity-change-service'

describe('unloggedColumnsOf', () => {
  test('the record key and the default stamps are never logged', () => {
    const unlogged = unloggedColumnsOf(undefined)
    for (const name of ['id', 'created_at', 'updated_at', 'deleted_at', 'created_by']) {
      expect(unlogged.has(name)).toBe(true)
    }
    expect(unlogged.has('title')).toBe(false)
  })

  test('a field of a stamped type is never logged, whatever its name', () => {
    const unlogged = unloggedColumnsOf([
      { name: 'filed_on', type: 'created-at' },
      { name: 'last_editor', type: 'updated-by' },
      { name: 'due_on', type: 'date' },
    ])
    expect(unlogged.has('filed_on')).toBe(true)
    expect(unlogged.has('last_editor')).toBe(true)
    expect(unlogged.has('due_on')).toBe(false)
  })
})

describe('changedFieldsOf', () => {
  const before = {
    id: 3,
    company: 'Quayside Freight',
    tier: 'silver',
    city: 'Lyon',
    updated_at: new Date('2026-03-02T09:00:00.000Z'),
  }

  test('each side holds only the fields whose value changed', () => {
    const after = { ...before, tier: 'gold', updated_at: new Date('2026-03-03T09:00:00.000Z') }
    expect(changedFieldsOf(before, after)).toEqual({
      before: { tier: 'silver' },
      after: { tier: 'gold' },
    })
  })

  test('a write that changed only a stamp holds no field', () => {
    const after = { ...before, updated_at: new Date('2026-03-03T09:00:00.000Z') }
    expect(isEmptyChange(changedFieldsOf(before, after))).toBe(true)
  })

  test('a decimal read back as text equals its number, a date its instant', () => {
    const stored = { amount: '25000', signed_on: new Date('2026-03-02T00:00:00.000Z') }
    const read = { amount: 25_000, signed_on: '2026-03-02T00:00:00.000Z' }
    expect(isEmptyChange(changedFieldsOf(stored, read))).toBe(true)
  })

  test('a field one side lacks reads as null', () => {
    expect(changedFieldsOf({ notes: null }, {})).toEqual({ before: {}, after: {} })
    expect(changedFieldsOf({}, { notes: 'Tuesdays' })).toEqual({
      before: { notes: null },
      after: { notes: 'Tuesdays' },
    })
  })

  test('the columns named unlogged are left out', () => {
    const unlogged = unloggedColumnsOf([{ name: 'filed_on', type: 'created-at' }])
    expect(
      changedFieldsOf(
        { filed_on: '2026-01-01', tier: 'a' },
        { filed_on: '2026-02-01', tier: 'b' },
        unlogged
      )
    ).toEqual({ before: { tier: 'a' }, after: { tier: 'b' } })
  })

  test('structured values are compared whole', () => {
    expect(changedFieldsOf({ tags: ['a', 'b'] }, { tags: ['a', 'b'] })).toEqual({
      before: {},
      after: {},
    })
    expect(changedFieldsOf({ tags: ['a'] }, { tags: ['a', 'b'] }).after).toEqual({
      tags: ['a', 'b'],
    })
  })
})

describe('withActivityLogSilenced', () => {
  const app = { name: 'ingest', tables: [{ name: 'readings' }, { name: 'sensors' }] }

  test('marks every table, leaving the app itself as it was', () => {
    const silenced = withActivityLogSilenced(app)
    expect(silenced.tables.every(isActivityLogSilenced)).toBe(true)
    expect(app.tables.some(isActivityLogSilenced)).toBe(false)
  })

  test('the mark survives a spread and never a serialised copy', () => {
    const [table] = withActivityLogSilenced(app).tables
    expect(isActivityLogSilenced({ ...table })).toBe(true)
    expect(isActivityLogSilenced(JSON.parse(JSON.stringify(table)) as object)).toBe(false)
  })
})
