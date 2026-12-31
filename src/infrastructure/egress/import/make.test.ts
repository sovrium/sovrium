/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { makeTarget, parseMakeSource, refuseMakeSource } from './make'

describe('parseMakeSource', () => {
  test('reads a short zone or a full Make host, and a numeric team', () => {
    expect(parseMakeSource('eu1/123')).toEqual({ host: 'eu1.make.com', teamId: '123' })
    expect(parseMakeSource('us2.make.com/7')).toEqual({ host: 'us2.make.com', teamId: '7' })
    expect(parseMakeSource('eu1.make.celonis.com/7')).toEqual({
      host: 'eu1.make.celonis.com',
      teamId: '7',
    })
  })

  test('refuses any other host, so the token only ever goes to Make', () => {
    expect(parseMakeSource('evil.example/1')).toBeUndefined()
    expect(parseMakeSource('eu1.make.com.evil.example/1')).toBeUndefined()
    expect(parseMakeSource('eu1')).toBeUndefined()
    expect(parseMakeSource('eu1/abc')).toBeUndefined()
    expect(refuseMakeSource('evil.example/1')).toContain('make:<zone>/<teamId>')
    expect(refuseMakeSource('eu1/1')).toBeUndefined()
  })
})

describe('makeTarget', () => {
  test('sends the token as a Token header to the zone host', () => {
    const target = makeTarget('tok', 'eu2/9')
    expect(target.realBaseUrl).toBe('https://eu2.make.com')
    expect(target.headers).toEqual({ authorization: 'Token tok' })
  })
})
