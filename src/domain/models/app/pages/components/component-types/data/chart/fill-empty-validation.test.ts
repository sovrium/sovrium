/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFillEmptyWindows } from './fill-empty-validation'

const appWith = (interval: string, since: string, fillEmpty = true) => ({
  pages: [
    {
      name: 'monitoring',
      components: [
        {
          type: 'chart',
          dataSource: {
            table: 'transactions',
            filter: [{ field: 'received_at', operator: 'gte', value: since }],
          },
          chartAggregate: { function: 'count', groupBy: 'received_at', interval, fillEmpty },
        },
      ],
    },
  ],
})

describe('validateFillEmptyWindows', () => {
  test('refuses every minute of a week, naming the interval and the ceiling', () => {
    const [message] = validateFillEmptyWindows(appWith('minute', '$now-7d'))
    expect(message).toContain('minute')
    expect(message).toContain('$now-7d')
    expect(message).toContain('500')
  })

  test('accepts every hour of a week', () => {
    expect(validateFillEmptyWindows(appWith('hour', '$now-7d'))).toEqual([])
  })

  test('says nothing of a chart that does not fill', () => {
    expect(validateFillEmptyWindows(appWith('minute', '$now-7d', false))).toEqual([])
  })
})
