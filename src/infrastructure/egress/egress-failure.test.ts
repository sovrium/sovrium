/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { classifyEgressFailure, isKnownUnsent, markedAfterHeaders } from './egress-failure'

const withCode = (code: string, message = 'fetch failed'): Error =>
  Object.assign(new TypeError(message), { code })

describe('classifyEgressFailure', () => {
  test('an aborted request is a timeout', () => {
    expect(classifyEgressFailure(new DOMException('aborted', 'AbortError'))).toBe('timeout')
    expect(classifyEgressFailure(new DOMException('body', 'TimeoutError'))).toBe('timeout')
  })

  test('an unresolved host is dns', () => {
    expect(classifyEgressFailure(withCode('ENOTFOUND'))).toBe('dns')
    expect(classifyEgressFailure(withCode('EAI_AGAIN'))).toBe('dns')
  })

  test('a certificate failure is tls', () => {
    expect(classifyEgressFailure(withCode('DEPTH_ZERO_SELF_SIGNED_CERT'))).toBe('tls')
    expect(classifyEgressFailure(withCode('CERT_HAS_EXPIRED'))).toBe('tls')
    expect(classifyEgressFailure(withCode('ERR_TLS_CERT_ALTNAME_INVALID'))).toBe('tls')
  })

  test('a refused or reset connection is connection', () => {
    expect(classifyEgressFailure(withCode('ConnectionRefused'))).toBe('connection')
    expect(classifyEgressFailure(withCode('ECONNRESET'))).toBe('connection')
  })

  test('the code is also read from the cause', () => {
    const wrapped = new Error('fetch failed', { cause: withCode('ENOTFOUND') })
    expect(classifyEgressFailure(wrapped)).toBe('dns')
  })

  test('anything unrecognised is connection', () => {
    expect(classifyEgressFailure(new Error('something odd'))).toBe('connection')
    expect(classifyEgressFailure('a string')).toBe('connection')
    expect(classifyEgressFailure(undefined)).toBe('connection')
  })
})

describe('isKnownUnsent', () => {
  test('a name that did not resolve was never sent', () => {
    expect(isKnownUnsent(withCode('ENOTFOUND'))).toBe(true)
    expect(isKnownUnsent(withCode('EAI_AGAIN'))).toBe(true)
  })

  test('a refused connection was never sent, the code read from the cause too', () => {
    expect(isKnownUnsent(withCode('ConnectionRefused'))).toBe(true)
    expect(isKnownUnsent(withCode('ECONNREFUSED'))).toBe(true)
    expect(isKnownUnsent(new Error('fetch failed', { cause: withCode('ConnectionRefused') }))).toBe(
      true
    )
  })

  test('a failed TLS handshake was never sent: the request is written only after it', () => {
    expect(isKnownUnsent(withCode('CERT_HAS_EXPIRED'))).toBe(true)
    expect(isKnownUnsent(withCode('DEPTH_ZERO_SELF_SIGNED_CERT'))).toBe(true)
    expect(
      isKnownUnsent(new Error('fetch failed', { cause: withCode('ERR_TLS_CERT_ALTNAME_INVALID') }))
    ).toBe(true)
  })

  test('a reset, a timeout or anything unrecognised may have been sent', () => {
    expect(isKnownUnsent(withCode('ECONNRESET'))).toBe(false)
    expect(isKnownUnsent(withCode('ConnectionClosed'))).toBe(false)
    expect(isKnownUnsent(new DOMException('aborted', 'AbortError'))).toBe(false)
    expect(isKnownUnsent(new Error('something odd'))).toBe(false)
  })

  test('a failure marked as raised after the headers was sent, whatever its code', () => {
    expect(isKnownUnsent(markedAfterHeaders(withCode('ConnectionRefused')))).toBe(false)
    expect(isKnownUnsent(markedAfterHeaders(withCode('CERT_HAS_EXPIRED')))).toBe(false)
    const wrapped = new Error('read failed', { cause: markedAfterHeaders(withCode('ENOTFOUND')) })
    expect(isKnownUnsent(wrapped)).toBe(false)
  })

  test('marking keeps the error itself, and its kind', () => {
    const reset = withCode('ECONNRESET')
    expect(markedAfterHeaders(reset)).toBe(reset)
    expect(classifyEgressFailure(reset)).toBe('connection')
    expect(markedAfterHeaders('a string')).toBe('a string')
  })
})
