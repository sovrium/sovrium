/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AUTOMATION_DISABLED_ACTIONS_VAR,
  disabledKindOf,
  isActionDisabled,
  parseAutomationDisabledActions,
} from './automation-disabled-actions'

const KNOWN = new Map<string, readonly string[]>([
  ['code', ['runTypescript']],
  ['http', ['get', 'post', 'put', 'patch', 'delete', 'request']],
  ['record', ['create', 'update']],
])

describe('SOVRIUM_AUTOMATION_DISABLED_ACTIONS', () => {
  test('disables nothing when unset or empty', () => {
    expect(parseAutomationDisabledActions(undefined, KNOWN)).toEqual({ ok: true, disabled: [] })
    expect(parseAutomationDisabledActions('', KNOWN)).toEqual({ ok: true, disabled: [] })
  })

  test('reads whole types and single operators', () => {
    const reading = parseAutomationDisabledActions('code, http.post', KNOWN)
    expect(reading).toEqual({
      ok: true,
      disabled: [
        { type: 'code', operator: undefined },
        { type: 'http', operator: 'post' },
      ],
    })
  })

  test('refuses an entry naming no known kind, naming it', () => {
    for (const entry of ['htpp', 'http.send', 'code.']) {
      const reading = parseAutomationDisabledActions(`record,${entry}`, KNOWN)
      expect(reading.ok).toBe(false)
      expect(!reading.ok && reading.refusal).toContain(
        `${AUTOMATION_DISABLED_ACTIONS_VAR}: "${entry}"`
      )
    }
  })

  test('refuses a value of separators only', () => {
    const reading = parseAutomationDisabledActions(' , ', KNOWN)
    expect(!reading.ok && reading.refusal).toContain('lists no action')
  })

  test('a whole type covers each of its operators, an operator only itself', () => {
    const reading = parseAutomationDisabledActions('code,http.post', KNOWN)
    const disabled = reading.ok ? reading.disabled : []
    expect(isActionDisabled(disabled, 'code', 'runTypescript')).toBe(true)
    expect(isActionDisabled(disabled, 'http', 'post')).toBe(true)
    expect(isActionDisabled(disabled, 'http', 'get')).toBe(false)
    expect(isActionDisabled(disabled, 'record', 'create')).toBe(false)
  })

  test('a group turns off its operators and names itself, never an operator outside it', () => {
    const known = new Map([...KNOWN, ['computer', ['notify', 'write', 'list', 'open']]])
    const reading = parseAutomationDisabledActions('computer.files', known)
    const disabled = reading.ok ? reading.disabled : []
    expect(isActionDisabled(disabled, 'computer', 'write')).toBe(true)
    expect(isActionDisabled(disabled, 'computer', 'list')).toBe(true)
    expect(isActionDisabled(disabled, 'computer', 'notify')).toBe(false)
    expect(isActionDisabled(disabled, 'computer', 'open')).toBe(false)
    expect(disabledKindOf(disabled, 'computer', 'write')?.group).toBe('computer.files')
  })

  test('an unknown group is refused like an unknown kind', () => {
    const reading = parseAutomationDisabledActions('computer.folders', KNOWN)
    expect(reading.ok).toBe(false)
  })
})
