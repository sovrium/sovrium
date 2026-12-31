/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_DB_QUERY_HEADER, parseDbQueryHeader } from './db-query-header'

describe('parseDbQueryHeader', () => {
  test('defaults OFF when unset — the anti-enumeration posture (S1)', () => {
    // The default is security-load-bearing: an always-on header would let an
    // unauthenticated caller tell "row absent" 404s from "permission denied"
    // 404s by query count. Flipping this default is a security regression.
    expect(DEFAULT_DB_QUERY_HEADER).toBe('off')
    expect(parseDbQueryHeader({})).toBe('off')
    expect(parseDbQueryHeader({ SOVRIUM_DB_QUERY_HEADER: undefined })).toBe('off')
    expect(parseDbQueryHeader({ SOVRIUM_DB_QUERY_HEADER: '' })).toBe('off')
    expect(parseDbQueryHeader({ SOVRIUM_DB_QUERY_HEADER: '   ' })).toBe('off')
  })

  test('an explicit on enables the header (case-insensitive, trimmed)', () => {
    expect(parseDbQueryHeader({ SOVRIUM_DB_QUERY_HEADER: 'on' })).toBe('on')
    expect(parseDbQueryHeader({ SOVRIUM_DB_QUERY_HEADER: ' ON ' })).toBe('on')
  })

  test('an explicit off stays off', () => {
    expect(parseDbQueryHeader({ SOVRIUM_DB_QUERY_HEADER: 'off' })).toBe('off')
    expect(parseDbQueryHeader({ SOVRIUM_DB_QUERY_HEADER: 'Off' })).toBe('off')
  })

  test('refuses an unrecognised value, naming the variable (DEC-077)', () => {
    expect(() => parseDbQueryHeader({ SOVRIUM_DB_QUERY_HEADER: 'enabled' })).toThrow(
      /SOVRIUM_DB_QUERY_HEADER/
    )
    expect(() => parseDbQueryHeader({ SOVRIUM_DB_QUERY_HEADER: '1' })).toThrow(
      /"on", "off"|"on" or "off"/
    )
  })
})
