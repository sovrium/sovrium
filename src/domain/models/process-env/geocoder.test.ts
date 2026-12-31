/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  GEOCODER_CREDENTIALS_REFUSAL,
  geocoderPrivateHostWarning,
  geocoderUrlRefusal,
  geocoderUrlOf,
  isGeocoderConfigured,
  readGeocoderSetting,
} from './geocoder'

describe('GEOCODER_URL', () => {
  test('is unset by default, and an empty value is unset', () => {
    expect(readGeocoderSetting({})).toEqual({ kind: 'unset' })
    expect(geocoderUrlOf({ GEOCODER_URL: '  ' })).toBeUndefined()
    expect(isGeocoderConfigured({})).toBe(false)
  })

  test('takes an https address, and an http address on this machine', () => {
    expect(geocoderUrlRefusal('https://geo.example.org/search')).toBeUndefined()
    expect(geocoderUrlRefusal('http://127.0.0.1:8080/search')).toBeUndefined()
    expect(geocoderUrlRefusal('http://localhost/search')).toBeUndefined()
    expect(geocoderUrlRefusal('http://[::1]:7070/search')).toBeUndefined()
    expect(isGeocoderConfigured({ GEOCODER_URL: 'https://geo.example.org/search' })).toBe(true)
  })

  test('refuses an http address elsewhere, a query and a fragment, quoting the address', () => {
    expect(geocoderUrlRefusal('http://geo.example.com/search')).toBe(
      'GEOCODER_URL must be an https:// address, or an http:// address on this machine (localhost, 127.0.0.1 or [::1]), with no query or fragment; got "http://geo.example.com/search"'
    )
    expect(geocoderUrlRefusal('https://geo.example.com/search?key=1')).toContain('got "')
    expect(geocoderUrlRefusal('https://geo.example.com/search#top')).toContain('got "')
    expect(geocoderUrlRefusal('ftp://geo.example.com/search')).toContain('got "')
  })

  test('refuses credentials without echoing them', () => {
    const refusal = geocoderUrlRefusal('https://shop:Secret-1@geo.example.com/search')
    expect(refusal).toBe(GEOCODER_CREDENTIALS_REFUSAL)
    expect(refusal).not.toContain('Secret-1')
    expect(readGeocoderSetting({ GEOCODER_URL: 'https://a:b@geo.example.com' })).toEqual({
      kind: 'refused',
      refusal: GEOCODER_CREDENTIALS_REFUSAL,
    })
  })
})

const warning = (host: string) =>
  `GEOCODER_URL names a private address that SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS does not list, so address suggestions will be unavailable; list "${host}" there or name another geocoder`

describe('geocoderPrivateHostWarning', () => {
  test.each([
    ['https://127.0.0.1/search', '127.0.0.1:443'],
    ['https://169.254.169.254/search', '169.254.169.254:443'],
    ['http://localhost:8080/search', 'localhost:8080'],
  ])('warns for %p unlisted, and not when listed', (url, listed) => {
    expect(geocoderPrivateHostWarning({ GEOCODER_URL: url })).toBe(warning(listed))
    expect(
      geocoderPrivateHostWarning({
        GEOCODER_URL: url,
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: listed,
      })
    ).toBeUndefined()
  })

  test('never warns for a public name, nor when no geocoder is set', () => {
    expect(
      geocoderPrivateHostWarning({ GEOCODER_URL: 'https://geo.example.com/search' })
    ).toBeUndefined()
    expect(geocoderPrivateHostWarning({})).toBeUndefined()
  })
})
