/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  MAX_PREFERENCE_CHANGES,
  listNotificationsResponseSchema,
  markAllNotificationsReadResponseSchema,
  notificationPreferencesResponseSchema,
  updateNotificationPreferencesRequestSchema,
  notificationRetentionResponseSchema,
} from './notifications'

const mention = {
  id: 'n-1',
  kind: 'mention',
  title: 'Léa mentioned you',
  body: null,
  source: { table: 'tickets', recordId: '42' },
  read: false,
  createdAt: '2026-10-22T09:15:00.000Z',
  readAt: null,
}

/** `n` preference changes, each naming its own kind. */
const changes = (n: number) =>
  Array.from({ length: n }, (_, index) => ({
    kind: `kind-${String(index)}`,
    channels: { email: false },
  }))

describe('listNotificationsResponseSchema', () => {
  test('accepts her notifications with her unread count', () => {
    const decoded = decodeOrThrow(listNotificationsResponseSchema)({
      notifications: [mention],
      unreadCount: 1,
    })
    expect(decoded.notifications[0]?.source?.recordId).toBe('42')
    expect(decoded.unreadCount).toBe(1)
  })

  test('refuses a negative or fractional count', () => {
    expect(() =>
      decodeOrThrow(listNotificationsResponseSchema)({ notifications: [], unreadCount: -1 })
    ).toThrow()
    expect(() =>
      decodeOrThrow(listNotificationsResponseSchema)({ notifications: [], unreadCount: 0.5 })
    ).toThrow()
  })

  test('refuses a notification without its read flag', () => {
    const { read: _read, ...unflagged } = mention
    expect(() =>
      decodeOrThrow(listNotificationsResponseSchema)({ notifications: [unflagged], unreadCount: 1 })
    ).toThrow()
  })
})

describe('markAllNotificationsReadResponseSchema', () => {
  test('accepts how many were marked and the count after', () => {
    expect(
      decodeOrThrow(markAllNotificationsReadResponseSchema)({ marked: 3, unreadCount: 0 }).marked
    ).toBe(3)
  })
})

describe('notification preferences', () => {
  test('accepts one entry per kind with its three channels', () => {
    const decoded = decodeOrThrow(notificationPreferencesResponseSchema)({
      preferences: [
        {
          kind: 'mention',
          label: 'Mentions',
          channels: { inApp: true, email: false, digest: false },
        },
      ],
    })
    expect(decoded.preferences[0]?.channels.email).toBe(false)
  })

  test('accepts a change that names only the channels it changes', () => {
    const decoded = decodeOrThrow(updateNotificationPreferencesRequestSchema)({
      preferences: [{ kind: 'mention', channels: { email: false } }],
    })
    expect(decoded.preferences[0]?.channels.inApp).toBeUndefined()
  })

  test('refuses a change with no kind', () => {
    expect(() =>
      decodeOrThrow(updateNotificationPreferencesRequestSchema)({
        preferences: [{ kind: '', channels: { email: false } }],
      })
    ).toThrow()
  })

  test('accepts up to the cap of changes and refuses one more', () => {
    const decode = decodeOrThrow(updateNotificationPreferencesRequestSchema)
    expect(decode({ preferences: changes(MAX_PREFERENCE_CHANGES) }).preferences).toHaveLength(100)
    expect(() => decode({ preferences: changes(MAX_PREFERENCE_CHANGES + 1) })).toThrow()
  })
})

describe('notificationRetentionResponseSchema', () => {
  test('answers how many rows the sweep deleted', () => {
    expect(decodeOrThrow(notificationRetentionResponseSchema)({ deleted: 3 })).toEqual({
      deleted: 3,
    })
  })
})
