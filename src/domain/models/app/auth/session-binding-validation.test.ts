/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSessionBindingValid } from './session-binding-validation'

const bound = { ipAddress: '203.0.113.7', userAgent: 'Mozilla/5.0 A' }

/** A headless Chrome User-Agent at major version `major`. */
const chrome = (major: number) =>
  `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/${major}.0.0.0 Safari/537.36`

describe('isSessionBindingValid', () => {
  test('accepts the client the session was issued to', () => {
    expect(
      isSessionBindingValid(bound, { ipAddress: '203.0.113.7', userAgent: 'Mozilla/5.0 A' })
    ).toBe(true)
  })

  test('rejects a different User-Agent', () => {
    expect(isSessionBindingValid(bound, { ipAddress: '203.0.113.7', userAgent: 'Other/1.0' })).toBe(
      false
    )
  })

  test('rejects a different trusted address', () => {
    expect(
      isSessionBindingValid(bound, { ipAddress: '198.51.100.1', userAgent: 'Mozilla/5.0 A' })
    ).toBe(false)
  })

  test('does not reject on a value the request cannot supply', () => {
    expect(isSessionBindingValid(bound, { ipAddress: undefined, userAgent: undefined })).toBe(true)
  })

  test('does not reject on a binding the session never recorded', () => {
    // Better Auth stores '' rather than omitting an undeterminable value.
    expect(
      isSessionBindingValid(
        { ipAddress: '', userAgent: null },
        { ipAddress: '198.51.100.1', userAgent: 'X' }
      )
    ).toBe(true)
    expect(isSessionBindingValid({}, { ipAddress: '198.51.100.1', userAgent: 'X' })).toBe(true)
  })

  test('accepts the same browser after an update changed only its version numbers', () => {
    expect(
      isSessionBindingValid(
        { userAgent: chrome(155) },
        { ipAddress: undefined, userAgent: chrome(156) }
      )
    ).toBe(true)
    expect(
      isSessionBindingValid(
        { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/155.0.6312.4' },
        {
          ipAddress: undefined,
          userAgent: 'Mozilla/5.0 (Windows NT 11.0; Win64; x64) Chrome/156.1.2.3',
        }
      )
    ).toBe(true)
  })

  test('rejects another browser product or platform whatever its numbers', () => {
    const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0'
    expect(
      isSessionBindingValid(
        { userAgent: chrome(155) },
        { ipAddress: undefined, userAgent: firefox }
      )
    ).toBe(false)
    expect(
      isSessionBindingValid(
        { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/155.0.0.0' },
        { ipAddress: undefined, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/155.0.0.0' }
      )
    ).toBe(false)
  })

  test('accepts the same device after its operating system updated', () => {
    expect(
      isSessionBindingValid(
        { userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) Chrome/155.0.0.0 Mobile' },
        {
          ipAddress: undefined,
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/156.0.0.0 Mobile',
        }
      )
    ).toBe(true)
    expect(
      isSessionBindingValid(
        {
          userAgent:
            'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) Version/16.5 Mobile/15E148 Safari/604.1',
        },
        {
          ipAddress: undefined,
          userAgent:
            'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E200 Safari/604.1',
        }
      )
    ).toBe(true)
  })

  test('rejects a number that names a device or an architecture rather than a release', () => {
    expect(
      isSessionBindingValid(
        { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/155.0.0.0 Mobile' },
        {
          ipAddress: undefined,
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/155.0.0.0 Mobile',
        }
      )
    ).toBe(false)
    expect(
      isSessionBindingValid(
        { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/155.0.0.0' },
        { ipAddress: undefined, userAgent: 'Mozilla/5.0 (X11; Linux aarch64) Chrome/155.0.0.0' }
      )
    ).toBe(false)
    expect(
      isSessionBindingValid(
        { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/155.0.0.0' },
        { ipAddress: undefined, userAgent: 'Mozilla/5.0 (Windows NT 10.0; WOW64) Chrome/155.0.0.0' }
      )
    ).toBe(false)
  })

  test('rejects a second browser product added to the same User-Agent', () => {
    expect(
      isSessionBindingValid(
        { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/155.0.0.0 Safari/537.36' },
        {
          ipAddress: undefined,
          userAgent:
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/155.0.0.0 Safari/537.36 Edg/155.0.0.0',
        }
      )
    ).toBe(false)
  })

  test('still rejects a different address when the User-Agent matches after an update', () => {
    expect(
      isSessionBindingValid(
        { ipAddress: '203.0.113.7', userAgent: chrome(155) },
        { ipAddress: '198.51.100.1', userAgent: chrome(156) }
      )
    ).toBe(false)
  })
})

describe('isSessionBindingValid: one canonical form for the address', () => {
  const ua = 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0'
  const bound = (recorded: string, current: string): boolean =>
    isSessionBindingValid(
      { ipAddress: recorded, userAgent: ua },
      { ipAddress: current, userAgent: ua }
    )

  test('the same IPv4 address passes, another fails', () => {
    expect(bound('198.51.100.7', '198.51.100.7')).toBe(true)
    expect(bound('198.51.100.7', '198.51.100.8')).toBe(false)
  })

  test('an IPv6 /64 recorded expanded passes against a compressed address inside it', () => {
    expect(bound('2001:0db8:0001:0002:0000:0000:0000:0000', '2001:db8:1:2::7')).toBe(true)
  })

  test('an address in another /64 fails', () => {
    expect(bound('2001:0db8:0001:0002:0000:0000:0000:0000', '2001:db8:1:3::7')).toBe(false)
  })

  test('an IPv4-mapped address passes against its IPv4 address, both ways', () => {
    expect(bound('::ffff:198.51.100.20', '198.51.100.20')).toBe(true)
    expect(bound('198.51.100.20', '::ffff:198.51.100.20')).toBe(true)
  })

  test('a value recorded by the previous release passes against the address read now', () => {
    // The auth library wrote an IPv6 address as its expanded /64, an IPv4 one as is.
    expect(bound('2001:0db8:04a1:07c0:0000:0000:0000:0000', '2001:DB8:4A1:7C0::1')).toBe(true)
    expect(bound('203.0.113.50', '203.0.113.50')).toBe(true)
  })

  test('an empty recorded address is not compared, as before', () => {
    expect(bound('', '198.51.100.7')).toBe(true)
    expect(
      isSessionBindingValid(
        { ipAddress: null, userAgent: ua },
        { ipAddress: '198.51.100.7', userAgent: ua }
      )
    ).toBe(true)
  })
})
