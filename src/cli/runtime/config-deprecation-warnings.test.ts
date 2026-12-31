/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectConfigDeprecationWarnings, configToolNotices } from './config-deprecation-warnings'

const withDateDefault = (value: string): unknown => ({
  name: 'visits',
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' },
        { id: 2, name: 'visited_on', type: 'date', default: value },
      ],
    },
  ],
})

describe('collectConfigDeprecationWarnings', () => {
  test('names a date default that is no date', () => {
    const messages = collectConfigDeprecationWarnings(withDateDefault('next week')).map(
      (warning) => warning.message
    )
    expect(messages.some((message) => message.includes('"next week" is no date'))).toBe(true)
  })

  test('names a value an automation compares as text because it is no relative date', () => {
    const filter = { conditions: [{ field: 'visited_on', operator: 'lessThan', value: '$now-1y' }] }
    const step = {
      name: 'old',
      type: 'record',
      operator: 'list',
      props: { table: 'visits', filter },
    }
    const messages = collectConfigDeprecationWarnings({
      ...(withDateDefault('today') as object),
      automations: [{ name: 'tidy', trigger: { type: 'manual' }, actions: [step] }],
    }).map((warning) => warning.message)
    expect(messages).toEqual([
      expect.stringContaining(
        "Automation 'tidy', step 'old': 'visited_on' is compared with '$now-1y'"
      ),
    ])
  })

  test('is empty for a clean config', () => {
    expect(collectConfigDeprecationWarnings(withDateDefault('today'))).toEqual([])
  })
})

describe('configToolNotices', () => {
  test('is [] when neither the decoder nor the collectors say anything', () => {
    expect(configToolNotices([], withDateDefault('today'))).toEqual([])
  })

  test('keeps the decoder notices first and lists each message once', () => {
    const [warning] = collectConfigDeprecationWarnings(withDateDefault('next week'))
    const notices = configToolNotices(
      ['decoder said so', warning?.message ?? ''],
      withDateDefault('next week')
    )
    expect(notices[0]).toBe('decoder said so')
    expect(notices.filter((notice) => notice === warning?.message)).toHaveLength(1)
  })
})
