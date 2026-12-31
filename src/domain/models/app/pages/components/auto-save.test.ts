/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SaveModeSchema, SaveIndicatorPositionSchema, AutoSaveConfigSchema } from './auto-save'

describe('SaveModeSchema', () => {
  test('decodes valid save modes', () => {
    const decode = Schema.decodeUnknownSync(SaveModeSchema)
    expect(decode('auto')).toBe('auto')
    expect(decode('onBlur')).toBe('onBlur')
    expect(decode('manual')).toBe('manual')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(SaveModeSchema)('immediate')).toThrow()
  })
})

describe('SaveIndicatorPositionSchema', () => {
  test('decodes valid positions', () => {
    const decode = Schema.decodeUnknownSync(SaveIndicatorPositionSchema)
    expect(decode('inline')).toBe('inline')
    expect(decode('toast')).toBe('toast')
    expect(decode('toolbar')).toBe('toolbar')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(SaveIndicatorPositionSchema)('popup')).toThrow()
  })
})

describe('AutoSaveConfigSchema', () => {
  const decode = Schema.decodeUnknownSync(AutoSaveConfigSchema)

  test('decodes an empty config (all optional)', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  test('decodes a config with saveMode', () => {
    const result = decode({ saveMode: 'auto', saveIndicatorPosition: 'toolbar' })
    expect(result.saveMode).toBe('auto')
    expect(result.saveIndicatorPosition).toBe('toolbar')
  })
})
