/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseJsonResponseBody } from './json-response-body'

describe('parseJsonResponseBody', () => {
  test('exposes a JSON object or array whatever the content type says', () => {
    expect(parseJsonResponseBody('{"id":1}', {})).toEqual({ id: 1 })
    expect(parseJsonResponseBody('[1,2]', { 'content-type': 'text/plain' })).toEqual([1, 2])
  })
  test('exposes a bare JSON primitive only when the header declares JSON', () => {
    expect(parseJsonResponseBody('42', { 'Content-Type': 'application/json' })).toBe(42)
    expect(parseJsonResponseBody('"ok"', { 'content-type': 'application/vnd.api+json' })).toBe('ok')
    expect(parseJsonResponseBody('42', { 'content-type': 'text/plain' })).toBeUndefined()
  })
  test('exposes nothing for an empty, absent or unparseable body', () => {
    expect(parseJsonResponseBody(undefined, {})).toBeUndefined()
    expect(parseJsonResponseBody('', { 'content-type': 'application/json' })).toBeUndefined()
    expect(parseJsonResponseBody('<html>', { 'content-type': 'application/json' })).toBeUndefined()
  })
})
