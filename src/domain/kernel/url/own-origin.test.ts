/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isOwnOrigin, ownOriginOf } from './own-origin'

const OWN = ownOriginOf('https://App.Invalid/')

describe('the app own origin', () => {
  test('is the exact origin of BASE_URL, and only when it names no path', () => {
    expect(OWN).toBe('https://app.invalid')
    expect(ownOriginOf('https://app.invalid')).toBe('https://app.invalid')
    expect(ownOriginOf('http://crm.example:8080/')).toBe('http://crm.example:8080')
    expect(ownOriginOf('https://bücher.example')).toBe('https://xn--bcher-kva.example')
    expect(ownOriginOf('https://app.invalid/crm')).toBeUndefined()
    expect(ownOriginOf('https://app.invalid/?x=1')).toBeUndefined()
    expect(ownOriginOf('https://ops@app.invalid')).toBeUndefined()
    expect(ownOriginOf('ftp://app.invalid')).toBeUndefined()
    expect(ownOriginOf('not a url')).toBeUndefined()
    expect(ownOriginOf(undefined)).toBeUndefined()
    expect(ownOriginOf('')).toBeUndefined()
  })

  test('matches the same scheme, host and effective port, any path or query', () => {
    expect(isOwnOrigin('https://app.invalid/api/x?ref=1', OWN)).toBe(true)
    expect(isOwnOrigin('https://APP.invalid:443/api', OWN)).toBe(true)
    expect(isOwnOrigin(new URL('https://app.invalid/'), OWN)).toBe(true)
  })

  test('never matches a lookalike', () => {
    for (const lookalike of [
      'https://hooks.app.invalid/api',
      'https://app.invalid.evil.example/api',
      'https://app.invalid./api',
      'https://app.invalid:8443/api',
      'http://app.invalid/api',
      'https://intake@app.invalid/api',
      'https://:pw@app.invalid/api',
      'not a url',
    ]) {
      expect(isOwnOrigin(lookalike, OWN), lookalike).toBe(false)
    }
    expect(isOwnOrigin('https://app.invalid/api', undefined)).toBe(false)
  })
})
