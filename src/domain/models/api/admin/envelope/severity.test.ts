/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { severitySchema } from './severity'

describe('severitySchema', () => {
  test('accepts every documented severity classification', () => {
    expect(decodeOrThrow(severitySchema)('debug')).toBe('debug')
    expect(decodeOrThrow(severitySchema)('info')).toBe('info')
    expect(decodeOrThrow(severitySchema)('warning')).toBe('warning')
    expect(decodeOrThrow(severitySchema)('error')).toBe('error')
    expect(decodeOrThrow(severitySchema)('critical')).toBe('critical')
  })

  test('rejects an unknown severity', () => {
    expect(() => decodeOrThrow(severitySchema)('fatal')).toThrow()
  })

  test('rejects a non-string value', () => {
    expect(() => decodeOrThrow(severitySchema)(0)).toThrow()
  })
})
