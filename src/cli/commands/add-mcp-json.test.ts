/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mergeMcpServer } from './add-mcp-json'

const PLAYWRIGHT = { command: 'npx', args: ['@playwright/mcp@0.0.87'] } as const

const added = (current: string | undefined): string => {
  const outcome = mergeMcpServer(current, 'playwright', PLAYWRIGHT)
  if (outcome.kind !== 'added') throw new Error(`expected added, got ${outcome.kind}`)
  return outcome.text
}

describe('merging a server into .mcp.json', () => {
  test('creates the file when there is none', () => {
    expect(JSON.parse(added(undefined))).toEqual({ mcpServers: { playwright: PLAYWRIGHT } })
  })

  test("keeps the person's servers, keys, order and four-space indentation as written", () => {
    const current =
      '{\n    "$schema": "x",\n    "mcpServers": {\n        "mine": { "command": "a", "args": [] }\n    },\n    "other": 1\n}\n'
    const text = added(current)
    expect(
      text.startsWith(
        '{\n    "$schema": "x",\n    "mcpServers": {\n        "mine": { "command": "a", "args": [] },\n        "playwright": {'
      )
    ).toBe(true)
    expect(text.endsWith('    },\n    "other": 1\n}\n')).toBe(true)
    expect(JSON.parse(text)).toEqual({
      $schema: 'x',
      mcpServers: { mine: { command: 'a', args: [] }, playwright: PLAYWRIGHT },
      other: 1,
    })
  })

  test('adds mcpServers to a file that has none, and fills an empty one', () => {
    expect(JSON.parse(added('{ "name": "x" }'))).toEqual({
      name: 'x',
      mcpServers: { playwright: PLAYWRIGHT },
    })
    expect(JSON.parse(added('{"mcpServers":{}}'))).toEqual({
      mcpServers: { playwright: PLAYWRIGHT },
    })
  })

  test('keeps CRLF line endings', () => {
    const text = added(
      '{\r\n  "mcpServers": {\r\n    "a": {"command": "b", "args": []}\r\n  }\r\n}\r\n'
    )
    expect(text.replaceAll('\r\n', '')).not.toContain('\n')
  })

  test('is not fooled by braces and a nested "mcpServers" inside strings or other keys', () => {
    const current =
      '{"note": "} {\\"mcpServers\\": {", "x": {"mcpServers": {}}, "mcpServers": {"a": {"command": "}", "args": []}}}'
    expect(JSON.parse(added(current))).toEqual({
      note: '} {"mcpServers": {',
      x: { mcpServers: {} },
      mcpServers: { a: { command: '}', args: [] }, playwright: PLAYWRIGHT },
    })
  })

  test('says already there for the same entry, and taken for another one', () => {
    const same = JSON.stringify({ mcpServers: { playwright: PLAYWRIGHT } })
    expect(mergeMcpServer(same, 'playwright', PLAYWRIGHT).kind).toBe('already-there')
    const other = JSON.stringify({ mcpServers: { playwright: { command: 'npx', args: ['x'] } } })
    expect(mergeMcpServer(other, 'playwright', PLAYWRIGHT).kind).toBe('taken')
  })

  test('refuses a file that is not one JSON object, or whose mcpServers is not an object', () => {
    expect(mergeMcpServer('not json', 'playwright', PLAYWRIGHT).kind).toBe('unreadable')
    expect(mergeMcpServer('[]', 'playwright', PLAYWRIGHT).kind).toBe('unreadable')
    expect(mergeMcpServer('{"mcpServers": []}', 'playwright', PLAYWRIGHT).kind).toBe('unreadable')
    expect(mergeMcpServer('{"__proto__": {}}', 'playwright', PLAYWRIGHT).kind).toBe('unreadable')
  })
})
