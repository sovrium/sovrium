/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TabPanelSchema, TabsLayoutSchema, TabsTypeLiteral, tabsFields } from './tabs'

describe('tabs', () => {
  test('TabsTypeLiteral decodes "tabs"', () => {
    const decode = Schema.decodeUnknownSync(TabsTypeLiteral)
    expect(decode('tabs')).toBe('tabs')
  })

  test('TabsTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(TabsTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('tabsFields contains expected keys', () => {
    expect('tabsOrientation' in tabsFields).toBe(true)
    expect('defaultTab' in tabsFields).toBe(true)
    expect('props' in tabsFields).toBe(true)
  })
})

describe('TabsLayoutSchema', () => {
  const decode = Schema.decodeUnknownSync(TabsLayoutSchema)

  test('decodes the two declared modes', () => {
    expect(decode('flow')).toBe('flow')
    expect(decode('fill')).toBe('fill')
  })

  test('rejects any other word, so a typo is a boot failure rather than a silent flow', () => {
    // `filled` and `full` are what an author reaches for next; both would leave
    // the tab set flowing while the config claimed otherwise.
    expect(() => decode('filled')).toThrow()
    expect(() => decode('full')).toThrow()
    expect(() => decode(true)).toThrow()
  })

  test('layout is optional on a tabs node, so every config written before it still decodes', () => {
    const decodeTabs = Schema.decodeUnknownSync(Schema.Struct(tabsFields))
    expect('layout' in decodeTabs({ panels: [{ label: 'One' }] })).toBe(false)
  })

  test('layout: fill reaches the decoded node', () => {
    const decodeTabs = Schema.decodeUnknownSync(Schema.Struct(tabsFields))
    expect(decodeTabs({ layout: 'fill', panels: [{ label: 'One' }] }).layout).toBe('fill')
  })
})

describe('TabPanelSchema — a counted trigger', () => {
  const decode = Schema.decodeUnknownSync(TabPanelSchema)

  test('decodes a count bound to a table, with its filter', () => {
    const panel = decode({
      label: 'Health',
      count: {
        table: 'problems',
        filter: [{ field: 'state', operator: 'eq', value: 'open' }],
      },
      countLabel: { one: 'problem', other: 'problems' },
      showZero: true,
    })
    expect(panel.count?.table).toBe('problems')
    expect(panel.countLabel).toEqual({ one: 'problem', other: 'problems' })
    expect(panel.showZero).toBe(true)
  })

  test('a panel without a count decodes as before', () => {
    expect(decode({ label: 'Activity' })).toEqual({ label: 'Activity' })
  })

  test('keeps a $record token in the label for the server to resolve', () => {
    expect(decode({ label: 'Editor · $record.pending_changes' }).label).toBe(
      'Editor · $record.pending_changes'
    )
  })

  test('refuses a countLabel missing its plural, or with an empty word', () => {
    expect(() => decode({ label: 'Health', countLabel: { one: 'problem' } })).toThrow()
    expect(() => decode({ label: 'Health', countLabel: { one: '', other: 'problems' } })).toThrow()
  })
})

describe('tabs responsive — a tab open on arrival per breakpoint', () => {
  const decodeTabs = Schema.decodeUnknownSync(Schema.Struct(tabsFields), {
    onExcessProperty: 'error',
  })

  test('a per-breakpoint defaultTab decodes beside the base one', () => {
    const tabs = decodeTabs({
      defaultTab: 'list',
      responsive: { md: { defaultTab: 'board' } },
      panels: [
        { id: 'list', label: 'List' },
        { id: 'board', label: 'Board' },
      ],
    })
    expect(tabs.defaultTab).toBe('list')
    expect(tabs.responsive?.md?.defaultTab).toBe('board')
  })

  test('the shared overrides still decode on a tab set', () => {
    const tabs = decodeTabs({ responsive: { lg: { visible: false, defaultTab: 'b' } } })
    expect(tabs.responsive?.lg).toEqual({ visible: false, defaultTab: 'b' })
  })

  test('a non-string defaultTab override is refused', () => {
    expect(() => decodeTabs({ responsive: { md: { defaultTab: 2 } } })).toThrow()
  })
})
