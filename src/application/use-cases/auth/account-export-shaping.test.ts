/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { shapeAuthoredRecord } from './account-export-shaping'

describe('shapeAuthoredRecord', () => {
  test('lifts the system columns out and never exports the hand-colour column as a field', () => {
    const shaped = shapeAuthoredRecord('budgets', {
      id: 7,
      line: 'Rent',
      _cell_colors: '{"line":"#fde68a"}',
      created_at: '2026-01-02T03:04:05.000Z',
      updated_at: '2026-01-03T03:04:05.000Z',
    })
    expect(shaped).toEqual({
      tableSlug: 'budgets',
      recordId: '7',
      fields: { line: 'Rent' },
      createdAt: '2026-01-02T03:04:05.000Z',
      updatedAt: '2026-01-03T03:04:05.000Z',
    })
  })

  test('names a record keyed by several fields by its key values; a key she may not read is null in her own export only', () => {
    const stored = {
      desk_code: 'VAULT-7',
      member: 'user-nadia',
      seat: 4,
      created_at: '2026-01-02T03:04:05.000Z',
    }
    const keys = ['desk_code', 'member', 'seat']
    const { desk_code: _withheld, ...hers } = stored
    const own = shapeAuthoredRecord('desk_bookings', hers, keys, stored)
    expect(own.recordId).toBe(JSON.stringify([null, 'user-nadia', '4']))
    expect(JSON.stringify(own)).not.toContain('VAULT-7')
    expect(own.fields).toEqual({ member: 'user-nadia', seat: 4 })
    const byAdmin = shapeAuthoredRecord('desk_bookings', stored, keys, stored)
    expect(byAdmin.recordId).toBe(JSON.stringify(['VAULT-7', 'user-nadia', '4']))
    expect(byAdmin.fields).toMatchObject({ desk_code: 'VAULT-7' })
    expect(shapeAuthoredRecord('budgets', { id: 7, created_at: stored.created_at }).recordId).toBe(
      '7'
    )
  })
})
