/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  filledStructuredText,
  filledStructuredValue,
  isStructuredText,
} from './record-drawer-repeat-values'

const scopesWith = (element: Record<string, unknown>) => ({ record: element })

const parsedFill = (value: unknown, element: Record<string, unknown>): unknown =>
  JSON.parse(filledStructuredText(JSON.stringify(value), scopesWith(element)) ?? 'null')

describe('filledStructuredText', () => {
  test('a quote in a value stays inside its string and adds no key', () => {
    const filled = parsedFill(
      { type: 'fetch', method: 'POST', label: '$record.name' },
      { name: '","method":"DELETE' }
    )
    expect(filled).toEqual({ type: 'fetch', method: 'POST', label: '","method":"DELETE' })
  })

  test('a leaf under a key ending in Html receives its value as text', () => {
    const filled = parsedFill(
      { childrenHtml: '<button>$record.name</button>', content: 'Hi $record.name' },
      { name: '<em>urgent</em>' }
    )
    expect(filled).toEqual({
      childrenHtml: '<button>&lt;em&gt;urgent&lt;/em&gt;</button>',
      content: 'Hi <em>urgent</em>',
    })
  })

  test('a nested markup leaf is escaped too', () => {
    const filled = parsedFill({ items: [{ triggerHtml: '$record.name' }] }, { name: '<b>x</b>' })
    expect(filled).toEqual({ items: [{ triggerHtml: '&lt;b&gt;x&lt;/b&gt;' }] })
  })

  test('a leaf with no token, a number and a boolean are left as written', () => {
    const value = { label: 'Done', count: 3, on: true, none: null }
    expect(parsedFill(value, {})).toEqual(value)
  })

  test('a value that does not parse answers nothing', () => {
    expect(filledStructuredText('{"label": $record.name}', scopesWith({ name: 'x' }))).toBe(
      undefined
    )
  })
})

describe('filledStructuredValue', () => {
  test('a top-level string is filled as a value', () => {
    expect(filledStructuredValue('Step $record.n', scopesWith({ n: 2 }))).toBe('Step 2')
  })
})

describe('isStructuredText', () => {
  test.each([
    ['{"a":1}', true],
    [' [1]', true],
    ['$record.name', false],
    ['/steps/$record.id', false],
  ])('%p reads as structured: %p', (source, expected) => {
    expect(isStructuredText(source)).toBe(expected)
  })
})
