/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { copiedFieldOf } from './copied-field-service'

const lookup = (name: string, relationshipField: string, relatedField: string) => ({
  name,
  type: 'lookup',
  relationshipField,
  relatedField,
})
const link = (name: string, relatedTable: string, relationType?: string) => ({
  name,
  type: 'relationship',
  relatedTable,
  ...(relationType === undefined ? {} : { relationType }),
})

const tables = [
  { name: 'meetings', fields: [{ name: 'starts_at', type: 'datetime' }] },
  {
    name: 'preparations',
    fields: [
      link('meeting', 'meetings', 'many-to-one'),
      link('others', 'meetings', 'many-to-many'),
      lookup('meeting_at', 'meeting', 'starts_at'),
      lookup('others_at', 'others', 'starts_at'),
      lookup('missing', 'meeting', 'nowhere'),
    ],
  },
  {
    name: 'reminders',
    fields: [link('preparation', 'preparations'), lookup('at', 'preparation', 'meeting_at')],
  },
  {
    name: 'loops',
    fields: [link('self', 'loops'), lookup('a', 'self', 'b'), lookup('b', 'self', 'a')],
  },
]

const typeOf = (table: string, name: string, known: typeof tables | undefined = tables) => {
  const fields = tables.find((candidate) => candidate.name === table)?.fields ?? []
  return copiedFieldOf(
    fields.find((field) => field.name === name)!,
    fields,
    known
  ).type
}

describe('copiedFieldOf', () => {
  test('follows a lookup to the field it copies, however many links away', () => {
    expect(typeOf('preparations', 'meeting_at')).toBe('datetime')
    expect(typeOf('reminders', 'at')).toBe('datetime')
  })

  test('is the field itself for any other field', () => {
    expect(typeOf('meetings', 'starts_at')).toBe('datetime')
    expect(typeOf('preparations', 'meeting')).toBe('relationship')
  })

  test('follows no link to many records, whose values are joined as text', () => {
    expect(typeOf('preparations', 'others_at')).toBe('lookup')
  })

  test('stays the lookup when what it copies is unknown, or never ends', () => {
    expect(typeOf('preparations', 'missing')).toBe('lookup')
    expect(copiedFieldOf(lookup('at', 'meeting', 'starts_at'), [], undefined).type).toBe('lookup')
    expect(typeOf('loops', 'a')).toBe('lookup')
  })
})
