/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { blockedRequestFailure, httpStatusFailure, requestFailure } from './http-failure'

describe('the failure of a request, as the agent path may know it', () => {
  test('an answer outside 2xx carries its status, never its body', () => {
    const outcome = httpStatusFailure(404, 'salary 58317 not found', { response: {} })
    expect(outcome.error).toContain('58317')
    expect(outcome.requestFailure).toEqual({ kind: 'http', status: 404 })
  })

  test('a refusal of the outbound guard says only that it was refused', () => {
    expect(blockedRequestFailure('10.0.0.5 is a private address').requestFailure).toEqual({
      kind: 'blocked',
    })
  })

  test('a request left unanswered carries its kind, never the error text', () => {
    const unresolved = Object.assign(new Error('getaddrinfo ENOTFOUND payroll.internal'), {
      code: 'ENOTFOUND',
    })
    expect(requestFailure(unresolved).requestFailure).toEqual({ kind: 'dns' })
    const timedOut = Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' })
    expect(requestFailure(timedOut).requestFailure).toEqual({ kind: 'timeout' })
  })

  test('a script reads why a request failed in fields, never the cookie of another site', () => {
    const answered = httpStatusFailure(429, 'slow down', {
      response: { headers: { 'Retry-After': '120', 'set-cookie': 'sid=1' } },
    })
    expect(answered.rejection).toEqual({
      code: 'http-error',
      status: 429,
      headers: { 'retry-after': '120' },
    })
    expect(answered.output?.['error']).toEqual({ code: 'http', message: answered.error })
    expect(blockedRequestFailure('refused', 'localhost').rejection).toEqual({
      code: 'private-host',
    })
    expect(blockedRequestFailure('refused', 'unsupported-protocol').rejection).toEqual({
      code: 'insecure-scheme',
    })
    expect(blockedRequestFailure('refused', 'too-many-redirects').rejection).toEqual({
      code: 'blocked-host',
    })
    const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ConnectionRefused' })
    expect(requestFailure(refused).rejection).toEqual({ code: 'connection' })
  })
})
