/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createCodeLogCollector } from './code-log-collector'

describe('createCodeLogCollector', () => {
  test('records every level in call order', () => {
    const collector = createCodeLogCollector()
    collector.log.info('checking invoice', 'INV-1')
    collector.log.warn(12, 'days overdue')
    collector.log.error({ reason: 'no email' })
    expect(collector.entries()).toEqual([
      { level: 'info', message: 'checking invoice INV-1' },
      { level: 'warn', message: '12 days overdue' },
      { level: 'error', message: '{"reason":"no email"}' },
    ])
  })

  test('records an entry for a value that has no text form', () => {
    const collector = createCodeLogCollector()
    const tally: unknown = Object.assign(Object.create(null), { total: 3n })
    collector.log.info('tally', tally)
    expect(collector.entries()).toEqual([{ level: 'info', message: 'tally [no text form]' }])
  })

  test('starts empty', () => {
    expect(createCodeLogCollector().entries()).toEqual([])
  })
})
