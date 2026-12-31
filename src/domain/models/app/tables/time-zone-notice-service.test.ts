/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isKnownTimeZone, unknownTimeZoneNotices } from './time-zone-notice-service'

describe('unknownTimeZoneNotices', () => {
  test('knows the IANA zones and UTC', () => {
    expect(isKnownTimeZone('Europe/Paris')).toBe(true)
    expect(isKnownTimeZone('UTC')).toBe(true)
    expect(isKnownTimeZone('local')).toBe(true)
    expect(isKnownTimeZone('Europe/Pariss')).toBe(false)
  })

  test('warns about each field naming an unknown zone, naming the table, the field and the zone', () => {
    const app = {
      tables: [
        {
          name: 'invoices',
          fields: [
            { name: 'sent_at', timeZone: 'Europe/Pariss' },
            { name: 'paid_at', timeZone: 'Europe/Paris' },
            { name: 'number' },
          ],
        },
      ],
    }
    expect(unknownTimeZoneNotices(app)).toEqual([
      "Field 'sent_at' of table 'invoices' names time zone 'Europe/Pariss', which is not a known IANA zone: its values are shown and grouped in UTC.",
    ])
  })
})
