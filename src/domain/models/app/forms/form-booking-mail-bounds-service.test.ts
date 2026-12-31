/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bookingRecipientKey } from './form-booking-mail-bounds-service'

describe('bookingRecipientKey', () => {
  test('gives one key to one mailbox written several ways', () => {
    expect(bookingRecipientKey('Ana.Silva+promo@Example.com.')).toBe(
      bookingRecipientKey('ana.silva@example.com')
    )
    expect(bookingRecipientKey('  ana.silva@example.com ')).toBe('ana.silva@example.com')
  })

  test('keeps the dots of a local part apart', () => {
    expect(bookingRecipientKey('a.silva@example.com')).not.toBe(
      bookingRecipientKey('asilva@example.com')
    )
  })
})
