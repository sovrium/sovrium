/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { describeFailure } from './notify-platform-failure'

describe('describeFailure — the alert mentions retries only when they were used up', () => {
  test('a run that failed without a retry policy is simply "failed"', () => {
    const { title, intro } = describeFailure({ automationName: 'quote-export', kind: 'failed' })
    expect(title).toBe('Automation failed: quote-export')
    expect(intro).toBe('The automation "quote-export" failed.')
    expect(intro).not.toContain('retries')
  })

  test('a run that spent every attempt of its retry policy says so', () => {
    const { title, intro } = describeFailure({
      automationName: 'invoice-export',
      kind: 'exhausted',
    })
    expect(title).toBe('Automation failed: invoice-export')
    expect(intro).toBe('The automation "invoice-export" failed after using all of its retries.')
  })

  test('a run that could not be recorded says it did not start, and why', () => {
    const { title, intro } = describeFailure({
      automationName: 'payout-sync',
      kind: 'not-recorded',
    })
    expect(title).toBe('Automation could not start: payout-sync')
    expect(intro).toContain('could not be recorded')
    expect(intro).toContain('run history could not be written')
  })

  test('a timed-out run never mentions retries', () => {
    expect(describeFailure({ automationName: 'sync', kind: 'timed-out' }).intro).not.toContain(
      'retries'
    )
  })
})
