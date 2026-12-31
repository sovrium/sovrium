/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormFieldSchema } from './field'
import { RepeatFieldSchema } from './repeat'

const group = {
  kind: 'repeat',
  name: 'attendees',
  label: 'Attendees',
  table: 'attendees',
  link: 'registration',
  fields: [{ kind: 'table-field', column: 'full_name' }],
}

describe('RepeatFieldSchema', () => {
  test('decodes a group, alone and as a form field', () => {
    expect(Schema.decodeUnknownSync(RepeatFieldSchema)(group).name).toBe('attendees')
    expect(Schema.decodeUnknownSync(FormFieldSchema)(group).kind).toBe('repeat')
  })

  test('refuses no questions, more than 20, a bad name and more than 50 rows', () => {
    const decode = Schema.decodeUnknownSync(RepeatFieldSchema)
    expect(() => decode({ ...group, fields: [] })).toThrow()
    expect(() =>
      decode({ ...group, fields: Array.from({ length: 21 }, () => group.fields[0]) })
    ).toThrow()
    expect(() => decode({ ...group, name: 'Attendees' })).toThrow()
    expect(() => decode({ ...group, maxRows: 51 })).toThrow()
    expect(() => decode({ ...group, minRows: -1 })).toThrow()
  })
})
