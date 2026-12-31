/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildInstanceMcpFacts, buildInstanceRuntimeFacts } from './instance-facts'
import type { App } from '@/domain/models/app'

const APP = { name: 'instance-facts-app' } as unknown as App
const BOOTED_AT = '2026-10-21T08:00:00.000Z'

describe('buildInstanceRuntimeFacts', () => {
  test('names the boot instant it is handed, byte for byte', () => {
    expect(buildInstanceRuntimeFacts(APP, BOOTED_AT, {}).bootedAt).toBe(BOOTED_AT)
  })

  test('reads no AI provider for an app that declares nothing calling a model', () => {
    expect(buildInstanceRuntimeFacts(APP, BOOTED_AT, {}).aiProvider).toBeNull()
  })
})

describe('buildInstanceMcpFacts', () => {
  test('reads MCP off, the default mount, and no public address on an empty environment', () => {
    expect(buildInstanceMcpFacts({})).toEqual({
      mcpEnabled: false,
      mcpMountPath: '/mcp',
      publicBaseUrl: false,
    })
  })

  test('reads MCP on with the mount path the operator set and a public https address', () => {
    expect(
      buildInstanceMcpFacts({
        MCP_ENABLED: 'true',
        MCP_MOUNT_PATH: '/api/mcp',
        BASE_URL: 'https://crm.example.com',
      })
    ).toEqual({ mcpEnabled: true, mcpMountPath: '/api/mcp', publicBaseUrl: true })
  })

  test('reads a loopback BASE_URL as no public address', () => {
    expect(
      buildInstanceMcpFacts({ MCP_ENABLED: 'true', BASE_URL: 'http://localhost:3000' })
        .publicBaseUrl
    ).toBe(false)
  })
})
