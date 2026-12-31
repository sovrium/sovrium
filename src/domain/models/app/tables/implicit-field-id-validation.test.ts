/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  collectImplicitFieldIdNotices,
  findImplicitFieldIdShifts,
} from './implicit-field-id-validation'

const table = (fields: ReadonlyArray<Record<string, unknown>>, name = 'contacts') => ({
  id: 1,
  name,
  fields,
})

describe('collectImplicitFieldIdNotices', () => {
  test('is silent when every field declares an id', () => {
    // The control that keeps the notice meaningful: implemented as "any config
    // with a table", it would fire on every shipped template and teach its
    // readers to ignore notices.
    expect(
      collectImplicitFieldIdNotices({
        tables: [
          table([
            { id: 1, name: 'full_name', type: 'single-line-text' },
            { id: 2, name: 'email', type: 'email' },
          ]),
        ],
      })
    ).toEqual([])
  })

  test('names the token, the table and the fields when ids are omitted', () => {
    const [notice, ...rest] = collectImplicitFieldIdNotices({
      tables: [
        table([
          { name: 'full_name', type: 'single-line-text' },
          { name: 'email', type: 'email' },
        ]),
      ],
    })

    expect(rest).toEqual([])
    expect(notice).toContain('field-id-implicit')
    expect(notice).toContain('"contacts"')
    expect(notice).toContain('"full_name"')
    expect(notice).toContain('"email"')
  })

  test('reports a table where only some fields omit an id', () => {
    // The mixed table is the realistic shape — a config that grew an explicit
    // id on the fields somebody already had to fix.
    const [notice] = collectImplicitFieldIdNotices({
      tables: [
        table([
          { id: 1, name: 'full_name', type: 'single-line-text' },
          { name: 'email', type: 'email' },
        ]),
      ],
    })

    expect(notice).toContain('"email"')
    expect(notice).not.toContain('"full_name"')
  })

  test('emits one notice per table, not one per field', () => {
    // Forty identical lines about one table is how a notice stops being read.
    const notices = collectImplicitFieldIdNotices({
      tables: [
        table([{ name: 'a' }, { name: 'b' }], 'contacts'),
        table([{ name: 'c' }], 'companies'),
      ],
    })

    expect(notices).toHaveLength(2)
    expect(notices[0]).toContain('"contacts"')
    expect(notices[1]).toContain('"companies"')
  })

  test('summarises a wide table instead of printing every name', () => {
    const [notice] = collectImplicitFieldIdNotices({
      tables: [table(Array.from({ length: 9 }, (_, index) => ({ name: `f${index}` })))],
    })

    expect(notice).toContain('"f0"')
    expect(notice).toContain('and 4 more')
    expect(notice).not.toContain('"f8"')
  })

  test('names an unnamed field by the position that IS its id', () => {
    const [notice] = collectImplicitFieldIdNotices({
      tables: [table([{ type: 'single-line-text' }])],
    })

    expect(notice).toContain('the field at position 1')
  })

  test('ignores configs with no tables, and anything that is not a config', () => {
    // Called on whatever `sovrium validate` parsed, so it must survive a
    // document that is not a config at all rather than throwing under it.
    expect(collectImplicitFieldIdNotices({ name: 'no-tables' })).toEqual([])
    expect(collectImplicitFieldIdNotices({ tables: 'not-an-array' })).toEqual([])
    expect(collectImplicitFieldIdNotices({ tables: [{ name: 'x' }] })).toEqual([])
    expect(collectImplicitFieldIdNotices(null)).toEqual([])
    expect(collectImplicitFieldIdNotices('a string')).toEqual([])
  })
})

/** A `bookings` table whose fields declare no id — so every id is positional. */
const implicit = (names: readonly string[]) => ({
  tables: [{ name: 'bookings', fields: names.map((name) => ({ name, type: 'single-line-text' })) }],
})

/** The same table with every id written out — so nothing is positional. */
const explicit = (names: readonly string[]) => ({
  tables: [
    {
      name: 'bookings',
      fields: names.map((name, index) => ({ id: index + 1, name, type: 'single-line-text' })),
    },
  ],
})

describe('findImplicitFieldIdShifts', () => {
  test('refuses an insert ABOVE an existing implicit-id field', () => {
    expect(
      findImplicitFieldIdShifts(
        implicit(['client', 'room']),
        implicit(['client', 'engineer', 'room'])
      )
    ).toEqual(['bookings'])
  })

  test('accepts an APPEND — every existing field keeps its position', () => {
    expect(
      findImplicitFieldIdShifts(
        implicit(['client', 'room']),
        implicit(['client', 'room', 'engineer'])
      )
    ).toEqual([])
  })

  test('accepts the same insert when every id is explicit — nothing is positional', () => {
    expect(
      findImplicitFieldIdShifts(
        explicit(['client', 'room']),
        explicit(['client', 'engineer', 'room'])
      )
    ).toEqual([])
  })

  test('accepts a removal from the middle — the names left are each one the table had', () => {
    expect(
      findImplicitFieldIdShifts(
        implicit(['client', 'engineer', 'room', 'notes']),
        implicit(['client', 'room', 'notes'])
      )
    ).toEqual([])
    expect(
      findImplicitFieldIdShifts(implicit(['client', 'engineer', 'room']), implicit(['client']))
    ).toEqual([])
  })

  test('refuses a removal beside a new name, which could pass for its rename', () => {
    expect(
      findImplicitFieldIdShifts(
        implicit(['client', 'engineer', 'room']),
        implicit(['client', 'room', 'notes'])
      )
    ).toEqual(['bookings'])
  })

  test('refuses a reorder even when the field count is unchanged', () => {
    expect(
      findImplicitFieldIdShifts(implicit(['client', 'room']), implicit(['room', 'client']))
    ).toEqual(['bookings'])
  })

  test('says nothing about a table the candidate introduces', () => {
    // There are no existing positions for an insert to shift.
    expect(findImplicitFieldIdShifts({ tables: [] }, implicit(['client', 'room']))).toEqual([])
  })

  test('tolerates documents that are not configs', () => {
    expect(findImplicitFieldIdShifts(null, undefined)).toEqual([])
    expect(findImplicitFieldIdShifts({ tables: 'x' }, { tables: 'y' })).toEqual([])
  })
})
