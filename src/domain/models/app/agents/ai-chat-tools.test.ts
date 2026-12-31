/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildChatToolDefinitions, MAX_QUERY_ROWS } from './ai-chat-tools'

const params = (tool: ReturnType<typeof buildChatToolDefinitions>[number]) =>
  tool.function.parameters as {
    type: string
    additionalProperties: boolean
    properties: Record<string, { items?: { enum?: readonly string[] } }>
  }

describe('buildChatToolDefinitions', () => {
  test('emits a query_ AND count_ tool per table', () => {
    const tools = buildChatToolDefinitions([
      { name: 'tickets', columns: ['title'] },
      { name: 'orders', columns: ['total'] },
    ])
    expect(tools.map((t) => t.function.name)).toEqual([
      'query_tickets',
      'count_tickets',
      'query_orders',
      'count_orders',
    ])
  })

  test('every tool is an OpenAI-compatible function tool', () => {
    const [tool] = buildChatToolDefinitions([{ name: 'tickets', columns: ['title'] }])
    expect(tool?.type).toBe('function')
    expect(tool?.function.name).toBe('query_tickets')
    expect(tool?.function.description).toContain('tickets')
  })

  test('query tool advertises a STRUCTURED schema (select/filters/sort/limit), not a free SQL string', () => {
    const [queryTool] = buildChatToolDefinitions([
      { name: 'tickets', columns: ['title', 'status'] },
    ])
    const p = params(queryTool!)
    expect(p.type).toBe('object')
    expect(p.additionalProperties).toBe(false)
    expect(Object.keys(p.properties)).toEqual(
      expect.arrayContaining(['select', 'filters', 'sort', 'limit'])
    )
    // There is no free-SQL `query` string param.
    expect(p.properties).not.toHaveProperty('query')
  })

  test('select enum is scoped to the role-readable columns', () => {
    const [queryTool] = buildChatToolDefinitions([{ name: 'people', columns: ['name'] }])
    const p = params(queryTool!)
    expect(p.properties.select?.items?.enum).toEqual(['name'])
    // A restricted column is absent from `columns`, so the enum never offers it.
    expect(JSON.stringify(p.properties.select)).not.toContain('ssn')
  })

  test('limit advertises the hard row cap as its maximum', () => {
    const [queryTool] = buildChatToolDefinitions([{ name: 'tickets', columns: ['title'] }])
    const p = queryTool!.function.parameters as { properties: { limit: { maximum: number } } }
    expect(p.properties.limit.maximum).toBe(MAX_QUERY_ROWS)
  })

  test('an empty table list yields no tools', () => {
    expect(buildChatToolDefinitions([])).toEqual([])
  })

  test('the table name is embedded verbatim in the tool names', () => {
    const tools = buildChatToolDefinitions([{ name: 'support_cases', columns: ['id'] }])
    expect(tools.map((t) => t.function.name)).toEqual([
      'query_support_cases',
      'count_support_cases',
    ])
  })
})
