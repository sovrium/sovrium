/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ifNoneMatchHolds,
  isRevalidatedAnswer,
  notModifiedHeaders,
  webhookAnswerTag,
} from './webhook-revalidation'

const declared = { status: 200, body: { v: '0.42.0' }, headers: {}, revalidates: true }

describe('isRevalidatedAnswer', () => {
  test('a declared 2xx answer to a GET is tagged, whatever the method case', () => {
    expect(isRevalidatedAnswer('GET', declared)).toBe(true)
    expect(isRevalidatedAnswer('get', declared)).toBe(true)
  })

  test('a POST, a non-2xx answer or an undeclared body is not', () => {
    expect(isRevalidatedAnswer('POST', declared)).toBe(false)
    expect(isRevalidatedAnswer('GET', { ...declared, status: 500 })).toBe(false)
    expect(isRevalidatedAnswer('GET', { ...declared, status: 304 })).toBe(false)
    expect(isRevalidatedAnswer('GET', { ...declared, revalidates: false })).toBe(false)
  })
})

describe('webhookAnswerTag', () => {
  test('the same answer has the same weak tag; a changed body or status does not', () => {
    const tag = webhookAnswerTag(200, { v: '0.42.0' })
    expect(tag).toMatch(/^W\/"[A-Za-z0-9_-]+"$/)
    expect(webhookAnswerTag(200, { v: '0.42.0' })).toBe(tag)
    expect(webhookAnswerTag(200, { v: '0.43.0' })).not.toBe(tag)
    expect(webhookAnswerTag(201, { v: '0.42.0' })).not.toBe(tag)
  })
})

describe('ifNoneMatchHolds', () => {
  const tag = 'W/"abc"'

  test('a listed tag, weak or strong, or a star matches', () => {
    expect(ifNoneMatchHolds('W/"abc"', tag)).toBe(true)
    expect(ifNoneMatchHolds('"abc"', tag)).toBe(true)
    expect(ifNoneMatchHolds('W/"zzz", W/"abc"', tag)).toBe(true)
    expect(ifNoneMatchHolds('*', tag)).toBe(true)
  })

  test('no header, an empty one or another tag does not', () => {
    expect(ifNoneMatchHolds(undefined, tag)).toBe(false)
    expect(ifNoneMatchHolds('  ', tag)).toBe(false)
    expect(ifNoneMatchHolds('W/"zzz"', tag)).toBe(false)
  })
})

describe('notModifiedHeaders', () => {
  test('a 304 repeats the caching headers of its 200, whatever their case, and no other', () => {
    expect(
      notModifiedHeaders({
        'Cache-Control': 'private, no-cache',
        vary: 'Accept-Language',
        Expires: '0',
        'Content-Location': '/v',
        'Content-Type': 'application/json',
        'X-Version': '0.42.0',
      })
    ).toEqual({
      'Cache-Control': 'private, no-cache',
      vary: 'Accept-Language',
      Expires: '0',
      'Content-Location': '/v',
    })
  })
})
