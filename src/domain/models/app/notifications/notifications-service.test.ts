/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  changeChannels,
  channelsFor,
  declaredKind,
  defaultChannelsOf,
  kindLabelOf,
  retentionDaysOf,
} from './notifications-service'
import type { Notifications } from './notifications'

const notifications: Notifications = {
  kinds: [
    { name: 'mention', label: 'Mentions', channels: { inApp: true, email: true } },
    { name: 'reply' },
  ],
}

describe('notification channels', () => {
  test('a kind reaches the app by default, never email or digest unless it says so', () => {
    const reply = declaredKind(notifications, 'reply')!
    expect(defaultChannelsOf(reply)).toEqual({ inApp: true, email: false, digest: false })
    expect(kindLabelOf(reply)).toBe('reply')
  })

  test('her choice wins over the default', () => {
    const mention = declaredKind(notifications, 'mention')!
    const chosen = { inApp: true, email: false, digest: false }
    expect(channelsFor(mention, chosen)).toEqual(chosen)
    expect(channelsFor(mention, undefined)).toEqual({ inApp: true, email: true, digest: false })
  })

  test('a change keeps the channels it does not name', () => {
    expect(changeChannels({ inApp: true, email: true, digest: false }, { email: false })).toEqual({
      inApp: true,
      email: false,
      digest: false,
    })
  })

  test('an undeclared kind is not found', () => {
    expect(declaredKind(notifications, 'reaction')).toBeUndefined()
  })
})

describe('retentionDaysOf', () => {
  test('keeps read notifications 90 days by default', () => {
    expect(retentionDaysOf(notifications)).toBe(90)
    expect(retentionDaysOf({ ...notifications, retention: { days: 30 } })).toBe(30)
  })
})
