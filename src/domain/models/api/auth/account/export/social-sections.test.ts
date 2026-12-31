/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  accountExportNotificationPreferenceSchema,
  accountExportNotificationSchema,
  accountExportReadStateSchema,
} from './social-sections'

describe('account export social sections', () => {
  test('a read position names its parent record and when it was read', () => {
    expect(
      decodeOrThrow(accountExportReadStateSchema)({
        table: 'channels',
        recordId: '1',
        lastReadAt: '2026-10-22T09:00:00.000Z',
      }).table
    ).toBe('channels')
  })

  test('a notification carries no id and may name no source', () => {
    const notification = decodeOrThrow(accountExportNotificationSchema)({
      kind: 'mention',
      title: 'Inès mentioned you',
      body: null,
      source: null,
      read: true,
      createdAt: '2026-10-22T09:00:00.000Z',
      readAt: '2026-10-22T09:05:00.000Z',
    })
    expect(notification.read).toBe(true)
  })

  test('a preference names all three channels', () => {
    expect(() =>
      decodeOrThrow(accountExportNotificationPreferenceSchema)({
        kind: 'mention',
        channels: { inApp: true, email: false },
      })
    ).toThrow()
  })
})
