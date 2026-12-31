/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PostgresSchema } from '.'

const decode = Schema.decodeUnknownSync(PostgresSchema)

describe('PostgresSchema', () => {
  test('accepts an empty block', () => {
    expect(decode({})).toEqual({})
  })

  test('accepts extensions, declared types, column types and access methods', () => {
    const block = {
      extensions: [{ name: 'citext' }, { name: 'uuid-ossp', version: '1.1', schema: 'extensions' }],
      types: [
        { name: 'ticket_priority', kind: 'enum', values: ['low', 'normal', 'urgent'] },
        { name: 'positive_amount', kind: 'domain', base: 'numeric(12,2)', check: 'VALUE > 0' },
      ],
      columns: {
        'contacts.email': 'citext',
        'notes.embedding': 'vector(3)',
        'bookings.during': 'tstzrange',
        'contacts.alias': 'extensions.citext',
        'tags.labels': 'text[]',
      },
    } as const
    expect(decode(block)).toEqual(block)
  })

  test('refuses a column type spelled with a quote or a semicolon', () => {
    expect(() => decode({ columns: { 'contacts.email': 'citext; DROP TABLE contacts' } })).toThrow()
    expect(() => decode({ columns: { 'contacts.email': 'citext"' } })).toThrow()
  })

  test('refuses a column key that is not table.field', () => {
    expect(() => decode({ columns: { email: 'citext' } })).toThrow(/table\.field/)
    expect(() => decode({ columns: { 'a.b.c': 'citext' } })).toThrow(/table\.field/)
  })

  test('refuses accessMethods, which DATABASE_TABLE_ACCESS_METHOD replaces', () => {
    expect(() =>
      Schema.decodeUnknownSync(PostgresSchema)(
        { accessMethods: { events: 'orioledb' } },
        { onExcessProperty: 'error' }
      )
    ).toThrow()
  })

  test('refuses the same extension or type declared twice', () => {
    expect(() => decode({ extensions: [{ name: 'citext' }, { name: 'citext' }] })).toThrow(
      /"citext" twice/
    )
    expect(() =>
      decode({
        types: [
          { name: 'priority', kind: 'enum', values: ['low'] },
          { name: 'priority', kind: 'domain', base: 'text' },
        ],
      })
    ).toThrow(/"priority" twice/)
  })

  test('refuses an enum without values and a composite kind', () => {
    expect(() => decode({ types: [{ name: 'empty', kind: 'enum', values: [] }] })).toThrow()
    expect(() =>
      decode({ types: [{ name: 'address', kind: 'composite', attributes: [] }] })
    ).toThrow()
  })

  test('refuses an extension name with characters the server never uses', () => {
    expect(() => decode({ extensions: [{ name: 'Citext' }] })).toThrow()
    expect(() => decode({ extensions: [{ name: 'citext;' }] })).toThrow()
  })
})
