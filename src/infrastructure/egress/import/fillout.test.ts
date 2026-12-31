/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { filloutTarget, parseFilloutSource, refuseFilloutSource } from './fillout'

describe('the Fillout source', () => {
  test('reads a form id, on the US or the EU host', () => {
    expect(parseFilloutSource('foAdHjd1Duus')?.host).toBe('api.fillout.com')
    expect(parseFilloutSource('eu/foAdHjd1Duus')).toEqual({
      host: 'eu-api.fillout.com',
      formId: 'foAdHjd1Duus',
    })
    expect(filloutTarget('tok', 'eu/abc').realBaseUrl).toBe('https://eu-api.fillout.com')
  })

  test('refuses anything else', () => {
    expect(parseFilloutSource('evil.test/abc')).toBeUndefined()
    expect(refuseFilloutSource('a/b')).toContain('fillout:eu/<formId>')
  })
})
