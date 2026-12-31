/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  mcpToolDefinitionSchema,
  mcpToolResultSchema,
  mcpServerInfoSchema,
} from './tool-definition'

describe('mcpToolDefinitionSchema', () => {
  test('accepts valid tool definition with annotations', () => {
    const result = Schema.decodeSync(mcpToolDefinitionSchema)({
      name: 'crm_contacts_list',
      description: 'List records from the contacts table.',
      inputSchema: { type: 'object', properties: {} },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    })
    expect(result.name).toBe('crm_contacts_list')
    expect(result.annotations?.readOnlyHint).toBe(true)
  })

  test('accepts tool definition without annotations (optional)', () => {
    const result = Schema.decodeSync(mcpToolDefinitionSchema)({
      name: 'crm_contacts_create',
      description: 'Create a contact.',
      inputSchema: { type: 'object', properties: {} },
    })
    expect(result.annotations).toBeUndefined()
  })

  test('rejects empty name', () => {
    expect(() =>
      Schema.decodeSync(mcpToolDefinitionSchema)({
        name: '',
        description: 'test',
        inputSchema: {},
      })
    ).toThrow()
  })

  test('rejects non-boolean annotations.readOnlyHint', () => {
    expect(() =>
      Schema.decodeUnknownSync(mcpToolDefinitionSchema)({
        name: 'tool',
        description: 'test',
        inputSchema: {},
        annotations: { readOnlyHint: 'yes' },
      })
    ).toThrow()
  })
})

describe('mcpToolResultSchema', () => {
  test('accepts valid result with text content', () => {
    const result = Schema.decodeSync(mcpToolResultSchema)({
      content: [{ type: 'text', text: 'Hello' }],
    })
    expect(result.content[0]?.text).toBe('Hello')
  })

  test('accepts error result', () => {
    const result = Schema.decodeSync(mcpToolResultSchema)({
      content: [{ type: 'text', text: 'Error occurred' }],
      isError: true,
    })
    expect(result.isError).toBe(true)
  })

  test('rejects invalid content type', () => {
    expect(() =>
      Schema.decodeUnknownSync(mcpToolResultSchema)({
        content: [{ type: 'unknown' }],
      })
    ).toThrow()
  })
})

describe('mcpServerInfoSchema', () => {
  test('accepts valid server info', () => {
    const result = Schema.decodeSync(mcpServerInfoSchema)({
      name: 'sovrium',
      version: '0.1.0',
      capabilities: { tools: true },
    })
    expect(result.name).toBe('sovrium')
    expect(result.capabilities.tools).toBe(true)
  })

  test('accepts server info without tools capability', () => {
    const result = Schema.decodeSync(mcpServerInfoSchema)({
      name: 'sovrium',
      version: '0.1.0',
      capabilities: {},
    })
    expect(result.capabilities.tools).toBeUndefined()
  })
})
