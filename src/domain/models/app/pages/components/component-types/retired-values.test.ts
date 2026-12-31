/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  RETIRED_VALUE_KEYS,
  appendRetiredValueHint,
  migrationHintForRetiredAction,
  migrationHintForRetiredValue,
} from './retired-values'

describe('migrationHintForRetiredValue', () => {
  test('every retired value names itself and a replacement in backticks', () => {
    expect(RETIRED_VALUE_KEYS).toHaveLength(9)
    for (const entry of RETIRED_VALUE_KEYS) {
      const [path = '', value = ''] = entry.split('=')
      const [type = '', key = ''] = path.split('.')
      const message = migrationHintForRetiredValue(type, key, value)
      expect(message).toStartWith(`\`${key}: ${value}\``)
      expect(message).toMatch(/`size: default`|`type: [a-z-]+`|`publishes: \{/)
    }
  })

  test('the removed subscriber scope of a search box points at publishes', () => {
    expect(migrationHintForRetiredValue('search-input', 'scope', 'subscribers')).toContain(
      '`publishes: { bindTo: <channel>, param: q }`'
    )
    expect(migrationHintForRetiredValue('search-input', 'scope', 'page')).toBeUndefined()
  })

  test('says nothing about a live value, another type, or a non-string', () => {
    expect(migrationHintForRetiredValue('button', 'size', 'default')).toBeUndefined()
    expect(migrationHintForRetiredValue('badge', 'size', 'md')).toBeUndefined()
    expect(migrationHintForRetiredValue('button', 'size', 2)).toBeUndefined()
    expect(migrationHintForRetiredValue(undefined, 'size', 'md')).toBeUndefined()
  })
})

describe('appendRetiredValueHint', () => {
  const document = {
    pages: [
      {
        sections: [
          { type: 'button', size: 'md' },
          { type: 'badge', size: 'md' },
        ],
      },
    ],
  }

  test('appends the sentence to the first decoder line', () => {
    const lines = appendRetiredValueHint(
      ['Expected "sm" | "default" | "lg", got "md"', '  at x'],
      document,
      ['pages', 0, 'sections', 0, 'size']
    )
    expect(lines[0]).toEndWith(
      '`size: md` is now `size: default`, the name shadcn/ui gives the middle rung.'
    )
    expect(lines[1]).toBe('  at x')
  })

  test('leaves the lines alone when the value is not retired or not found', () => {
    const lines = ['Expected …']
    expect(appendRetiredValueHint(lines, document, ['pages', 0, 'sections', 1, 'size'])).toBe(lines)
    expect(appendRetiredValueHint(lines, undefined, ['pages', 0, 'size'])).toBe(lines)
    expect(appendRetiredValueHint(lines, document, [])).toBe(lines)
  })
})

describe('migrationHintForRetiredAction', () => {
  test('names openSheet for the retired openDrawer', () => {
    expect(migrationHintForRetiredAction({ action: 'openDrawer' })).toContain('`action: openSheet`')
  })

  test('points the removed filter page action at publishes', () => {
    expect(
      migrationHintForRetiredAction({ type: 'filter', targetDataSource: 'deals', field: 'stage' })
    ).toContain('`publishes: { bindTo: <channel>, field, operator }`')
  })

  test('says nothing about an automation filter step', () => {
    expect(migrationHintForRetiredAction({ type: 'filter', operator: 'continue' })).toBeUndefined()
  })
})
