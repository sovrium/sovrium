/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { aiServerStatusSchema, aiServerDisabledSchema } from './server'

describe('aiServerStatusSchema', () => {
  test('parses an enabled server status', () => {
    const status = decodeOrThrow(aiServerStatusSchema)({
      enabled: true,
      transport: 'http',
      mountPath: '/mcp',
    })
    expect(status.enabled).toBe(true)
    expect(status.transport).toBe('http')
    expect(status.mountPath).toBe('/mcp')
  })

  test('rejects enabled: false', () => {
    expect(() =>
      decodeOrThrow(aiServerStatusSchema)({ enabled: false, transport: 'http', mountPath: '/mcp' })
    ).toThrow()
  })

  test('rejects a missing mountPath', () => {
    expect(() =>
      decodeOrThrow(aiServerStatusSchema)({ enabled: true, transport: 'http' })
    ).toThrow()
  })
})

describe('aiServerDisabledSchema', () => {
  test('parses a disabled envelope', () => {
    const disabled = decodeOrThrow(aiServerDisabledSchema)({
      enabled: false,
      error: 'MCP server mode is disabled',
    })
    expect(disabled.enabled).toBe(false)
    expect(disabled.error).toBe('MCP server mode is disabled')
  })

  test('rejects enabled: true', () => {
    expect(() => decodeOrThrow(aiServerDisabledSchema)({ enabled: true, error: 'x' })).toThrow()
  })
})
