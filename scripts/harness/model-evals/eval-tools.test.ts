/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CONFIG_TOOL_SUFFIXES,
  CONFIG_WRITE_TOOL_SUFFIXES,
} from '@/application/use-cases/config/config-mcp-tools'
import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config/edit-operations'
import {
  appsListSize,
  besideTheBar,
  formOf,
  formWords,
  harnessFilters,
  isOperationTool,
  offeredTools,
  TOOLS_MODES,
  unofferedToolAnswer,
} from './eval-tools'
import type { McpTool } from './eval-mcp-session'

const tool = (name: string): McpTool => ({ name, description: '', inputSchema: {} })

/** The engine's own list, so a tool it gains or loses is never a stale copy here. */
const CONFIG_TOOLS = [...CONFIG_TOOL_SUFFIXES, ...CONFIG_WRITE_TOOL_SUFFIXES].map((suffix) =>
  tool(`studio_config_${suffix}`)
)
const OPERATION_TOOLS = CORE_EDIT_OPERATIONS.map((operation) => tool(`studio_${operation.name}`))
const SERVED = [...CONFIG_TOOLS, ...OPERATION_TOOLS]

const names = (tools: ReadonlyArray<McpTool>) => tools.map((offered) => offered.name)

describe('offeredTools', () => {
  test('every operation of the served table is recognised by its served name', () => {
    expect(OPERATION_TOOLS).toHaveLength(CORE_EDIT_OPERATIONS.length)
    expect(OPERATION_TOOLS.every((offered) => isOperationTool(offered.name))).toBe(true)
    expect(CONFIG_TOOLS.some((offered) => isOperationTool(offered.name))).toBe(false)
  })

  test('all offers everything the verb serves, in its order', () => {
    expect(names(offeredTools(SERVED, 'all'))).toEqual(names(SERVED))
  })

  test('whole-file offers the config tools only', () => {
    expect(names(offeredTools(SERVED, 'whole-file'))).toEqual(names(CONFIG_TOOLS))
  })

  test('project-operations offers the operations and every config tool but the whole-file write', () => {
    expect(names(offeredTools(SERVED, 'project-operations'))).toEqual([
      ...names(CONFIG_TOOLS).filter((name) => name !== 'studio_config_write_file'),
      ...names(OPERATION_TOOLS),
    ])
  })

  test('operations is the window form, the several-apps modes the list form: each list taken whole, nothing hidden', () => {
    const operations = CORE_EDIT_OPERATIONS.map((operation) => tool(`sovrium_${operation.name}`))
    const appsForm = [tool('sovrium_apps'), ...operations]
    expect(formOf('operations')).toBe('window')
    expect(names(offeredTools(operations, 'operations'))).toEqual(names(operations))
    for (const mode of ['several-apps-one', 'several-apps-two'] as const) {
      expect(formOf(mode)).toBe('apps')
      expect(names(offeredTools(appsForm, mode))).toEqual(names(appsForm))
      expect(harnessFilters(mode)).toBe(false)
    }
    expect(appsForm.filter((offered) => isOperationTool(offered.name))).toHaveLength(
      CORE_EDIT_OPERATIONS.length
    )
    expect(harnessFilters('operations')).toBe(false)
    expect(harnessFilters('all')).toBe(false)
    expect((['all', 'whole-file', 'project-operations'] as const).map(formOf)).toEqual([
      'project',
      'project',
      'project',
    ])
    expect(harnessFilters('whole-file')).toBe(true)
    expect(harnessFilters('project-operations')).toBe(true)
  })

  test('a window lists one app, the several-apps modes one and two, the one-project form none', () => {
    expect(appsListSize('operations')).toBe(1)
    expect(appsListSize('several-apps-one')).toBe(1)
    expect(appsListSize('several-apps-two')).toBe(2)
    expect(appsListSize('all')).toBe(0)
    expect(formWords('operations')).toContain('--app app-1')
    expect(formWords('several-apps-two')).toContain('<list of 2>')
  })

  test('only the several-apps form is measured beside the bar', () => {
    expect(TOOLS_MODES.filter(besideTheBar)).toEqual(['several-apps-one', 'several-apps-two'])
  })
})

describe('unofferedToolAnswer: a hidden tool answered in the engine refusal shape', () => {
  const offered = names(offeredTools(SERVED, 'project-operations'))

  test('unknown-name, an error, the nearest OFFERED tools first, never the hidden one', () => {
    const answer = unofferedToolAnswer('studio_config_write_file', offered, 'studio_')
    expect(answer.isError).toBe(true)
    const parsed = JSON.parse(answer.text) as Record<string, unknown>
    expect(parsed).toMatchObject({ status: 'refused', reason: 'unknown-name' })
    expect(String(parsed['summary'])).toContain('No tool is named studio_config_write_file')
    const suggestions = parsed['suggestions'] as ReadonlyArray<string>
    expect(suggestions.length).toBeGreaterThan(0)
    expect(suggestions.every((name) => offered.includes(name))).toBe(true)
    expect(suggestions).not.toContain('studio_config_write_file')
  })

  test('an invented tool gets the nearest offered names too', () => {
    const parsed = JSON.parse(unofferedToolAnswer('studio_config_search', offered, 'studio_').text)
    expect(parsed).toMatchObject({ status: 'refused', reason: 'unknown-name' })
  })
})
