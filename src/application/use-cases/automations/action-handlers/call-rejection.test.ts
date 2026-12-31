/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  callRejectionError,
  failedCallError,
  isTakenValueError,
  readCallRejection,
  refusalCode,
  rejectionHeaders,
} from './call-rejection'

describe('the rejection a script catches from a failed request', () => {
  test('names a refusal of the outbound guard by what the operator can act on', () => {
    expect(refusalCode('localhost')).toBe('private-host')
    expect(refusalCode('link-local')).toBe('private-host')
    expect(refusalCode('private-host')).toBe('private-host')
    expect(refusalCode('unsupported-protocol')).toBe('insecure-scheme')
    expect(refusalCode('invalid-url')).toBe('blocked-host')
    expect(refusalCode('cross-origin-redirect')).toBe('blocked-host')
  })

  test('keeps the headers under lower-case names, without set-cookie', () => {
    expect(rejectionHeaders({ 'Retry-After': '120', 'Set-Cookie': 'sid=1' })).toEqual({
      'retry-after': '120',
    })
  })

  test('reads back only the three fields, of known shapes', () => {
    const error = callRejectionError('HTTP 429 rate_limited', {
      code: 'http-error',
      status: 429,
      headers: { 'retry-after': '120' },
    })
    expect(error.message).toBe('HTTP 429 rate_limited')
    expect(readCallRejection(error)).toEqual({
      code: 'http-error',
      status: 429,
      headers: { 'retry-after': '120' },
    })
    expect(readCallRejection({ code: 'made-up', status: 1 })).toBeUndefined()
    expect(readCallRejection({ code: 'dns', status: '500', headers: { a: 1 } })).toEqual({
      code: 'dns',
    })
    expect(readCallRejection(new Error('plain'))).toBeUndefined()
    expect(callRejectionError('plain', undefined)).not.toHaveProperty('code')
  })
})

describe('the error a dispatched call that failed rejects with', () => {
  test('keeps the outcome’s message and request fields, or names the call', () => {
    const failed = failedCallError(
      { error: 'HTTP 404', rejection: { code: 'http-error', status: 404 } },
      'native action'
    )
    expect(failed.message).toBe('HTTP 404')
    expect(readCallRejection(failed)).toEqual({ code: 'http-error', status: 404 })
    expect(failedCallError({}, "template 'notify'").message).toBe("template 'notify' failed")
  })

  test('is a taken value only when the database refused the write for one', () => {
    const taken = failedCallError({ error: 'refused', refusedWrite: { unique: true } }, 'call')
    expect(isTakenValueError(taken)).toBe(true)
    expect(isTakenValueError(failedCallError({ refusedWrite: { unique: false } }, 'call'))).toBe(
      false
    )
    expect(isTakenValueError(failedCallError({ error: 'refused' }, 'call'))).toBe(false)
    expect(isTakenValueError({ takenValue: true })).toBe(false)
  })
})
