/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { READ_TRACKING_VALUE_NAME, TableReadTrackingSchema } from './read-tracking'
import { TableSchema } from './table'

const decode = Schema.decodeUnknownSync(TableReadTrackingSchema)
const decodeTable = Schema.decodeUnknownSync(TableSchema)

const applications = {
  id: 1,
  name: 'applications',
  fields: [{ id: 1, name: 'applicant', type: 'single-line-text' }],
}

describe('TableReadTrackingSchema', () => {
  test('accepts true and false', () => {
    expect(decode(true)).toBe(true)
    expect(decode(false)).toBe(false)
  })

  test('refuses anything but a boolean', () => {
    expect(() => decode('yes')).toThrow()
    expect(() => decode(1)).toThrow()
    expect(() => decode({ as: 'isUnread' })).toThrow()
  })

  test('names the reader value unread', () => {
    expect(READ_TRACKING_VALUE_NAME).toBe('unread')
  })
})

describe('TableSchema.readTracking', () => {
  test('a table may declare readTracking', () => {
    expect(decodeTable({ ...applications, readTracking: true }).readTracking).toBe(true)
  })

  test('a table without the key carries none', () => {
    expect(decodeTable(applications).readTracking).toBeUndefined()
  })

  test('a non-boolean readTracking is refused on the table', () => {
    expect(() => decodeTable({ ...applications, readTracking: 'yes' })).toThrow()
  })
})
