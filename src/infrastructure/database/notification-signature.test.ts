/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  freshNotificationKey,
  notificationKeyOf,
  signedPayloadSql,
  verifiedPayload,
} from './notification-signature'

/** The 32-byte key a fresh key's inner half was combined from. */
const keyOf = (inner: string): Buffer =>
  Buffer.from(Buffer.from(inner, 'hex').map((byte) => byte ^ 0x36)).subarray(0, 32)

describe('the notification signature', () => {
  test('is the HMAC-SHA256 of the payload under the stored key', () => {
    const fresh = freshNotificationKey()
    const key = notificationKeyOf(fresh)
    const payload = '{"table":"articles","field":"summary","record_id":1}'
    const signature = createHmac('sha256', keyOf(fresh.inner)).update(payload).digest('hex')
    expect(verifiedPayload(key, `${signature} ${payload}`)).toBe(payload)
  })

  test('drops an unsigned, a forged, a re-pointed and an unkeyed notification', () => {
    const fresh = freshNotificationKey()
    const key = notificationKeyOf(fresh)
    const payload = '{"table":"articles","record_id":1}'
    const signature = createHmac('sha256', keyOf(fresh.inner)).update(payload).digest('hex')
    expect(verifiedPayload(key, payload)).toBeUndefined()
    expect(verifiedPayload(key, `${'0'.repeat(64)} ${payload}`)).toBeUndefined()
    expect(verifiedPayload(key, `${signature} {"table":"articles","record_id":2}`)).toBeUndefined()
    expect(verifiedPayload(undefined, `${signature} ${payload}`)).toBeUndefined()
    expect(notificationKeyOf({ inner: 'ab', outer: 'cd' })).toBeUndefined()
  })

  test('the trigger reads the key from its table when it runs, never from its own text', () => {
    const sql = signedPayloadSql('notify_payload')
    expect(sql).toContain('FROM "system"."notification_signing_key"')
    expect(sql).toContain("convert_to(notify_payload, 'UTF8')")
  })
})
