/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BREACHED_PASSWORDS_FILE_VAR,
  BREACHED_PASSWORDS_RANGE_URL_VAR,
  breachListOf,
  breachedPasswordsEnvRefusal,
  isAcceptableRangeUrl,
} from './breached-passwords'

describe('breachListOf', () => {
  test('names the file first, then the range service, else nothing', () => {
    expect(
      breachListOf({
        [BREACHED_PASSWORDS_FILE_VAR]: '/srv/pwned.txt',
        [BREACHED_PASSWORDS_RANGE_URL_VAR]: 'https://api.pwnedpasswords.com/range/',
      })
    ).toEqual({ kind: 'file', path: '/srv/pwned.txt' })
    expect(
      breachListOf({ [BREACHED_PASSWORDS_RANGE_URL_VAR]: 'https://api.pwnedpasswords.com/range/' })
    ).toEqual({ kind: 'range', url: 'https://api.pwnedpasswords.com/range/' })
    expect(breachListOf({ [BREACHED_PASSWORDS_FILE_VAR]: '  ' })).toBeUndefined()
  })
})

describe('isAcceptableRangeUrl', () => {
  test('takes https anywhere and plain http to this machine', () => {
    expect(isAcceptableRangeUrl('https://api.pwnedpasswords.com/range/')).toBe(true)
    expect(isAcceptableRangeUrl('http://127.0.0.1:8080/range/')).toBe(true)
    expect(isAcceptableRangeUrl('http://localhost/range/')).toBe(true)
    expect(isAcceptableRangeUrl('http://[::1]/range/')).toBe(true)
  })

  test('refuses http elsewhere, other schemes, credentials and nonsense', () => {
    expect(isAcceptableRangeUrl('http://pwned.example.net/range/')).toBe(false)
    expect(isAcceptableRangeUrl('ftp://127.0.0.1/range/')).toBe(false)
    expect(isAcceptableRangeUrl('https://user:secret@pwned.example.net/range/')).toBe(false)
    expect(isAcceptableRangeUrl('not a url')).toBe(false)
  })
})

describe('breachedPasswordsEnvRefusal', () => {
  test('says nothing when the app does not check', () => {
    expect(breachedPasswordsEnvRefusal(false, {})).toBeUndefined()
  })

  test('refuses a check with no list, naming both variables', () => {
    const refusal = breachedPasswordsEnvRefusal(true, {})
    expect(refusal).toContain(BREACHED_PASSWORDS_FILE_VAR)
    expect(refusal).toContain(BREACHED_PASSWORDS_RANGE_URL_VAR)
  })

  test('refuses a range service off this machine over http, naming its variable', () => {
    expect(
      breachedPasswordsEnvRefusal(true, {
        [BREACHED_PASSWORDS_RANGE_URL_VAR]: 'http://pwned.example.net/range/',
      })
    ).toContain(BREACHED_PASSWORDS_RANGE_URL_VAR)
  })

  test('lets a file or an https service through', () => {
    expect(
      breachedPasswordsEnvRefusal(true, { [BREACHED_PASSWORDS_FILE_VAR]: '/srv/pwned.txt' })
    ).toBeUndefined()
    expect(
      breachedPasswordsEnvRefusal(true, {
        [BREACHED_PASSWORDS_RANGE_URL_VAR]: 'https://api.pwnedpasswords.com/range/',
      })
    ).toBeUndefined()
  })
})
