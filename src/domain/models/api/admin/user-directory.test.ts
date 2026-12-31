/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { userDirectoryResponseSchema } from './user-directory'

describe('userDirectoryResponseSchema', () => {
  test('accepts people without presence, as a reader outside visibleTo receives them', () => {
    const decoded = decodeOrThrow(userDirectoryResponseSchema)({
      users: [{ id: 'u-1', name: 'Léa Garnier', image: null }],
    })
    expect(decoded.users[0]).not.toHaveProperty('online')
  })

  test('accepts the presence facts a reader in visibleTo receives', () => {
    const decoded = decodeOrThrow(userDirectoryResponseSchema)({
      users: [
        { id: 'u-1', name: 'Léa Garnier', image: null, online: true, lastSeen: null },
        {
          id: 'u-2',
          name: 'Théo Lemaire',
          image: null,
          online: false,
          lastSeen: '2026-10-22T08:40:00.000Z',
        },
      ],
    })
    expect(decoded.users[1]?.lastSeen).toBe('2026-10-22T08:40:00.000Z')
  })

  test('refuses a last-seen value that is not a date-time', () => {
    expect(() =>
      decodeOrThrow(userDirectoryResponseSchema)({
        users: [{ id: 'u-1', name: 'Léa', image: null, online: false, lastSeen: 'yesterday' }],
      })
    ).toThrow()
  })
})
