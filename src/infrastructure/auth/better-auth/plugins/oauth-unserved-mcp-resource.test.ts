/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adapterDisablingResource, disablingResource } from './oauth-unserved-mcp-resource'

const MCP = 'https://crm.example/mcp'

describe('disablingResource', () => {
  test('reads the MCP resource row as disabled', () => {
    expect(disablingResource(MCP)({ identifier: MCP, disabled: false })).toEqual({
      identifier: MCP,
      disabled: true,
    })
  })

  test('leaves another resource, and a missing row, unchanged', () => {
    const other = { identifier: 'https://api.example/other', disabled: false }
    expect(disablingResource(MCP)(other)).toBe(other)
    expect(disablingResource(MCP)(null)).toBeNull()
  })
})

describe('adapterDisablingResource', () => {
  const stored = { identifier: MCP, disabled: false }
  const adapter = {
    findOne: async (_input: { readonly model: string }) => stored,
    findMany: async (_input: { readonly model: string }) => [stored],
  }

  test('disables the row only for the resource model', async () => {
    const wrapped = adapterDisablingResource(adapter, MCP)
    expect(await wrapped.findOne({ model: 'oauthResource' })).toEqual({ ...stored, disabled: true })
    expect(await wrapped.findMany({ model: 'oauthResource' })).toEqual([
      { ...stored, disabled: true },
    ])
    expect(await wrapped.findOne({ model: 'oauthClient' })).toBe(stored)
  })

  test('never changes the shared adapter', async () => {
    adapterDisablingResource(adapter, MCP)
    expect(await adapter.findOne({ model: 'oauthResource' })).toBe(stored)
  })
})
