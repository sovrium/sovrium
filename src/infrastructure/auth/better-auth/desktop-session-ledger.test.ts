/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { makeDesktopSessionLedger } from './desktop-session-ledger'

describe('makeDesktopSessionLedger', () => {
  test('accepts a session this process made while it is armed', () => {
    const ledger = makeDesktopSessionLedger()
    ledger.record('made-here')
    ledger.arm()
    expect(ledger.accepts('made-here')).toBe(true)
  })

  test('refuses a session this process did not make, armed or not', () => {
    const ledger = makeDesktopSessionLedger()
    expect(ledger.accepts('made-elsewhere')).toBe(false)
    ledger.arm()
    expect(ledger.accepts('made-elsewhere')).toBe(false)
  })

  test('refuses every session once the last arming is undone', () => {
    const ledger = makeDesktopSessionLedger()
    ledger.record('made-here')
    expect(ledger.accepts('made-here')).toBe(false)
    const first = ledger.arm()
    const second = ledger.arm()
    first()
    expect(ledger.accepts('made-here')).toBe(true)
    second()
    second()
    expect(ledger.accepts('made-here')).toBe(false)
  })
})
