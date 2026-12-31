/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { aiStatusEnabledSchema, aiStatusDisabledSchema, aiStatusSchema } from './status'

describe('aiStatusEnabledSchema', () => {
  test('parses an enabled status', () => {
    const status = decodeOrThrow(aiStatusEnabledSchema)({ enabled: true })
    expect(status.enabled).toBe(true)
  })

  test('rejects enabled: false', () => {
    expect(() => decodeOrThrow(aiStatusEnabledSchema)({ enabled: false })).toThrow()
  })
})

describe('aiStatusDisabledSchema', () => {
  test('parses a disabled envelope', () => {
    const disabled = decodeOrThrow(aiStatusDisabledSchema)({ enabled: false, error: 'disabled' })
    expect(disabled.enabled).toBe(false)
    expect(disabled.error).toBe('disabled')
  })

  test('rejects a missing error message', () => {
    expect(() => decodeOrThrow(aiStatusDisabledSchema)({ enabled: false })).toThrow()
  })
})

describe('aiStatusSchema', () => {
  test('accepts the enabled branch', () => {
    const status = decodeOrThrow(aiStatusSchema)({ enabled: true })
    expect(status.enabled).toBe(true)
  })

  test('accepts the disabled branch', () => {
    const status = decodeOrThrow(aiStatusSchema)({ enabled: false, error: 'off' })
    expect(status.enabled).toBe(false)
  })

  test('rejects an unknown shape', () => {
    expect(() => decodeOrThrow(aiStatusSchema)({ status: 'connecting' })).toThrow()
  })
})
