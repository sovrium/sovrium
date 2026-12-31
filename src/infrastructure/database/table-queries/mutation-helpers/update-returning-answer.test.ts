/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sqliteUpdateRowAnswer } from './update-returning-answer'
import type { App } from '@/domain/models/app'

const TICKET_FIELDS = [
  { id: 1, name: 'title', type: 'single-line-text' },
  { id: 2, name: 'status', type: 'single-line-text' },
]

const appWith = (fields: readonly Record<string, unknown>[], extra: Record<string, unknown> = {}) =>
  ({
    name: 'repair-desk',
    tables: [
      { id: 1, name: 'tickets', fields, ...extra },
      { id: 2, name: 'engineers', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
    ],
  }) as unknown as App

const STATUS_WRITE = { status: 'triaged' }

describe('sqliteUpdateRowAnswer', () => {
  test('a table no trigger computes answers from RETURNING and stamps its update time', () => {
    expect(sqliteUpdateRowAnswer(appWith(TICKET_FIELDS), 'tickets', STATUS_WRITE)).toEqual({
      kind: 'returning',
      stamps: ['updated_at'],
    })
  })

  test('the stamps are every updated-at field, and the intrinsic column unless a field takes its name', () => {
    const touched = [...TICKET_FIELDS, { id: 3, name: 'touched_at', type: 'updated-at' }]
    expect(sqliteUpdateRowAnswer(appWith(touched), 'tickets', STATUS_WRITE)).toEqual({
      kind: 'returning',
      stamps: ['touched_at', 'updated_at'],
    })
    const named = [...TICKET_FIELDS, { id: 3, name: 'updated_at', type: 'updated-at' }]
    expect(sqliteUpdateRowAnswer(appWith(named), 'tickets', STATUS_WRITE)).toEqual({
      kind: 'returning',
      stamps: ['updated_at'],
    })
  })

  test('authorship written by the statement itself keeps the RETURNING answer', () => {
    const authored = [...TICKET_FIELDS, { id: 3, name: 'edited_by', type: 'updated-by' }]
    const answer = sqliteUpdateRowAnswer(appWith(authored), 'tickets', {
      ...STATUS_WRITE,
      edited_by: 'u-noor',
    })
    expect(answer.kind).toBe('returning')
  })

  test('without the app, or for a table it does not hold, the row is read again', () => {
    expect(sqliteUpdateRowAnswer(undefined, 'tickets', STATUS_WRITE)).toEqual({
      kind: 'read-again',
    })
    expect(sqliteUpdateRowAnswer(appWith(TICKET_FIELDS), 'invoices', STATUS_WRITE)).toEqual({
      kind: 'read-again',
    })
  })

  test('a stored formula keeps the read: its AFTER trigger computes the column', () => {
    const fields = [
      ...TICKET_FIELDS,
      { id: 3, name: 'label', type: 'formula', formula: "title || ' ' || status" },
    ]
    expect(sqliteUpdateRowAnswer(appWith(fields), 'tickets', STATUS_WRITE).kind).toBe('read-again')
  })

  test('an autonumber keeps the read', () => {
    const fields = [...TICKET_FIELDS, { id: 3, name: 'ticket_number', type: 'autonumber' }]
    expect(sqliteUpdateRowAnswer(appWith(fields), 'tickets', STATUS_WRITE).kind).toBe('read-again')
  })

  test.each(['lookup', 'rollup', 'count'] as const)(
    'a view-backed table (a %s field) keeps the read: its row comes from the view',
    (type) => {
      const fields = [
        ...TICKET_FIELDS,
        { id: 3, name: 'engineer', type: 'relationship', relatedTable: 'engineers' },
        {
          id: 4,
          name: 'derived',
          type,
          relationshipField: 'engineer',
          relatedField: 'name',
          aggregation: 'count',
        },
      ]
      expect(sqliteUpdateRowAnswer(appWith(fields), 'tickets', STATUS_WRITE).kind).toBe(
        'read-again'
      )
    }
  )

  test('a write of the cell colours keeps the read: the stamp trigger may then not fire', () => {
    const app = appWith(TICKET_FIELDS, { cellColors: true })
    expect(sqliteUpdateRowAnswer(app, 'tickets', { _cell_colors: '{"status":"red"}' }).kind).toBe(
      'read-again'
    )
    expect(sqliteUpdateRowAnswer(app, 'tickets', STATUS_WRITE).kind).toBe('returning')
  })

  test('a write that names a stamp column itself keeps the read', () => {
    const answer = sqliteUpdateRowAnswer(appWith(TICKET_FIELDS), 'tickets', {
      ...STATUS_WRITE,
      updated_at: '2026-12-08T10:00:00.000Z',
    })
    expect(answer.kind).toBe('read-again')
  })
})
