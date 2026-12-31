/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validatePresenceFlagControls } from './presence-flag-control-validation'

const notSet = { field: '_writeOnly.api_key', eq: false }
const plain = { field: 'status', eq: 'paused' }

const buttonField = (extra: Readonly<Record<string, unknown>>) => ({
  tables: [
    {
      name: 'integrations',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'sync_now', type: 'button', label: 'Sync now', ...extra },
      ],
    },
  ],
})

const grid = (action: Readonly<Record<string, unknown>>) => ({
  type: 'table',
  dataSource: { table: 'integrations' },
  columns: [{ type: 'actions', actions: [{ label: 'Sync', ...action }] }],
})

const recordPage = (children: readonly unknown[]) => ({
  name: 'integration',
  components: [{ type: 'container', dataSource: { table: 'integrations' }, children }],
})

const syncButton = (extra: Readonly<Record<string, unknown>>) => ({
  type: 'button',
  content: 'Sync now',
  ...extra,
})

describe('validatePresenceFlagControls', () => {
  test('refuses a button field disabledWhen on a presence flag, naming field, option and remedy', () => {
    const result = validatePresenceFlagControls(buttonField({ disabledWhen: notSet }))
    expect(result).toContain("button field 'sync_now'")
    expect(result).toContain('disabledWhen')
    expect(result).toContain("'_writeOnly.api_key'")
    expect(result).toContain('visibility.record')
  })

  test('refuses a button field visibleWhen on a presence flag', () => {
    const result = validatePresenceFlagControls(buttonField({ visibleWhen: notSet }))
    expect(result).toContain('visibleWhen')
    expect(result).toContain('_writeOnly.api_key')
  })

  test('refuses a row action disabledWhen and visibleWhen on a presence flag', () => {
    for (const option of ['disabledWhen', 'visibleWhen']) {
      const result = validatePresenceFlagControls({
        pages: [{ name: 'integrations', components: [grid({ [option]: notSet })] }],
      })
      expect(result).toContain(`table row action declares ${option}`)
      expect(result).toContain('visibility.record')
    }
  })

  test('refuses a record-bound button disabledWhen on a presence flag', () => {
    const result = validatePresenceFlagControls({
      pages: [recordPage([syncButton({ disabledWhen: notSet })])],
    })
    expect(result).toContain('a button declares disabledWhen')
    expect(result).toContain('_writeOnly.api_key')
  })

  test('refuses a flag nested inside a compound condition', () => {
    const nested = { and: [plain, notSet] }
    expect(validatePresenceFlagControls(buttonField({ disabledWhen: nested }))).toContain(
      '_writeOnly.api_key'
    )
  })

  test('refuses a row action in a page layout and a button inside a template', () => {
    expect(
      validatePresenceFlagControls({
        pages: [{ name: 'integrations', layout: { main: [grid({ disabledWhen: notSet })] } }],
      })
    ).toContain('table row action')
    expect(
      validatePresenceFlagControls({
        components: [{ name: 'sync-card', children: [syncButton({ disabledWhen: notSet })] }],
      })
    ).toContain('a button declares disabledWhen')
  })

  test('accepts the flag in visibility.record', () => {
    expect(
      validatePresenceFlagControls({
        pages: [recordPage([syncButton({ visibility: { record: notSet } })])],
      })
    ).toBe(true)
  })

  test('accepts plain-field conditions on every control', () => {
    expect(validatePresenceFlagControls(buttonField({ disabledWhen: plain }))).toBe(true)
    expect(
      validatePresenceFlagControls({
        pages: [
          { name: 'integrations', components: [grid({ disabledWhen: plain, visibleWhen: plain })] },
          recordPage([syncButton({ disabledWhen: plain })]),
        ],
      })
    ).toBe(true)
  })

  test('does not catch a field merely starting with _writeOnly and no dot', () => {
    const lookalike = { field: '_writeOnlyX', eq: true }
    expect(validatePresenceFlagControls(buttonField({ disabledWhen: lookalike }))).toBe(true)
  })

  test('accepts a config with no controls', () => {
    expect(validatePresenceFlagControls({})).toBe(true)
    expect(validatePresenceFlagControls({ pages: [], tables: [], components: [] })).toBe(true)
  })
})
