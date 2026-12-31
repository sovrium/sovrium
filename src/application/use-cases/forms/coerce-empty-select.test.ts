/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { coerceEmptySelectToNull } from './coerce-empty-select'
import type { App } from '@/domain/models/app'

const app = {
  name: 'test',
  tables: [
    {
      name: 'signups',
      fields: [
        { name: 'email', type: 'email' },
        { name: 'work_email', type: 'email', unique: true },
        { name: 'notes', type: 'long-text' },
        { name: 'role', type: 'single-select', options: ['founder', 'engineering'] },
        { name: 'tags', type: 'multi-select', options: ['a', 'b'] },
        { name: 'phase', type: 'status', options: [{ value: 'New' }] },
        { name: 'team_size', type: 'number' },
        { name: 'budget', type: 'currency', currency: 'EUR' },
        { name: 'start_date', type: 'date' },
        { name: 'owner', type: 'user' },
        { name: 'account', type: 'relationship', relatedTable: 'accounts' },
        { name: 'sku', type: 'barcode', format: 'EAN-13' },
        { name: 'tag_code', type: 'barcode' },
      ],
    },
    { name: 'plain', fields: [{ name: 'title', type: 'single-line-text' }] },
  ],
} as unknown as App

describe('coerceEmptySelectToNull', () => {
  test('maps an empty single-select to null', () => {
    expect(coerceEmptySelectToNull({ role: '' }, app, 'signups')).toEqual({ role: null })
  })

  test('maps an empty multi-select to null, so the array coercion never builds [""]', () => {
    // The whole point of running before `coerceScalarsForArrayColumns`: that
    // helper wraps a bare scalar into a single-element array, so an
    // un-coerced '' would reach the database as [''] and hit the same CHECK
    // constraint the single-select case does.
    expect(coerceEmptySelectToNull({ tags: '' }, app, 'signups')).toEqual({ tags: null })
  })

  test('maps an empty status, number, currency, date, user or relationship answer to null', () => {
    expect(
      coerceEmptySelectToNull(
        { phase: '', team_size: '', budget: '', start_date: '', owner: '', account: '' },
        app,
        'signups'
      )
    ).toEqual({
      phase: null,
      team_size: null,
      budget: null,
      start_date: null,
      owner: null,
      account: null,
    })
  })

  test('leaves a real answer untouched', () => {
    expect(coerceEmptySelectToNull({ role: 'founder' }, app, 'signups')).toEqual({
      role: 'founder',
    })
  })

  test('leaves an already-absent value untouched rather than normalising it', () => {
    expect(coerceEmptySelectToNull({ role: null }, app, 'signups')).toEqual({ role: null })
    expect(coerceEmptySelectToNull({ role: undefined }, app, 'signups')).toEqual({
      role: undefined,
    })
  })

  test('leaves an array value untouched', () => {
    expect(coerceEmptySelectToNull({ tags: ['a'] }, app, 'signups')).toEqual({ tags: ['a'] })
    expect(coerceEmptySelectToNull({ tags: [] }, app, 'signups')).toEqual({ tags: [] })
  })

  test('does NOT touch free-text columns — an empty text input still stores an empty string', () => {
    // The scope line of this helper. Free-text columns carry no option
    // constraint, so there is nothing to violate; blanket-coercing them
    // would change what shipped behaviour stores.
    expect(coerceEmptySelectToNull({ notes: '' }, app, 'signups')).toEqual({ notes: '' })
  })

  test('maps an empty email to null — an empty address is no answer', () => {
    expect(coerceEmptySelectToNull({ email: '' }, app, 'signups')).toEqual({ email: null })
  })

  test('maps an empty answer to null on a unique free-text column, so two blanks never collide', () => {
    expect(coerceEmptySelectToNull({ work_email: '' }, app, 'signups')).toEqual({
      work_email: null,
    })
  })

  test('maps an empty barcode to null only when a format constrains it', () => {
    expect(coerceEmptySelectToNull({ sku: '', tag_code: '' }, app, 'signups')).toEqual({
      sku: null,
      tag_code: '',
    })
  })

  test('on SQLite, a coerced empty number or date is stored as NULL rather than as ""', () => {
    // SQLite has no column types to refuse `''` with, so without the coercion
    // the empty string is what lands in the row. PostgreSQL refuses it outright
    // (`invalid input syntax`); the helper is the same for both, and runs
    // before either driver sees the value.
    const db = new Database(':memory:')
    db.run('CREATE TABLE signups (team_size INTEGER, start_date TEXT)')
    const insert = (fields: Readonly<Record<string, unknown>>): void => {
      db.query('INSERT INTO signups (team_size, start_date) VALUES (?, ?)').run(
        fields['team_size'] as string | null,
        fields['start_date'] as string | null
      )
    }
    insert({ team_size: '', start_date: '' })
    insert(coerceEmptySelectToNull({ team_size: '', start_date: '' }, app, 'signups'))
    expect(db.query('SELECT team_size, start_date FROM signups').all()).toEqual([
      { team_size: '', start_date: '' },
      { team_size: null, start_date: null },
    ])
  })

  test('is a no-op for a table with only free-text columns', () => {
    expect(coerceEmptySelectToNull({ title: '' }, app, 'plain')).toEqual({ title: '' })
  })

  test('is a no-op for an unknown table', () => {
    expect(coerceEmptySelectToNull({ role: '' }, app, 'nope')).toEqual({ role: '' })
  })

  test('returns a copy rather than mutating the caller’s object', () => {
    const input = { role: '' }
    const output = coerceEmptySelectToNull(input, app, 'signups')
    expect(input).toEqual({ role: '' })
    expect(output).not.toBe(input)
  })
})
