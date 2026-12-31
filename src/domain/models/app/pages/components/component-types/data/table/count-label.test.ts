/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataTableCountLabelSchema } from './count-label'
import { DataTableSchema } from './schema'

const decodeLabel = Schema.decodeUnknownSync(DataTableCountLabelSchema)
const decodeTable = Schema.decodeUnknownSync(DataTableSchema)

describe('DataTableCountLabelSchema', () => {
  test('accepts a singular and a plural line', () => {
    expect(decodeLabel({ one: '{count} user', other: '{count} users' })).toEqual({
      one: '{count} user',
      other: '{count} users',
    })
  })

  test('refuses a label with only one form, since the engine never guesses a plural', () => {
    expect(() => decodeLabel({ other: '{count} users' })).toThrow()
    expect(() => decodeLabel({ one: '{count} user' })).toThrow()
  })

  test('refuses an empty form', () => {
    expect(() => decodeLabel({ one: '', other: '{count} users' })).toThrow()
  })
})

describe('table `countLabel` and `emptyDescription` keys', () => {
  test('a table declaring both decodes', () => {
    const decoded = decodeTable({
      dataSource: { table: 'candidatures' },
      countLabel: { one: '{count} candidature', other: '{count} candidatures' },
      emptyMessage: 'No candidatures yet',
      emptyDescription: 'Candidatures appear here once the form is published.',
    })
    expect(decoded.countLabel?.other).toBe('{count} candidatures')
    expect(decoded.emptyDescription).toBe('Candidatures appear here once the form is published.')
  })
})
