/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formatDuplicateRefusal,
  formatSharedDefaultRefusal,
  sharedDefaultOf,
  uniquePlanLines,
} from './unique-constraint-drift'
import type { Table } from '@/domain/models/app/tables'

describe('sharedDefaultOf', () => {
  test.each([
    [{ default: 'pending' }, 'pending'],
    [{ default: 0 }, '0'],
    [{ default: false }, 'false'],
    [{ default: '' }, undefined],
    [{ default: '$currentUser' }, undefined],
    [{}, undefined],
  ])('reads %p as %p', (extra, expected) => {
    const field = { id: 3, name: 'code', type: 'single-line-text', unique: true, ...extra }
    expect(sharedDefaultOf(field as Table['fields'][number])).toBe(expected)
  })
})

describe('formatDuplicateRefusal', () => {
  const message = formatDuplicateRefusal({
    tableName: 'members',
    column: 'email',
    rowCount: 2,
    values: [{ value: 'ana@acme.test', rows: 2 }],
    valueCount: 1,
  })

  test('names the table, the field, the row count and the duplicated value', () => {
    expect(message).toContain(
      '`members.email` cannot take a unique constraint: 2 rows hold the same value'
    )
    expect(message).toContain('"ana@acme.test": 2 rows')
  })

  test('says nothing was changed', () => {
    expect(message).toContain('Nothing has been changed.')
  })

  test('summarises the values it does not list', () => {
    const many = formatDuplicateRefusal({
      tableName: 'members',
      column: 'email',
      rowCount: 9,
      values: [
        { value: 'a', rows: 3 },
        { value: 'b', rows: 2 },
        { value: 'c', rows: 2 },
      ],
      valueCount: 4,
    })
    expect(many).toContain('9 rows hold 4 duplicated values')
    expect(many).toContain('… and 1 more value(s)')
  })
})

describe('formatSharedDefaultRefusal', () => {
  test('names the table, the field, the default and the row count', () => {
    const message = formatSharedDefaultRefusal({
      tableName: 'apps',
      column: 'sso_client_id',
      rowCount: 2,
      value: 'pending',
    })
    expect(message).toContain('`apps.sso_client_id` cannot be added with a unique constraint')
    expect(message).toContain('"pending" would be given to all 2 existing rows')
    expect(message).toContain('Nothing has been changed.')
  })
})

describe('uniquePlanLines', () => {
  test('names the live-rows index the index sync creates, on both engines', () => {
    expect(uniquePlanLines({ physicalTableName: 'members', columns: ['email'] })).toEqual([
      'CREATE UNIQUE INDEX members_email_key ON members (email) WHERE deleted_at IS NULL',
    ])
  })
})

describe('formatDuplicateRefusal value cap', () => {
  test('cuts a long duplicated value', () => {
    const message = formatDuplicateRefusal({
      tableName: 'notes',
      column: 'body',
      rowCount: 2,
      values: [{ value: 'x'.repeat(500), rows: 2 }],
      valueCount: 1,
    })
    expect(message).toContain(`"${'x'.repeat(80)}…"`)
    expect(message).not.toContain('x'.repeat(81))
  })
})
