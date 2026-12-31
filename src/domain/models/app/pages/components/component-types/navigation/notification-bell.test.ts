/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { NotificationBellTypeLiteral, notificationBellFields } from './notification-bell'

const decode = Schema.decodeUnknownSync(Schema.Struct(notificationBellFields))

describe('NotificationBellTypeLiteral', () => {
  test('decodes the literal value "notification-bell"', () => {
    expect(Schema.decodeSync(NotificationBellTypeLiteral)('notification-bell')).toBe(
      'notification-bell'
    )
  })
})

describe('notificationBellFields', () => {
  test('decodes a bell with its copy, its limit and the address of each source table', () => {
    const decoded = decode({
      label: 'Notifications',
      limit: 20,
      emptyLabel: 'Nothing new',
      markAllLabel: 'Mark all read',
      sourceHrefs: { tickets: '/tickets/{recordId}' },
    })
    expect(decoded.limit).toBe(20)
    expect(decoded.sourceHrefs).toEqual({ tickets: '/tickets/{recordId}' })
  })

  test('decodes a bell declaring nothing, every key having a default', () => {
    expect(decode({})).toEqual({})
  })

  test('refuses a limit outside 1 to 50', () => {
    expect(() => decode({ limit: 0 })).toThrow()
    expect(() => decode({ limit: 51 })).toThrow()
    expect(() => decode({ limit: 2.5 })).toThrow()
  })

  test('refuses a source address that is not a path carrying {recordId}', () => {
    expect(() => decode({ sourceHrefs: { tickets: '/tickets' } })).toThrow(/\{recordId\}/)
    expect(() => decode({ sourceHrefs: { tickets: 'https://example.com/{recordId}' } })).toThrow()
  })
})
