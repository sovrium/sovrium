/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  freshNotificationKey,
  notificationKeyOf,
  signedPayload,
  type NotificationKey,
} from '@/infrastructure/database/notification-signature'
import {
  MAX_SIGNED_NOTICE_BYTES,
  readWriteNotice,
  signedAllNotice,
  signedWriteNotice,
} from './write-notice'

const keyOf = (): NotificationKey => {
  const fresh = freshNotificationKey()
  const key = notificationKeyOf(fresh)
  if (key === undefined) throw new Error('a fresh key reads back')
  return key
}

describe('the write notice', () => {
  const key = keyOf()

  test('names the tables of a commit, once each, and reads back under the same key', () => {
    const sent = signedWriteNotice(key, ['orders', 'invoices', 'orders'])
    expect(sent).toBeDefined()
    expect(readWriteNotice(key, sent ?? '')).toEqual({
      kind: 'tables',
      tables: ['orders', 'invoices'],
    })
  })

  test('a commit that wrote no table sends nothing', () => {
    expect(signedWriteNotice(key, [])).toBeUndefined()
  })

  test('says `all` when the names would not fit, and the signed payload stays under the bound', () => {
    // 300 names of about 20 characters fit; 400 of 30 do not.
    const fits = Array.from({ length: 300 }, (_, i) => `table_name_number_${String(i)}`)
    const tooMany = Array.from({ length: 400 }, (_, i) => `a_rather_long_table_name_${String(i)}`)
    const fitting = signedWriteNotice(key, fits) ?? ''
    expect(Buffer.byteLength(fitting, 'utf8')).toBeLessThanOrEqual(MAX_SIGNED_NOTICE_BYTES)
    expect(readWriteNotice(key, fitting)).toEqual({ kind: 'tables', tables: fits })
    const all = signedWriteNotice(key, tooMany) ?? ''
    expect(Buffer.byteLength(all, 'utf8')).toBeLessThanOrEqual(MAX_SIGNED_NOTICE_BYTES)
    expect(readWriteNotice(key, all)).toEqual({ kind: 'all' })
    expect(readWriteNotice(key, signedAllNotice(key))).toEqual({ kind: 'all' })
  })

  test('an unsigned notice moves nothing', () => {
    expect(readWriteNotice(key, JSON.stringify({ t: ['orders'] }))).toBeUndefined()
    expect(readWriteNotice(key, JSON.stringify({ all: true }))).toBeUndefined()
  })

  test('a notice signed under another key moves nothing', () => {
    const forged = signedWriteNotice(keyOf(), ['orders']) ?? ''
    expect(readWriteNotice(key, forged)).toBeUndefined()
  })

  test('no key read: every notice is dropped', () => {
    expect(readWriteNotice(undefined, signedWriteNotice(key, ['orders']) ?? '')).toBeUndefined()
  })

  test('a signed payload that is not a notice moves nothing', () => {
    ;['not json', '[]', 'null', '{"t":[]}', '{"t":[1]}', '{"t":[""]}', '{"all":"yes"}'].forEach(
      (payload) => expect(readWriteNotice(key, signedPayload(key, payload))).toBeUndefined()
    )
  })
})
