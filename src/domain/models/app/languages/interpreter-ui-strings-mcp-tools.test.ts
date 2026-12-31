/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ADMIN_READ_OPERATIONS } from '@/application/use-cases/admin/admin-read-registry'
import { DESIGN_SYSTEM_READ_OPERATIONS } from '@/application/use-cases/design/read-operations'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { MCP_TOOL_UI_STRINGS } from './interpreter-ui-strings-mcp-tools'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('MCP_TOOL_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(MCP_TOOL_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key sits under mcpTool and ships English and French', () => {
    const incomplete = Object.entries(MCP_TOOL_UI_STRINGS)
      .filter(([key, catalog]) => !key.startsWith('mcpTool.') || !catalog['en'] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('French carries exactly the placeholders of English', () => {
    const mismatched = Object.entries(MCP_TOOL_UI_STRINGS)
      .filter(
        ([, catalog]) =>
          placeholders(catalog['fr'] ?? '').join() !== placeholders(catalog['en'] ?? '').join()
      )
      .map(([key]) => key)
    expect(mismatched).toEqual([])
  })

  test('every table title names the table and nothing else', () => {
    const tableKeys = ['list', 'read', 'create', 'update', 'delete'].map((op) => `mcpTool.${op}`)
    const wrong = tableKeys.filter(
      (key) => placeholders(MCP_TOOL_UI_STRINGS[key]?.['en'] ?? '').join() !== 'table'
    )
    expect(wrong).toEqual([])
  })

  test('every console read, design system included, says what it does in English and French', () => {
    const suffixes = new Set(
      [...ADMIN_READ_OPERATIONS, ...DESIGN_SYSTEM_READ_OPERATIONS].map(
        (operation) => operation.tool.suffix
      )
    )
    expect(suffixes.size).toBeGreaterThan(50)
    const untitled = [...suffixes].filter((suffix) => {
      const subject = MCP_TOOL_UI_STRINGS[`mcpTool.console.${suffix}`]
      return !subject?.['en'] || !subject['fr']
    })
    expect(untitled).toEqual([])
  })

  test('a console subject names no placeholder and leaves the tool name out', () => {
    const wrong = Object.entries(MCP_TOOL_UI_STRINGS)
      .filter(([key]) => key.startsWith('mcpTool.console.'))
      .filter(
        ([key, catalog]) =>
          placeholders(catalog['en'] ?? '').length > 0 ||
          catalog['en'] === key.slice('mcpTool.console.'.length).replaceAll('_', ' ')
      )
      .map(([key]) => key)
    expect(wrong).toEqual([])
  })

  test('the list title reads List and Lister', () => {
    expect(MCP_TOOL_UI_STRINGS['mcpTool.list']).toEqual({
      en: 'List {table}',
      fr: 'Lister {table}',
    })
  })
})
