/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  mcpToolCategorySchema,
  mcpToolListingSchema,
  mcpToolsResponseSchema,
  type McpToolListing,
  mcpToolsQuerySchema,
} from './tools'

const TOOL = {
  name: 'partner-app_demandes_read',
  category: 'table',
  description: 'Read a single record from the demandes table',
} satisfies McpToolListing

describe('mcpToolCategorySchema', () => {
  test.each(['table', 'automation', 'admin'])('accepts the %s category', (category) => {
    expect(decodeOrThrow(mcpToolCategorySchema)(category)).toBe(category)
  })

  test('rejects a category outside the four families that can produce a tool', () => {
    // Three families derive from config and `admin` is the admin read tools
    // compiled from the app name. Anything else would mean the endpoint reports
    // a tool source the server cannot produce, and the console would gate a
    // heading on a count that is always zero.
    expect(() => decodeOrThrow(mcpToolCategorySchema)('agent')).toThrow()
  })
})

describe('mcpToolListingSchema', () => {
  test('accepts a table-derived tool', () => {
    expect(decodeOrThrow(mcpToolListingSchema)(TOOL)).toEqual(TOOL)
  })

  test('rejects a tool with no name', () => {
    const { name: _dropped, ...withoutName } = TOOL
    expect(() => decodeOrThrow(mcpToolListingSchema)(withoutName)).toThrow()
  })

  test('carries the tool identifier, its source, and its own description — and nothing more', () => {
    // The structural guard on the facts-not-strings rule applied to the payload's sharpest
    // boundary case. `description` is admitted because it is the string the
    // wire-format compiler already sends an AI client; a `categoryLabel`,
    // `heading` or `emptyMessage` would be the CONSOLE's words and is refused.
    //
    // It also pins the deliberate narrowness against the wire tool: no
    // `inputSchema`, no `outputSchema`, no annotations. A second full
    // projection of one tool is two descriptions that can drift.
    const fields = Object.keys(mcpToolListingSchema.fields).sort()
    expect(fields).toEqual(['category', 'description', 'name'])
  })
})

describe('mcpToolsResponseSchema', () => {
  test('accepts a populated catalogue', () => {
    const parsed = decodeOrThrow(mcpToolsResponseSchema)({ tools: [TOOL], total: 1 })
    expect(parsed.tools).toHaveLength(1)
    expect(parsed.total).toBe(1)
  })

  test('accepts the empty catalogue — the default posture, not an error', () => {
    // A config with no table and no manual automation compiles no tool. The
    // response says so with an empty array and a zero; the sentence explaining
    // it belongs to the page.
    const parsed = decodeOrThrow(mcpToolsResponseSchema)({ tools: [], total: 0 })
    expect(parsed.tools).toEqual([])
    expect(parsed.total).toBe(0)
  })

  test('carries no message field for the empty case', () => {
    const fields = Object.keys(mcpToolsResponseSchema.fields).sort()
    expect(fields).toEqual(['tools', 'total'])
  })
})

describe('mcpToolsQuerySchema', () => {
  test('accepts every category and the omitted one', () => {
    for (const category of ['table', 'automation', 'admin'] as const) {
      expect(decodeOrThrow(mcpToolsQuerySchema)({ category })).toEqual({ category })
    }
    expect(decodeOrThrow(mcpToolsQuerySchema)({})).toEqual({})
  })

  test('rejects an unknown category, which the route answers 400', () => {
    expect(decodeSafe(mcpToolsQuerySchema)({ category: 'tables' }).success).toBe(false)
  })

  test('rejects `action`: an action template is no MCP tool', () => {
    expect(decodeSafe(mcpToolsQuerySchema)({ category: 'action' }).success).toBe(false)
  })
})
