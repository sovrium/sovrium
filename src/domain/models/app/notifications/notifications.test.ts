/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { NotificationsSchema } from './notifications'

const decode = Schema.decodeUnknownSync(NotificationsSchema)

describe('NotificationsSchema', () => {
  test('should accept kinds with their default channels and a retention', () => {
    const notifications = decode({
      kinds: [
        {
          name: 'mention',
          label: '$t:notifications.kinds.mention',
          channels: { inApp: true, email: true, digest: false },
        },
        { name: 'reply', channels: { inApp: true, email: false, digest: true } },
      ],
      retention: { days: 90 },
    })
    expect(notifications.kinds.map((kind) => kind.name)).toEqual(['mention', 'reply'])
    expect(notifications.kinds[0]?.channels?.email).toBe(true)
    expect(notifications.retention?.days).toBe(90)
  })

  test('should accept a kind declared by name alone, its channels left to their defaults', () => {
    const notifications = decode({ kinds: [{ name: 'invitation-accepted' }] })
    expect(notifications.kinds[0]?.channels).toBeUndefined()
    expect(notifications.retention).toBeUndefined()
  })

  test('should refuse an empty list of kinds', () => {
    expect(() => decode({ kinds: [] })).toThrow()
  })

  test('should refuse a kind declared twice, naming it', () => {
    expect(() => decode({ kinds: [{ name: 'mention' }, { name: 'mention' }] })).toThrow(
      /"mention" twice/
    )
  })

  test('should refuse a kind name that is not lowercase words', () => {
    expect(() => decode({ kinds: [{ name: 'New Mention' }] })).toThrow(/lowercase/)
    expect(() => decode({ kinds: [{ name: '1st' }] })).toThrow()
  })

  test('should refuse a retention that is not a whole number of days from 1 to 36500', () => {
    expect(() => decode({ kinds: [{ name: 'mention' }], retention: { days: 0 } })).toThrow()
    expect(() => decode({ kinds: [{ name: 'mention' }], retention: { days: 1.5 } })).toThrow()
    expect(() => decode({ kinds: [{ name: 'mention' }], retention: { days: 36_501 } })).toThrow()
  })

  test('should refuse an unknown channel value type', () => {
    expect(() => decode({ kinds: [{ name: 'mention', channels: { email: 'yes' } }] })).toThrow()
  })
})
