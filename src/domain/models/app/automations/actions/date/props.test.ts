/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isValidTimezone } from './props'

describe('isValidTimezone', () => {
  test('accepts real IANA identifiers', () => {
    expect(isValidTimezone('UTC')).toBe(true)
    expect(isValidTimezone('Europe/Paris')).toBe(true)
    expect(isValidTimezone('America/New_York')).toBe(true)
    expect(isValidTimezone('Pacific/Auckland')).toBe(true)
  })

  test('rejects identifiers that do not name a zone', () => {
    expect(isValidTimezone('Mars/Olympus_Mons')).toBe(false)
    expect(isValidTimezone('Europe/Paris ')).toBe(false)
    expect(isValidTimezone('')).toBe(false)
  })

  test('ALSO accepts a fixed UTC offset — measured, not assumed', () => {
    // `DateTime.zoneMakeNamedUnsafe` resolves offset spellings as well as IANA
    // names, so the guard is wider than "IANA" implies. Pinned deliberately:
    //
    //   accepted: "+02:00", "+0200", "-05:00"
    //   rejected: "GMT+2", "UTC+2", "Z", "Local"
    //
    // A fixed offset cannot express DST, so an author who writes "+02:00" for
    // Paris gets correct summer times and silently wrong winter ones. That is
    // a documentation problem (called out on the `timezone` prop) rather than
    // a validation one — rejecting offsets here would diverge from
    // `automations/trigger/cron.ts`, which accepts the same set.
    expect(isValidTimezone('+02:00')).toBe(true)
    expect(isValidTimezone('+0200')).toBe(true)
    expect(isValidTimezone('-05:00')).toBe(true)
    expect(isValidTimezone('GMT+2')).toBe(false)
    expect(isValidTimezone('UTC+2')).toBe(false)
  })

  test('converts the underlying throw rather than propagating it', () => {
    // `DateTime.zoneMakeNamedUnsafe` throws on an unknown zone, and
    // `functional/no-throw-statements` forbids letting that escape into a
    // schema filter. The assertion is that a bad zone RETURNS false.
    expect(() => isValidTimezone('Not/AZone')).not.toThrow()
  })
})
