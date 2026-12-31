/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { baserowCell, baserowField, usersOf } from './baserow-field-service'
import type { CanonicalField } from '../canonical-base'

const NONE = { assetOf: () => undefined }

const field = (raw: Record<string, unknown>): CanonicalField => {
  const read = baserowField({ id: 1, name: 'F', ...raw })
  if (read === undefined) throw new Error('no field')
  return read
}

describe('baserowField', () => {
  test('keeps the type options verbatim and adds the keys the mapper reads', () => {
    expect(field({ type: 'link_row', link_row_table_id: 7, order: 3 })).toEqual({
      sourceId: '1',
      name: 'F',
      sourceType: 'link_row',
      options: { link_row_table_id: 7, linkedTableId: '7' },
    })
    expect(field({ type: 'rollup', rollup_function: 'sum' }).options?.['result']).toEqual({
      type: 'number',
    })
    expect(field({ type: 'lookup', array_formula_type: 'text' }).options?.['result']).toEqual({
      type: 'text',
    })
  })

  test("names a lookup or rollup link, and the field linking back, in the mapper's keys", () => {
    expect(
      field({ type: 'lookup', through_field_id: 3, target_field_id: 4 }).options
    ).toMatchObject({ recordLinkFieldId: '3', fieldIdInLinkedTable: '4' })
    expect(
      field({ type: 'link_row', link_row_table_id: 7, link_row_related_field_id: 8 }).options
    ).toMatchObject({ linkedTableId: '7', inverseLinkFieldId: '8' })
  })

  test('refuses a field with no id or no type', () => {
    expect(baserowField({ name: 'x', type: 'text' })).toBeUndefined()
    expect(baserowField({ id: 2, name: 'x' })).toBeUndefined()
  })
})

describe('baserowCell', () => {
  test('reads numbers Baserow serves as text, and no value for NaN', () => {
    expect(baserowCell(field({ type: 'number' }), '42', NONE)).toBe(42)
    expect(baserowCell(field({ type: 'number' }), 'NaN', NONE)).toBeUndefined()
  })

  test('reads select options by id (the export) and by object (the API)', () => {
    const select = field({
      type: 'single_select',
      select_options: [{ id: 9, value: 'Retail' }],
    })
    expect(baserowCell(select, 9, NONE)).toBe('Retail')
    expect(baserowCell(select, { id: 9, value: 'Retail', color: 'green' }, NONE)).toBe('Retail')
  })

  test('reads a collaborator by email, and nothing for a name without one', () => {
    const people = field({ type: 'multiple_collaborators' })
    expect(baserowCell(people, ['ada@example.com'], NONE)).toEqual([
      { kind: 'user', email: 'ada@example.com' },
    ])
    expect(baserowCell(people, [{ id: 1, name: 'Ada' }], NONE)).toBeUndefined()
  })

  test('never reads a password value', () => {
    expect(baserowCell(field({ type: 'password' }), 'hunter2', NONE)).toBeUndefined()
  })

  test('keeps a computed value as its result type', () => {
    const formula = field({ type: 'formula', formula_type: 'number' })
    expect(baserowCell(formula, '3.5', NONE)).toBe(3.5)
    const lookup = field({ type: 'lookup', array_formula_type: 'text' })
    expect(
      baserowCell(
        lookup,
        [
          { id: 1, value: 'a' },
          { id: 2, value: 'b' },
        ],
        NONE
      )
    ).toBe('a, b')
  })

  test('keeps an unlisted type as text', () => {
    expect(baserowCell(field({ type: 'ai' }), { value: 'summary' }, NONE)).toBe('summary')
  })
})

const user = (email: string) => ({ kind: 'user' as const, email })

describe('usersOf', () => {
  test('lists each collaborator once, sorted', () => {
    expect(
      usersOf([
        { sourceId: '1', values: { a: [user('b@x-io.example'), user('a@x-io.example')] } },
        { sourceId: '2', values: { a: user('a@x-io.example') } },
      ])
    ).toEqual([{ email: 'a@x-io.example' }, { email: 'b@x-io.example' }])
  })
})

describe('baserowCell, collaborator address', () => {
  test('an undotted or over-long collaborator email is not a user', () => {
    const people = field({ type: 'multiple_collaborators' })
    expect(baserowCell(people, ['a@localhost'], NONE)).toBeUndefined()
    expect(baserowCell(people, [`${'a'.repeat(250)}@example.org`], NONE)).toBeUndefined()
  })
})
